import {Box3,Frustum,InstancedMesh,Matrix4,type Camera,type Object3D} from 'three';

export interface VisibilityObject {object:Object3D;bounds?:Box3;exclude?:boolean}
/** One primary-camera policy for color, reflections and shadow passes alike. */
export class SceneVisibility {
  private frustum=new Frustum();
  private projection=new Matrix4();
  private localBounds=new WeakMap<Object3D,{children:number;version:number;count:number;box:Box3}>();
  private hidden:{object:Object3D;parent:Object3D}[]=[];
  private box=new Box3();
  private readonly mapBounds=new WeakMap<InstancedMesh,{
    version:number;count:number;geometry:InstancedMesh['geometry'];matrix:Matrix4;box:Box3
  }>();
  private readonly mapMatrix=new Matrix4();
  private readonly submitted:Object3D[]=[];
  private mapPass?:{root:Object3D;children:Object3D[]};

  /** Stream batches are flat, with placements already in their instance buffers.
   * Publish a compact list for the synchronous render passes. This avoids
   * removing and re-adding hundreds of shadow reserves and visiting empty LODs. */
  applyMap(root:Object3D,camera:Camera,range:number){
    root.updateWorldMatrix(true,false);
    const children=root.children;
    this.mapPass={root,children};
    for(const mesh of children){
      if(!mesh.visible||mesh.userData.streamAuxiliary)continue;
      if(mesh instanceof InstancedMesh && !mesh.userData.mergedStatic && !mesh.userData.globalFacadeBatch){
        if(!mesh.count)continue;
        if(mesh.matrixAutoUpdate)mesh.updateMatrix();
        const matrix=this.mapMatrix.multiplyMatrices(root.matrixWorld,mesh.matrix);
        let cached=this.mapBounds.get(mesh);
        if(!cached||cached.version!==mesh.instanceMatrix.version||cached.count!==mesh.count||
            cached.geometry!==mesh.geometry||!cached.matrix.equals(matrix)){
          mesh.computeBoundingBox();
          const box=mesh.boundingBox!.clone().applyMatrix4(matrix).expandByScalar(.5);
          cached={version:mesh.instanceMatrix.version,count:mesh.count,geometry:mesh.geometry,matrix:matrix.clone(),box};
          this.mapBounds.set(mesh,cached);
        }
        if(!this.frustum.intersectsBox(cached.box)||cached.box.distanceToPoint(camera.position)>range)continue;
      }
      this.submitted.push(mesh);
    }
    root.children=this.submitted;
  }
  apply(camera:Camera,range:number,objects:Iterable<VisibilityObject>){
    this.restore();camera.updateWorldMatrix(true,false);
    this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const seen=new Set<Object3D>();
    for(const {object,bounds,exclude}of objects){
      if(seen.has(object)||!object.visible||!object.parent)continue;seen.add(object);
      let visible=!exclude;
      if(visible){
        if(bounds)this.box.copy(bounds);
        else{
          object.updateWorldMatrix(true,false);
          let cached=this.localBounds.get(object);
          const version=object instanceof InstancedMesh?object.instanceMatrix.version:0;
          const count=object instanceof InstancedMesh?object.count:0;
          if(!cached||cached.children!==object.children.length||cached.version!==version||cached.count!==count||cached.box.isEmpty()){
            if(object instanceof InstancedMesh)object.computeBoundingBox();
            const box=new Box3().setFromObject(object);
            if(box.isEmpty())continue;
            box.applyMatrix4(object.matrixWorld.clone().invert()).expandByScalar(.5);
            cached={children:object.children.length,version,count,box};this.localBounds.set(object,cached);
          }
          this.box.copy(cached.box).applyMatrix4(object.matrixWorld);
        }
        visible=this.box.distanceToPoint(camera.position)<=range&&this.frustum.intersectsBox(this.box);
      }
      if(!visible){
        // Detach before ANY renderer traversal, including shadow cameras. Keep
        // ownership separately so this does not delete or reset the simulation.
        this.hidden.push({object,parent:object.parent!});object.visible=false;object.removeFromParent();
      }
    }
  }
  restore(){
    if(this.mapPass){
      this.mapPass.root.children=this.mapPass.children;
      this.mapPass=undefined;
      this.submitted.length=0;
    }
    for(const {object,parent}of this.hidden){if(!object.parent)parent.add(object);object.visible=true;}
    this.hidden.length=0;
  }
}
