import test from 'node:test';
import assert from 'node:assert/strict';
import {Box3,Vector3} from 'three';
import {EngineWorld} from '../src/engine/world';
import {parsePartConfig} from '../src/formats/cfg';
import {Vehicle3D} from '../src/engine/vehicle-3d';
import {MapTerrain} from '../src/engine/map-terrain';
import {MapCollision} from '../src/engine/map-collision';
import type {ScxModel} from '../src/formats/scx';
function curbModel(height=.15):ScxModel {
  const positions:number[]=[],indices:number[]=[];
  const quad=(a:number[],b:number[],c:number[],d:number[])=>{const n=positions.length/3;for(const p of [a,b,c,d])positions.push(...p.map(v=>v*100));indices.push(n,n+1,n+2,n,n+2,n+3);};
  quad([-80,0,20],[80,0,20],[80,0,-4],[-80,0,-4]);
  quad([-80,height,-4],[80,height,-4],[80,height,-80],[-80,height,-80]);
  quad([-80,0,-4],[80,0,-4],[80,height,-4],[-80,height,-4]);
  return {version:3,warnings:[],meshes:[{name:'road-curb-sidewalk',positions:new Float32Array(positions),indices:new Uint32Array(indices),normals:new Float32Array(positions.length),uv:new Float32Array(positions.length/3*2),diffuse:[1,1,1,1],textureIndex:0}]};
}
function car(terrain:MapTerrain,collision:MapCollision,yaw=0){
  const world=new EngineWorld(),create=(id:number,cfg:string)=>world.create({key:{pack:'test.rpk',id},alias:String(id),cfgPath:`${id}.cfg`,config:parsePartConfig(cfg)});
  const wheels=[[-.7,-1.3],[.7,-1.3],[-.7,1.3],[.7,1.3]].map(([x,z],i)=>`type 10 sphere .3\nspring .29 .1 .05\nwheel ${x} -.6 ${z} 0 0 0 ${i<2?1:0} 0 1 0\nslot 0 0 0 0 0 0 ${101+i}\nslottype ${101+i}`).join('\n');
  const root=create(1,`body 0 -.2 0 0 0 0 1200 sphere 1\n${wheels}\nslot 0 .21 -.807 0 0 0 601
slot 0 0 0 0 0 0 701`);
  for(let i=0;i<4;i++)world.install(root,101+i,create(2+i,'slot 0 0 0 0 0 0 1'),1);
  const hood=create(6,'slot 0 .191 .696 0 0 0 601\nbody 0 0 0 0 0 0 20 sphere 1');world.install(root,601,hood,601);
  const samples=[-.7,.04,-.7,.7,.04,-.7,-.7,.04,.7,.7,.04,.7];
  const vehicle=new Vehicle3D(root,hood,samples,new Box3(new Vector3(-.85,-.55,-2.1),new Vector3(.85,.6,2.1)),terrain,collision,120);
  vehicle.placeAt(new Vector3(),yaw);vehicle.disableObstacle();vehicle.settleSpawn();return{world,vehicle,root,hood};
}
for(const yaw of [0,Math.PI/4,Math.PI/3])test(`car rolls onto a 15 cm curb at 10 km/h, ${Math.round(yaw*180/Math.PI)} degree approach`,()=>{
  const collision=new MapCollision(),terrain=new MapTerrain(collision),model=curbModel();collision.add(model);terrain.add(model);terrain.prepare();
  const {world,vehicle,root,hood}=car(terrain,collision,yaw);
  vehicle.body.velocity.set(-Math.sin(yaw),0,-Math.cos(yaw)).multiplyScalar(10/3.6);
  let lowest=Infinity;
  for(let i=0;i<480;i++){
    vehicle.advance(1/60,{throttle:.15,steer:0,brake:false});
    const frame=vehicle.body.matrix(),down=new Vector3(0,-1,0).applyQuaternion(vehicle.body.orientation);
    for(const wheel of vehicle.suspension.wheels){
      const center=wheel.hardpoint.clone().applyMatrix4(frame).addScaledVector(down,wheel.length);
      lowest=Math.min(lowest,center.y-wheel.radius-terrain.height(center.x,center.z,center.y));
    }
  }
  assert.ok(lowest>-.01,`wheel must not stay inside road/sidewalk: ${lowest}`);
  assert.ok(vehicle.body.position.z<-7,`car must reach sidewalk: ${vehicle.body.position.toArray()}`);
  assert.ok(vehicle.impactSpeed<1,`clearance above curb must not count as a wall impact: ${vehicle.impactSpeed}`);
  assert.ok(vehicle.suspension.wheels.every(w=>w.contact&&Math.abs(w.contactPoint.y-.162)<.02),'all wheels are supported by the sidewalk');
  assert.equal(hood.parent,root);world.dispose();
});

test('chassis lateral padding cannot reach down to a curb, while real body and wall contacts remain',()=>{
  const collision=new MapCollision();collision.add(curbModel());
  const above=new Vector3(0,.28,-3.9);
  assert.ok(collision.contact(above,.2,false),'ordinary sphere queries still include their full radius');
  assert.equal(collision.contact(above,.2,false,.02),undefined,'chassis clearance is measured at its real lower edge');
  const hit=collision.contact(new Vector3(0,.08,-3.9),.2,false,.02);
  assert.ok(hit&&hit.normal.z>.99,'a genuinely low bumper still contacts the curb face');
  const wall=new MapCollision();wall.add(curbModel(2));
  assert.ok(wall.contact(above,.2,false,.02),'tall walls still stop the car');
});

test('fully compressed suspension cannot leave a stationary wheel below the road',()=>{
  const collision=new MapCollision(),terrain=new MapTerrain(collision);terrain.add(curbModel());terrain.prepare();
  const {world,vehicle}=car(terrain,collision);
  vehicle.body.position.y-=.15;const before=vehicle.body.position.y;
  vehicle.suspension.resolveGroundContacts();vehicle.suspension.sync();
  assert.ok(vehicle.body.position.y>before+.05,'bump stops support the chassis, rather than merely raising the wheel mesh');
  const frame=vehicle.body.matrix(),down=new Vector3(0,-1,0).applyQuaternion(vehicle.body.orientation);
  for(const wheel of vehicle.suspension.wheels){
    const center=wheel.hardpoint.clone().applyMatrix4(frame).addScaledVector(down,wheel.length);
    assert.ok(center.y-wheel.radius>-.005,'rendered tyre stays above the actual road');
  }
  assert.ok(vehicle.body.velocity.y<.01,'positional correction does not launch a resting car');world.dispose();
});

test('removed wheels and an overturned car do not create suspension bump-stop support',()=>{
  const collision=new MapCollision(),terrain=new MapTerrain(collision);terrain.add(curbModel());terrain.prepare();
  const {world,vehicle}=car(terrain,collision);
  vehicle.body.orientation.setFromAxisAngle(new Vector3(0,0,1),Math.PI);
  let before=vehicle.body.position.clone();vehicle.suspension.resolveGroundContacts();assert.deepEqual(vehicle.body.position,before);
  vehicle.body.orientation.identity();vehicle.body.position.y-=.15;
  for(const wheel of vehicle.suspension.wheels)world.detach(wheel.part);
  before=vehicle.body.position.clone();vehicle.suspension.resolveGroundContacts();assert.deepEqual(vehicle.body.position,before);world.dispose();
});


test('a graded curb cannot block a chassis above its local top',()=>{
  const model=curbModel();
  const positions=model.meshes[0].positions;
  // Twenty percent grade along X; distant triangle vertices are much higher.
  for(let i=0;i<positions.length;i+=3)positions[i+1]+=positions[i]*.2;
  const collision=new MapCollision();collision.add(model);
  assert.equal(collision.contact(new Vector3(0,.28,-3.9),.2,false,.02),undefined);
  assert.ok(collision.contact(new Vector3(0,.08,-3.9),.2,false,.02));
});

test('front wheels roll up a curb: the nose tips up, the rear stays on the road and nothing teleports',()=>{
  const collision=new MapCollision(),terrain=new MapTerrain(collision),model=curbModel();collision.add(model);terrain.add(model);terrain.prepare();
  const {world,vehicle}=car(terrain,collision);
  vehicle.body.velocity.set(0,0,-15/3.6);
  let previous=vehicle.body.position.y,largestJump=0,frontClimb=Infinity,frontOnCurb=-Infinity;
  for(let i=0;i<120&&vehicle.body.position.z>-4;i++){
    vehicle.advance(1/120,{throttle:.2,steer:0,brake:false});
    const b=vehicle.body,rear=vehicle.suspension.wheels.slice(2);
    // Only the vertical move not explained by the body's own vertical speed is a teleport.
    largestJump=Math.max(largestJump,Math.abs(b.position.y-previous)-Math.abs(b.velocity.y)/120);previous=b.position.y;
    const front=vehicle.suspension.wheels[0];
    if(front.contactPoint.y>.02&&frontClimb===Infinity)frontClimb=b.position.z;
    if(front.contactPoint.y>.15)frontOnCurb=Math.max(frontOnCurb,b.position.z);
    if(b.position.z<-2.4)assert.ok(rear.every(w=>w.contact&&w.contactPoint.y<.03),`rear wheels stay on the road at z ${b.position.z}`);
  }
  assert.ok(largestJump<.012,`no positional jump of the body: ${largestJump}`);
  assert.ok(frontClimb-frontOnCurb>.12,`the tyre rolls up the edge over a stretch of road: ${frontClimb} → ${frontOnCurb}`);
  world.dispose();
});

function boxTriangles(min:number[],max:number[]){
  const c=(i:number)=>[i&1?max[0]:min[0],i&2?max[1]:min[1],i&4?max[2]:min[2]];
  const faces=[[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]],out:number[]=[];
  for(const [a,b,d,e] of faces)out.push(...c(a),...c(b),...c(d),...c(a),...c(d),...c(e));
  return out;
}
for(const [label,bottom,blocked,exhaust] of [['high hull clears it',-.32,false,false],['low hull hits it',-.6,true,false],['a body-less exhaust pipe below it is not a slab',-.32,false,true]] as const)test(`body meets a 25 cm curb face by its physical hull, not the render box: ${label}`,()=>{
  const collision=new MapCollision(),terrain=new MapTerrain(collision),model=curbModel(.25);collision.add(model);terrain.add(model);terrain.prepare();
  const {world,vehicle,root}=car(terrain,collision);
  // The render box reaches 55 cm below the root; the hull's floor is at `bottom`.
  const hull=boxTriangles([-.8,bottom,-2.05],[.8,.55,2.05]),samples:number[]=[];
  for(const x of [-.85,.85])for(const y of [-.55,.6])for(const z of [-2.1,2.1])samples.push(x,y,z);
  vehicle.register(root,samples,hull);
  if(exhaust){
    // No CFG body: the car-to-car contact list gets its render-bounds box, reaching 60 cm down
    // along the whole floor, but the map must not see it.
    const pipe=world.create({key:{pack:'test.rpk',id:9},alias:'exhaust',cfgPath:'exhaust.cfg',config:parsePartConfig('slot 0 0 0 0 0 0 1')});world.install(root,701,pipe,1);
    vehicle.register(pipe,[-.3,-.6,-1.9,.3,-.4,1.9],boxTriangles([-.3,-.6,-1.9],[.3,-.4,1.9]));
  }
  vehicle.setBodyTriangles(hull);vehicle.placeAt(new Vector3(),0);vehicle.settleSpawn();
  vehicle.body.velocity.set(0,0,-8/3.6);
  let reach=0;
  for(let i=0;i<120;i++){vehicle.advance(1/60,{throttle:.2,steer:0,brake:false});reach=Math.min(reach,vehicle.body.position.z);}
  // The curb face is at z = -4. The hull's nose (z -2.05) reaches it with the car at z ≈ -1.95; the
  // front tyres (axle z -1.3, radius 0.3) only at z ≈ -2.4.
  if(blocked)assert.ok(reach>-2&&vehicle.impactSpeed>1,`low hull stops at the curb face: ${reach}, impact ${vehicle.impactSpeed}`);
  else assert.ok(reach<-2.2&&vehicle.impactSpeed<1,`high hull passes over the curb face: ${reach}, impact ${vehicle.impactSpeed}`);
  world.dispose();
});

test('a hull edge hanging beside a step below its top is not lifted onto it',()=>{
  const collision=new MapCollision(),terrain=new MapTerrain(collision),model=curbModel(.7);collision.add(model);terrain.add(model);terrain.prepare();
  const {world,vehicle,root}=car(terrain,collision,Math.PI/2);
  const hull=boxTriangles([-.8,-.32,-2.05],[.8,.55,2.05]),samples:number[]=[];
  for(const x of [-.85,.85])for(const y of [-.55,.6])for(const z of [-2.1,2.1])samples.push(x,y,z);
  vehicle.register(root,samples,hull);vehicle.setBodyTriangles(hull);
  // Sideways to the step face (z = -4), settled clear of it, then slid until the hull side
  // reaches 3 cm over the 70 cm step, well below its top, while the wheels stay on the road.
  vehicle.placeAt(new Vector3(0,0,-4+.9),Math.PI/2);vehicle.settleSpawn();vehicle.body.position.z-=.13;
  const start=vehicle.body.position.y;let peak=start,roll=0;
  for(let i=0;i<120;i++){vehicle.advance(1/120,{throttle:0,steer:0,brake:true});peak=Math.max(peak,vehicle.body.position.y);roll=Math.max(roll,Math.abs(new Vector3(0,1,0).applyQuaternion(vehicle.body.orientation).z));}
  assert.ok(peak-start<.03,`body not lifted by the step side: ${peak-start}`);
  assert.ok(roll<.05,`body not tipped by the step side: ${roll}`);
  world.dispose();
});

test('a car without wheels rests on its soft body shell instead of sinking under the road',()=>{
  const collision=new MapCollision(),terrain=new MapTerrain(collision),model=curbModel();collision.add(model);terrain.add(model);terrain.prepare();
  const {world,vehicle,root}=car(terrain,collision);
  // The root is a deformable panel. Its nodes collide with the road on their own, which does not
  // carry the car; the car's contact points must still meet the road where the body puts them.
  const hull=boxTriangles([-.8,-.32,-2.05],[.8,.55,2.05]),samples:number[]=[];
  for(const x of [-.8,.8])for(const y of [-.32,.55])for(const z of [-2.05,2.05])samples.push(x,y,z);
  vehicle.register(root,samples,hull);vehicle.setBodyTriangles(hull);vehicle.placeAt(new Vector3(0,.2,0),0);
  for(const wheel of vehicle.suspension.wheels)world.detach(wheel.part);
  let lowest=Infinity;
  for(let i=0;i<360;i++){
    vehicle.advance(1/60,{throttle:0,steer:0,brake:true});
    if(i>120)lowest=Math.min(lowest,new Vector3(0,-.32,0).applyMatrix4(vehicle.root.matrix()).y);
  }
  assert.ok(lowest>-.08,`the floor stays on the road: ${lowest}`);
  world.dispose();
});
