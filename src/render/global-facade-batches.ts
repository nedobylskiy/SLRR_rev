import {allocateMapPlacementIds,setMapPlacementIds} from './map-placement-ids';
import {Color,InstancedMesh,Matrix4,MeshStandardMaterial,Vector3,type Group,type BufferGeometry,type Frustum} from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import type {StreamPlacement} from './map-object-stream';
export interface FacadeSource {mesh:InstancedMesh;placements:StreamPlacement[]}
export interface FacadeContribution {name:string;copies:number;triangles:number}
interface Pending {contributions:Map<InstancedMesh,FacadeContribution>;material:MeshStandardMaterial;source:InstancedMesh;geometries:BufferGeometry[];vertices:number}
/**
 * One-time expansion by material across model/instance boundaries, grouped into square map cells. Without the
 * cells a batch filled in placement order spans the whole city, so its bounds always intersect the view and
 * every facade is drawn at any distance; per cell, frustum and range tests drop what the camera cannot see.
 */
export class GlobalFacadeBatches {
  readonly meshes:InstancedMesh[]=[];
  readonly sources=new Set<InstancedMesh>();
  /** Changes when a batch enters or leaves the shadow range, whatever the camera looks at. */
  shadowRevision=0;
  private shadowed=new Set<InstancedMesh>();
  sourceCopies=0;triangles=0;geometryBytes=0;skippedSources=0;
  constructor(private readonly parent:Group,sources:FacadeSource[],vertexLimit=250000,totalVertexLimit=4000000,readonly cellSize=256){
    const pending=new Map<string,Pending>(),color=new Color();let totalVertices=0;
    const flush=(entry:Pending)=>{
      if(!entry.geometries.length)return;
      const geometry=mergeGeometries(entry.geometries,false);
      for(const g of entry.geometries)g.dispose();entry.geometries=[];entry.vertices=0;
      if(!geometry)throw Error('Global facade geometry layouts differ');
      geometry.computeBoundingBox();geometry.computeBoundingSphere();
      const mesh=new InstancedMesh(geometry,entry.material,1);mesh.setMatrixAt(0,new Matrix4());mesh.instanceMatrix.needsUpdate=true;
      mesh.name=`Global facades / material ${entry.material.uuid.slice(0,8)} / batch ${this.meshes.length}`;
      mesh.matrixAutoUpdate=false;mesh.castShadow=entry.source.castShadow;mesh.receiveShadow=entry.source.receiveShadow;
      mesh.layers.mask=entry.source.layers.mask;mesh.renderOrder=entry.source.renderOrder;
      mesh.userData.facadeContributions=[...entry.contributions.values()].map(source=>({...source}));entry.contributions.clear();
      Object.assign(mesh.userData,{staticMapCaster:entry.source.userData.staticMapCaster,globalFacadeBatch:true,mapOcclusionRole:'structure'});
      setMapPlacementIds(mesh,allocateMapPlacementIds(1));
      mesh.visible=false;mesh.computeBoundingBox();mesh.computeBoundingSphere();this.meshes.push(mesh);
      this.triangles+=(geometry.index?.count??geometry.getAttribute('position').count)/3;
      this.geometryBytes+=Object.values(geometry.attributes).reduce((n,a)=>n+a.array.byteLength,0)+(geometry.index?.array.byteLength??0);
    };
    try{
      for(const {mesh,placements} of sources){
        const material=mesh.material;
        if(!(material instanceof MeshStandardMaterial)||!material.userData.slrrUnifiedBuilding||!placements.length||!mesh.geometry.getAttribute('slrrBuildingPaintTint'))continue;
        const vertices=mesh.geometry.getAttribute('position').count;
        if(vertices>vertexLimit||totalVertices+vertices*placements.length>totalVertexLimit){this.skippedSources++;continue;}
        const materialKey=JSON.stringify([material.userData.slrrBuildingTexture.uuid,material.customProgramCacheKey(),material.side,material.shadowSide,
          material.roughness,material.metalness,material.depthTest,material.depthWrite,material.blending,material.polygonOffset,material.polygonOffsetFactor,material.polygonOffsetUnits,
          mesh.layers.mask,mesh.renderOrder,mesh.castShadow,mesh.receiveShadow,mesh.userData.staticMapCaster,Object.keys(mesh.geometry.attributes).sort(),!!mesh.geometry.index]);
        const palette=placements.some(p=>p.paintColor!==undefined);
        for(const placement of placements){
          const e=placement.matrix.elements,key=`${materialKey}|${Math.floor(e[12]/cellSize)},${Math.floor(e[14]/cellSize)}`;
          let entry=pending.get(key);if(!entry){entry={material,source:mesh,geometries:[],vertices:0,contributions:new Map()};pending.set(key,entry);}
          if(entry.vertices+vertices>vertexLimit)flush(entry);
          const geometry=mesh.geometry.clone();geometry.applyMatrix4(placement.matrix);
          if(palette){color.setHex(placement.paintColor??0xffffff);const tint=geometry.getAttribute('slrrBuildingPaintTint');
            for(let i=0;i<tint.count;i++)tint.setXYZ(i,color.r,color.g,color.b);}
          const contribution=entry.contributions.get(mesh)??{name:mesh.name,copies:0,triangles:0};
          contribution.copies++;contribution.triangles+=(geometry.index?.count??geometry.getAttribute('position').count)/3;entry.contributions.set(mesh,contribution);
          entry.geometries.push(geometry);entry.vertices+=vertices;totalVertices+=vertices;this.sourceCopies++;
        }
        this.sources.add(mesh);
      }
      for(const entry of pending.values())flush(entry);
      for(const source of this.sources){source.userData.globalFacadeSource=true;source.visible=false;source.removeFromParent();}
    }catch(error){for(const entry of pending.values())for(const g of entry.geometries)g.dispose();this.dispose();throw error;}
  }
  /** `range` is the view distance: a cell whose nearest point is farther is not drawn in the main view. */
  update(frustum?:Frustum,focus?:Vector3,shadowRange=0,onChange?:(mesh:InstancedMesh)=>void,range=Infinity){
    let changed=false;
    for(const mesh of this.meshes){
      const box=mesh.geometry.boundingBox!;
      const distance=focus?Math.hypot(Math.max(box.min.x-focus.x,0,focus.x-box.max.x),Math.max(box.min.z-focus.z,0,focus.z-box.max.z)):Infinity;
      const primary=(!frustum||frustum.intersectsBox(box))&&(!focus||distance<=range);
      const shadow=shadowRange>0&&distance<=shadowRange,visible=primary||shadow;
      if(shadow!==this.shadowed.has(mesh)){if(shadow)this.shadowed.add(mesh);else this.shadowed.delete(mesh);this.shadowRevision++;}
      if(mesh.visible!==visible||mesh.userData.streamAuxiliary!==!primary){changed=true;onChange?.(mesh);}
      mesh.userData.streamAuxiliary=!primary;
      if(mesh.visible!==visible)changed=true;mesh.visible=visible;
      if(visible){if(mesh.parent!==this.parent)this.parent.add(mesh);}else mesh.removeFromParent();}
    return changed;
  }
  get visibleBatches(){return this.meshes.filter(m=>m.visible&&!m.userData.streamAuxiliary).length;}
  dispose(){for(const mesh of this.meshes){mesh.removeFromParent();mesh.geometry.dispose();mesh.dispose();}this.meshes.length=0;this.shadowed.clear();
    for(const source of this.sources)delete source.userData.globalFacadeSource;this.sources.clear();}
}
