import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { RenderMods, SCENE_COLOR_LAYER } from '../src/render/render-mods';

const mesh = (name: string, texture?: string) => {
  const material = new THREE.MeshStandardMaterial();
  if (texture) material.userData.slrrTexturePath = texture;
  const result = new THREE.Mesh(new THREE.BufferGeometry(), material); result.name = name; return result;
};

test('texture rules match by path, regex or predicate; the latest matching rule wins', async () => {
  const mods = new RenderMods(), decoded: string[] = [];
  mods.decode = async (bytes, path) => { decoded.push(`${path}:${bytes.length}`); const t = new THREE.Texture(); t.name = path; return t; };
  mods.readFile = async path => new Uint8Array(path.length);
  const own = new THREE.Texture();
  mods.replaceTexture('maps/textures/Viz_Loop.dds', 'mods/water/water.png');
  assert.equal(mods.textureFor('maps\\textures\\viz_loop.dds') !== undefined, true, 'case and slashes are ignored');
  assert.equal(mods.textureFor('maps/textures/other.dds'), undefined);
  assert.equal((await mods.textureFor('Maps/Textures/VIZ_LOOP.dds'))!.name, 'mods/water/water.png');
  mods.replaceTexture(/viz/, own);
  assert.equal(await mods.textureFor('maps/textures/viz_loop.dds'), own);
  const off = mods.replaceTexture(path => path.endsWith('.tga'), new Uint8Array(7));
  assert.equal((await mods.textureFor('cars/x.tga'))!.name, 'texture.png');
  off();
  assert.equal(mods.textureFor('cars/x.tga'), undefined);
  assert.deepEqual(decoded, ['mods/water/water.png:20', 'texture.png:7']);
  assert.equal(mods.textureFor('maps/textures/viz_loop.dds'), mods.textureFor('maps/textures/viz_loop.dds'), 'one load per source');
});

test('material rules see the original texture path and may swap the material', () => {
  const mods = new RenderMods(), water = mesh('ground_1', 'maps/textures/viz_loop.dds'), road = mesh('road', 'maps/textures/asphalt.dds');
  const seen: string[] = [];
  mods.patchMaterial(/viz/, ({ texture, kind, uniforms }) => {
    seen.push(`${texture}:${kind}`);
    return new THREE.ShaderMaterial({ uniforms: { ...uniforms } });
  });
  mods.patchMaterial({ mesh: 'ROAD' }, ({ material }) => { (material as THREE.MeshStandardMaterial).roughness = .1; });
  mods.patch(water, 'map'); mods.patch(road, 'object');
  assert.deepEqual(seen, ['maps/textures/viz_loop.dds:map']);
  assert.ok(water.material instanceof THREE.ShaderMaterial);
  assert.equal((water.material as THREE.ShaderMaterial).uniforms.slrrTime, mods.uniforms.slrrTime, 'shared uniform objects');
  assert.equal((road.material as THREE.MeshStandardMaterial).roughness, .1);
});

test('scene colour follows the material into instanced copies, which move to their own layer', () => {
  const mods = new RenderMods(), water = mesh('water', 'viz.dds');
  mods.patchMaterial('viz.dds', ({ useSceneColor }) => { useSceneColor(); return new THREE.MeshBasicMaterial(); });
  assert.equal(mods.sceneColorWanted, false);
  mods.patch(water, 'map');
  assert.equal(mods.sceneColorWanted, true);
  const scene = new THREE.Scene(), copy = new THREE.InstancedMesh(water.geometry, water.material as THREE.Material, 2), other = mesh('grass');
  scene.add(copy, other);
  mods.assignSceneColorLayer(scene);
  assert.equal(copy.layers.mask, 1 << SCENE_COLOR_LAYER);
  assert.equal(other.layers.mask, 1);
  (water.material as THREE.Material).dispose();
  assert.equal(mods.sceneColorWanted, false, 'a disposed material no longer asks for the pass');
});

test('frame listeners update shared uniforms; a failing listener does not stop the others', () => {
  const mods = new RenderMods(), times: number[] = [];
  const error = console.error; console.error = () => {};
  try {
    mods.onFrame(() => { throw new Error('broken'); });
    const off = mods.onFrame(frame => times.push(frame.time));
    const frame = { time: 2.5, dt: .016, camera: new THREE.PerspectiveCamera(), renderer: {} as THREE.WebGLRenderer, scene: new THREE.Scene() };
    mods.frame(frame, 640, 360);
    off(); mods.frame({ ...frame, time: 3 }, 640, 360);
  } finally { console.error = error; }
  assert.deepEqual(times, [2.5]);
  assert.equal(mods.uniforms.slrrTime.value, 3);
  assert.deepEqual(mods.uniforms.slrrResolution.value.toArray(), [640, 360]);
  assert.match(mods.shaderChunk, /vec3 slrrSceneLinear\(vec2 screenUv\)/);
});

test('extra textures load once per source, linear and repeating', async () => {
  const mods = new RenderMods();
  mods.decode = async (_bytes, path) => { const t = new THREE.Texture(); t.name = path; return t; };
  mods.readFile = async () => new Uint8Array(4);
  const normal = await mods.loadTexture('mods/asphalt/asphalt_normal.png');
  assert.equal(normal.colorSpace, THREE.NoColorSpace);
  assert.equal(normal.wrapS, THREE.RepeatWrapping); assert.equal(normal.wrapT, THREE.RepeatWrapping);
  assert.equal(await mods.loadTexture('mods/asphalt/asphalt_normal.png'), normal);
  mods.replaceTexture('asphalt.dds', 'mods/asphalt/asphalt_normal.png');
  assert.notEqual(await mods.textureFor('asphalt.dds'), normal, 'a replacement gets its own instance: the viewer edits it');
});

test('surface triangles come out in world space, instances expanded, steep faces filtered', () => {
  const mods = new RenderMods(), scene = new THREE.Scene();
  const floor = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), wall = new THREE.PlaneGeometry(2, 2);
  const grass = (geometry: THREE.BufferGeometry, path: string) => { const m = new THREE.MeshStandardMaterial(); m.userData.slrrTexturePath = path; return new THREE.Mesh(geometry, m); };
  const ground = grass(floor, 'maps/textures/area.dds'); ground.position.set(10, 1, 0);
  const instanced = new THREE.InstancedMesh(floor, ground.material as THREE.Material, 2);
  instanced.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 5, 0)); instanced.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 7, 0));
  const steep = grass(wall, 'maps/textures/area.dds'), road = grass(floor, 'maps/textures/asphalt02.dds');
  scene.add(ground, instanced, steep, road); scene.updateMatrixWorld(true);
  ground.visible = false; // culled meshes still count
  const all = mods.surfaceTriangles(scene, 'area.dds'), flat = mods.surfaceTriangles(scene, 'area.dds', { minUp: .7 });
  assert.equal(all.length / 9, 2 + 4 + 2, 'plane: 2 triangles; instanced plane: 2 per copy; wall: 2');
  assert.equal(flat.length / 9, 6, 'the wall is filtered out');
  const ys = new Set<number>(); for (let i = 1; i < flat.length; i += 3) ys.add(flat[i]);
  assert.deepEqual([...ys].sort((a, b) => a - b), [1, 5, 7]);
  assert.equal(Math.max(...Array.from(flat).filter((_, i) => i % 3 === 0)), 11, 'mesh position applied');
});

test('a mirror material keeps its texture path, joins the scene-colour pass and sets the mirror plane', () => {
  const mods = new RenderMods(), water = mesh('water', 'maps/textures/viz_loop.dds');
  water.geometry = new THREE.PlaneGeometry(10, 10).rotateX(-Math.PI / 2); water.position.set(0, 2, -20);
  mods.patchMaterial(/viz/, ({ useReflection }) => { useReflection(); return new THREE.MeshBasicMaterial(); });
  mods.patch(water, 'map');
  assert.equal((water.material as THREE.Material).userData.slrrTexturePath, 'maps/textures/viz_loop.dds', 'surfaceTriangles still finds replaced water');
  assert.equal(mods.sceneColorWanted, true);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, .1, 500);
  camera.position.set(0, 5, 0); camera.lookAt(0, 2, -20);
  const grass = mesh('grass'); grass.userData.slrrNoReflection = true;
  scene.add(water, camera, grass); scene.updateMatrixWorld(true);
  mods.assignSceneColorLayer(scene, camera);
  let rendered: THREE.Camera | undefined, hiddenDuringMirror: boolean | undefined;
  const renderer = { getRenderTarget: () => null, setRenderTarget() {}, render: (_s: unknown, c: THREE.Camera) => { rendered = c; hiddenDuringMirror = grass.visible; },
    info: { autoReset: true }, shadowMap: { autoUpdate: true }, autoClear: true } as unknown as THREE.WebGLRenderer;
  mods.renderReflection(renderer, scene, camera, 200, 100, THREE.UnsignedByteType);
  assert.equal(mods.uniforms.slrrReflectionAvailable.value, 1);
  assert.ok(rendered);
  assert.deepEqual(rendered!.position.toArray().map(v => +v.toFixed(5)), [0, -1, 0], 'camera mirrored about y = 2');
  assert.equal(rendered!.layers.isEnabled(SCENE_COLOR_LAYER), false, 'mirrors are not in their own reflection');
  assert.equal(hiddenDuringMirror, false, 'objects marked slrrNoReflection are hidden in the mirror pass');
  assert.equal(grass.visible, true, 'and shown again after it');
  // A point on the mirror lands where the mirrored camera sees it.
  const point = new THREE.Vector3(1, 2, -15), uv = point.clone().applyMatrix4(mods.uniforms.slrrReflectionMatrix.value);
  assert.ok(uv.x > 0 && uv.x < 1 && uv.y > 0 && uv.y < 1);
  camera.position.y = 1; camera.updateMatrixWorld(); mods.assignSceneColorLayer(scene, camera);
  mods.renderReflection(renderer, scene, camera, 200, 100, THREE.UnsignedByteType);
  assert.equal(mods.uniforms.slrrReflectionAvailable.value, 0, 'no reflection from below the mirror');
});
