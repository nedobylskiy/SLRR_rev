import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BoxGeometry, Color, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Texture, Vector3, Vector4 } from 'three';
import { MapObjectStream } from '../src/render/map-object-stream';
import { STREAM_REBAKE_MS, StaticMapShadows } from '../src/render/static-map-shadows';

test('static shadow cache excludes vehicles, preserves cutouts and restores renderer state even after failure', () => {
  const cache = new StaticMapShadows(), scene = new Scene(), root = new Group();scene.add(root);
  const source = new MeshStandardMaterial({map:new Texture(),alphaTest:0.5}), tree = new Mesh(new BoxGeometry(),source);
  tree.castShadow=false;tree.userData.staticMapCaster=true;root.add(tree);
  const car = new Mesh(new BoxGeometry(),new MeshStandardMaterial());scene.add(car);
  let captures = 0, fail = false;
  const renderer = {
    autoClear:false,shadowMap:{autoUpdate:true},getRenderTarget:()=>null,
    getClearColor:(out:Color)=>out.set(0x123456),getClearAlpha:()=>0.4,getViewport:(out:Vector4)=>out.set(1,2,300,200),
    setRenderTarget(){},setClearColor(){},setViewport(){},clear(){},
    render(pass:Scene) {
      captures++;assert.equal(pass.children[0],root);assert.equal(car.parent,scene);
      assert.equal((tree.material as any).isMeshDepthMaterial,true);
      assert.equal((tree.material as any).map,source.map);assert.equal(tree.material.alphaTest,0.5);
      assert.equal(tree.visible,true,'static-only casters still enter the cached depth bake');
      assert.equal(tree.castShadow,false,'the bake does not enable dynamic shadow casting');
      if(fail)throw new Error('capture failed');
    },
  };
  const direction=new Vector3(1,2,1).normalize();
  const update = (now:number,revision=1,focus=new Vector3())=>cache.update(renderer as any,root,focus,direction,revision,now);
  update(0);assert.equal(captures,0);
  cache.enabled.value=1;update(0);assert.equal(captures,1);assert.equal(cache.available.value,1);
  update(2000);assert.equal(captures,1,'stationary static scene reuses its projection');
  update(STREAM_REBAKE_MS+1,2);assert.equal(captures,2,'new streamed geometry invalidates the cache');
  update(STREAM_REBAKE_MS+100,3);assert.equal(captures,2,'streaming captures are throttled');
  update(2*STREAM_REBAKE_MS+2,3);assert.equal(captures,3);
  direction.set(-1,2,1).normalize();update(3150,3);
  assert.equal(captures,4,'sun turns bypass the streaming throttle to follow dynamic shadows');
  const sunProjection=cache.matrix.value.clone();
  const projectedOrigin=new Vector3().applyMatrix4(sunProjection),projectedAlongSun=direction.clone().applyMatrix4(sunProjection);
  assert.ok(Math.abs(projectedOrigin.x-projectedAlongSun.x)<1e-10);
  assert.ok(Math.abs(projectedOrigin.y-projectedAlongSun.y)<1e-10,'cached projection looks along the current sun direction');
  direction.x+=1e-6;direction.normalize();update(3200,3);
  assert.equal(captures,4,'sub-tolerance sun jitter does not recapture every frame');
  assert.equal(root.parent,scene);assert.equal(tree.material,source);assert.equal(tree.visible,true);
  assert.equal(renderer.autoClear,false);assert.equal(renderer.shadowMap.autoUpdate,true);
  cache.setNightQuality(true);update(3300,3);
  assert.equal(cache.texture.value!.image.width,3072);
  assert.equal(cache.texel.value,1/3072);
  const nightCaptures=captures;
  cache.setNightQuality(true);update(4400,3);
  assert.equal(captures,nightCaptures,'stable night quality reuses its shadow map');
  cache.setNightQuality(false);update(4500,3);
  assert.equal(cache.texture.value!.image.width,2048);
  assert.equal(cache.texel.value,1/2048);
  cache.setDetailed(true);update(4600,3);
  assert.equal(cache.texture.value!.image.width,4096);assert.equal(cache.texel.value,1/4096);
  // Bakes from different spots share one texel grid: a fixed point lands on the same sub-texel position.
  const inTexel=()=>{const p=new Vector3(3,1,7).applyMatrix4(cache.matrix.value).multiplyScalar(4096);return [p.x,p.y].map(v=>v-Math.floor(v));};
  const before=inTexel();update(4700,3,new Vector3(53.37,2,-41.91));
  inTexel().forEach((value,axis)=>{const d=Math.abs(value-before[axis]);assert.ok(Math.min(d,1-d)<1e-3,`texel grid moved by ${d}`);});
  cache.setNightQuality(true);update(4750,3);assert.equal(cache.texture.value!.image.width,3072,'night keeps its own size');
  cache.setNightQuality(false);cache.setDetailed(false);update(4800,3);
  fail=true;
  const projection = cache.matrix.value.clone();
  assert.throws(()=>update(5000,4,new Vector3(100,0,0)),/capture failed/);
  assert.deepEqual(cache.matrix.value,projection,'failed captures cannot publish a matrix for the old texture');
  assert.equal(root.parent,scene);assert.equal(tree.material,source);
  assert.equal(renderer.autoClear,false);assert.equal(renderer.shadowMap.autoUpdate,true);
  cache.reset();assert.equal(cache.available.value,0);assert.equal(cache.texture.value,null);
  assert.equal(cache.enabled.value,1,'changing maps preserves the UI switch');
});

test('casters behind the camera are baked, and turning the camera neither drops them nor re-bakes', async () => {
  const scene=new Scene(),root=new Group();scene.add(root);
  const stream=new MapObjectStream(root,300);stream.setShadowRange(150);
  stream.add([-30,30].map(z=>({matrix:new Matrix4().makeTranslation(0,0,z),position:new Vector3(0,0,z)})),async()=>{
    const pole=new Mesh(new BoxGeometry(),new MeshStandardMaterial());pole.userData.staticMapCaster=true;return [pole];
  });
  await stream.prepareNear(new Vector3());
  const camera=new PerspectiveCamera(60,1,.1,500);camera.updateMatrixWorld();
  const cache=new StaticMapShadows();cache.enabled.value=1;
  const baked:number[][]=[];
  const renderer={autoClear:false,shadowMap:{autoUpdate:true},getRenderTarget:()=>null,getClearColor:(out:Color)=>out,getClearAlpha:()=>1,
    getViewport:(out:Vector4)=>out,setRenderTarget(){},setClearColor(){},setViewport(){},clear(){},
    render(){
      const matrix=new Matrix4(),depths:number[]=[];
      root.traverse(mesh=>{if(mesh instanceof InstancedMesh&&mesh.visible)for(let i=0;i<mesh.count;i++){mesh.getMatrixAt(i,matrix);depths.push(matrix.elements[14]);}});
      baked.push(depths.sort((a,b)=>a-b));
    }};
  const frame=(now:number)=>{stream.update(new Vector3(),camera);cache.update(renderer as any,root,new Vector3(),new Vector3(1,2,1).normalize(),stream.shadowRevision,now);};
  frame(0);assert.deepEqual(baked,[[-30,30]],'the pole behind the camera casts too');
  camera.rotation.y=Math.PI;camera.updateMatrixWorld();frame(STREAM_REBAKE_MS*2);
  assert.equal(baked.length,1,'turning around reuses the bake');
  cache.reset();stream.dispose();
});

test('the viewer bakes static shadows before culling the map for the camera', () => {
  const source=readFileSync(new URL('../src/render/viewer.ts',import.meta.url),'utf8');
  const bake=source.indexOf('this.staticMapShadows.update('),cull=source.indexOf('this.sceneVisibility.apply(');
  assert.ok(bake>0&&cull>0&&bake<cull,'culling first drops the off-screen shadow reserve from the bake');
});
