import type {PaintStroke} from '../engine/paint-stroke';
import { renderMods } from './render-mods';
import { worldMods } from './world-mods';
import { ParkedCars } from './parked-cars';
import { advancePartFlap } from '../engine/part-flap';
import {paintTargets} from './paint-targets';
import {hasPaintSurface,isPaintSurface,paintSurfaceGeometry} from './paint-surface';
import {projectPaintGeometry,maskPaintProjection} from './paint-projection';
import {bakePaintLayer,configurePaintLayer,copyPaintLayer,disposePaintLayer,paintLayerOf,paintLayerSize,paintUvInfo,type PaintDecal} from './paint-layer';
import {isOsdRender} from '../runtime/osd-render-scope';
import {VehiclePhysicsClient} from '../engine/vehicle-physics-client';
import {LodPlayground} from './lod-playground';
import {worldTrafficSpawn,trafficResidentActive} from '../engine/traffic-residency';
import {AmbientAudio} from '../audio/ambient-audio';
import {cacheUnchangedTransform} from './stable-transform';
import {MapAmbience,parseMapAmbience} from '../audio/map-ambience';
import {MapProps,settleMapPropFrame} from '../engine/map-props';
import {partGeometryBounds} from './part-geometry-bounds';
import {trafficWheelIndex,trafficWheelFrame} from '../engine/traffic-running-gear';
import {RivalPanelView} from './rival-panel-view';
import type {RivalPanelDefinition} from '../engine/rival-panels';
import {VehicleSuspensionSkin} from './vehicle-suspension-skin';
import {SuspensionRoadTest} from '../engine/suspension-road-test';
import {linkedSuspensionAnchors} from '../engine/linked-suspension';
import {SuspensionSkin} from './suspension-playground';
import {SuspensionPlayground} from './suspension-playground';
import {DriverIk} from './driver-ik';
import { intersectPartGeometry } from './part-picking';
import {loadSkinnedCharacter,type SkinnedCharacter} from './skinned-character';
import {VehiclePairTest,type VehiclePairScenario} from '../engine/vehicle-pair-test';
import { applySavedPanel, restoreReferenceGeometry } from './saved-panel';
import {DEFAULT_DRIVING_HELPING,type DrivingHelping} from '../engine/driving-helping';
import {parseScxAsync} from '../formats/scx-worker-client';
import {DRIVING_PHYSICS_HZ,XPBD_ITERATIONS} from '../engine/physics-timing';
import {planBuildingBatches,isBuildingAlias,configureBuildingArrayMaterial} from './building-material-batch';
import {BuildingTextureArrays} from './building-texture-array';
import * as THREE from 'three';
import { previewMaterial } from './preview-material';
import { ptxTexture } from './ptx-texture';
import { AssetTextureSources, TextureSourceCache } from './texture-source-cache';
import { GraphicsDiagnostics } from './graphics-diagnostics';
import { InspectionCamera } from './inspection-camera';
import { MapDistanceCutoff } from './map-distance-cutoff';
import { MapBackfaceCulling } from './map-backface-culling';
import { MapRaycastOcclusion } from './map-raycast-occlusion';
import {MapGpuOcclusion} from './map-gpu-occlusion';
import {SceneVisibility,type VisibilityObject} from './scene-visibility';
import { diffuseTextureIndex } from './diffuse-texture';
import { StaticMapShadows } from './static-map-shadows';
import { bakedLightmapUvs, configureBakedLightmap, stockGarageLightmap } from './baked-lightmap';
import { partPaint, partPaintTextures, solidPartPaint, type PartPaint } from './part-paint';
import { applyRenderColor } from './render-color';
import { StaticMapDuplicates } from './static-map-duplicates';
import { normalizePath, resourceTextureSource } from '../assets';
import { cfgRenderVisible, applyCfgRenderChannels, drivingLightMask, isNightTime, configureCfgLampEmission, cfgLampRenderFlags, poweredAssembly, partLightMask } from './vehicle-lights';
import { createVehicleFlare } from './vehicle-flare';
import { trafficLampDefinitions, createTrafficLamps, type TrafficLamp } from './traffic-lamps';
import { createVehicleBeam, createHeadlightCameraFlare } from './vehicle-beam';
import { conformLightPool, createLightPool, ownLightPool } from './light-pool';
import { linkedRenderPose } from '../engine/linked-render';
import { selectLinkedRule } from '../engine/linked-slots';
import { defaultSuspensionDebug, suspensionDebugMatrix, suspensionCorner, debugRotation, rearArmAdjustment, type SuspensionDebugSettings } from './suspension-debug';
import { configureVehicleMaterial, type VehicleReflectionUniforms } from './vehicle-material';
import { VehicleReflections } from './vehicle-reflections';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TwoFingerCamera, clampZoom } from './touch-camera';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import {assetReadBatch} from './asset-read-batch';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { Lensflare, LensflareElement } from 'three/addons/objects/Lensflare.js';
import type { ScxModel, ScxMesh } from '../formats/scx';
import type { Assets } from '../assets';
import { scxAlphaTestReference, scxDiffuseUsesAlpha, scxUsesVertexPaintMask } from '../formats/scx';
import { PartFactory, poseMatrix, type EnginePart, type EngineWorld } from '../engine/world';
import { modelMatrix } from '../engine/model-transform';
import { loadPartCollision, partContactTriangles } from '../engine/part-collision';
import { DrivingDemo, keyboardDrivingInput } from '../engine/driving-demo';
import type { DrivingInput } from '../engine/driving-demo';
import { HoodLab } from './hood-lab';
import type { PartDefinition } from '../engine/world';
import { previewScope } from '../runtime/preview-scope';
import { CarCrashDemo } from '../engine/car-crash-demo';
import { PanelView } from './panel-view';
import { Vehicle3D } from '../engine/vehicle-3d';
import {RoutePlayback,RouteCheckpoints,routeBodyMatrix,routeSourceSummary,type RouteBenchmark,type RouteCamera,type RoutePose,type RouteMode} from '../engine/route-benchmark';
import type {DriveTelemetry} from '../engine/drive-telemetry';
import { groundRenderDefinition, groundRenderHasChildren, groundRenderIsRoom, groundRoomRenderIds, isStockMapCollisionShell, mapRenderIds } from '../engine/map';
import { parsePackedGround, type PackedGround } from '../formats/ground';
import { entryProperties } from '../formats/rpk';
import { MapTerrain } from '../engine/map-terrain';
import { MapCollision } from '../engine/map-collision';
import { mapObjectPlacements, mapObjectSeed, mapRenderResource, mapRenderDaypart, isNightMapRenderResource, parseIcfg } from '../engine/map-objects';
import { textureAlphaMode } from './texture-alpha';
import { stockContainerTexture } from './stock-container-texture';
import {mapObjectCategory,type MapObjectCategory} from './map-object-category';
import { MapObjectStream, type StreamPlacement, type MapImpostorSource } from './map-object-stream';
import { bakeMapImpostor, IMPOSTOR_CATEGORIES, MapImpostorFade } from './map-impostors';
import { MapDebugView, type MapDebugLayer } from './map-debug-view';
import { MapRoadDebug, type RoadDebugLayer } from './map-road-debug';
import {MapPedestrianDebug,type PedestrianDebugLayer} from './map-pedestrian-debug';
import {loadMapPedestrians} from '../engine/map-pedestrians';
import {PedestrianCrowd} from './pedestrian-crowd';
import { loadMapRoads } from '../engine/map-roads';
import { RoadTrafficCar } from '../engine/road-traffic';
import { Bot, cruisePedals } from '../engine/bot';
import {AgentWorkerClient,agentBody} from '../engine/agent-worker-client';
import { PlayerTrafficDriver } from '../engine/player-traffic-driver';
import {RaceDriver,raceVehicleInput,raceTrafficContact,type JavaRaceControl} from '../engine/race-driver';
import {roadImpactScenario} from '../engine/road-impact-scenario';
import {raceRoadRoutes} from '../engine/road-route';
import {TrafficSpawnIndex,TrafficVehicleLod,initializeTrafficMotion,type TrafficSpawn,type TrafficOccupant} from '../engine/traffic-stream';
import {pickTrafficModel,DEFAULT_TRAFFIC_MODELS,MAX_TRAFFIC_CARS,type TrafficModel,type JavaTrafficBridge,type TrafficStreamHandle} from '../engine/traffic-models';
import { TrafficVehicle } from '../engine/traffic-vehicle';
import { TrafficDamageView } from './traffic-damage-view';
import { TrafficAudio, type TrafficVoice } from '../audio/traffic-audio';
import { vehiclePairContact } from '../engine/vehicle-pair-test';
import type { CfgWheel } from '../formats/cfg';
import { TireEffects } from './tire-effects';
import { CollisionSparks } from './collision-sparks';
import { VehicleAudio } from '../audio/vehicle-audio';
import { RenderObject,type RenderAnimationState } from '../runtime/render-object';
import type { RenderLightSettings, RenderFlareSource } from '../runtime/render-ref-native';
import type { EnvironmentMapSource } from './environment-map';
import { FrameProfiler } from './frame-profiler';
import { SceneLighting } from './scene-lighting';
import { FollowCamera } from './follow-camera';
import { InertialCamera } from './inertial-camera';
import { PathChaseCamera } from './path-chase-camera';
import { skyMaterial } from './sky-material';
import { createResourceLight, parseResourceLight, type ResourceLight } from './resource-light';
import type { JavaSceneCamera } from '../runtime/java-scene-camera';
import { FixedClock } from '../runtime/fixed-clock';
import { extrapolationMatrix } from './render-extrapolation';
import { FramePacer, type FramePacing } from './frame-pacer';
const trafficCarry = new THREE.Matrix4();
const trafficForward = new THREE.Vector3();
/** Re-derive a background driver's pedals from its planned speed each tick (see cruisePedals). */
function trackCruiseSpeed(test:{bot:Bot;vehicle:{body:{velocity:THREE.Vector3;orientation:THREE.Quaternion}}}){
  const body=test.vehicle.body,speed=body.velocity.dot(trafficForward.set(0,0,-1).applyQuaternion(body.orientation));
  const {throttle,brakeAxis}=cruisePedals(test.bot.desiredSpeed,speed);
  test.bot.input={...test.bot.input,throttle,throttleMode:'directional',brake:brakeAxis>.1,brakeAxis};
}
import { TrafficControl,trafficFixtureKind,type TrafficFixture } from '../engine/traffic-control';
import {createTrafficSignals} from './traffic-signals';
import {LodLibrary} from './lod-library';
import {ObjectLod} from './object-lod';
import {lodReach} from './lod-distance';
import {PostProcessing} from './post-processing';
import type {PostFxSettings} from './post-fx-settings';

type TrafficTemplate={group:THREE.Group;bounds:THREE.Box3;height:number;mass:number;wheels:CfgWheel[];lamps:TrafficLamp[];panels:RivalPanelDefinition[];pool?:THREE.Mesh};
type TrafficTestCar={ model:TrafficModel;java?:TrafficStreamHandle;active:boolean;placed?:boolean;lod:TrafficVehicleLod;car:RoadTrafficCar;bot:Bot;vehicle:TrafficVehicle;damage:TrafficDamageView|RivalPanelView;lamps:Awaited<ReturnType<typeof createTrafficLamps>>;pool?:{mesh:THREE.Mesh;at:THREE.Vector3;forward:THREE.Vector3};voice?:TrafficVoice;group:THREE.Group;wheels:{mount:THREE.Group;rotor:THREE.Group}[] };

export interface MapFogSettings { color: number; near: number; far: number }
const DEFAULT_MAP_FOG: MapFogSettings = { color: 0x8295a3, near: 260, far: 900 };
function transmissionCondition(part?: EnginePart) {
  if (!part) return 1;
  let total = 0, count = 0;
  const visit = (node: EnginePart) => { total += node.condition; count++; for (const child of node.children.values()) visit(child); };
  visit(part);
  return count ? total / count : 1;
}

const partRenderPose = (part: EnginePart) => part.renderAdjustment.clone().multiply(part.definition.config.renderPose ? poseMatrix(part.definition.config.renderPose) : new THREE.Matrix4());
function bindLinkedRender(group: THREE.Group, links: number[] | undefined, model: ScxModel, pose?: import('../formats/cfg').CfgPose, rules?: number[][]) {
  if (!links?.length) return;
  const bounds = new THREE.Box3(), renderPose = pose ? poseMatrix(pose) : new THREE.Matrix4();
  const point = new THREE.Vector3();
  for (const mesh of model.meshes) for (let i = 0; i < mesh.positions.length; i += 3)
    bounds.expandByPoint(point.fromArray(mesh.positions, i).multiplyScalar(0.01).applyMatrix4(renderPose));
  const meshBounds = new THREE.Box3();
  for (const mesh of model.meshes) for (let i = 0; i < mesh.positions.length; i += 3)
    meshBounds.expandByPoint(point.fromArray(mesh.positions, i));
  group.userData.linkedRender = { links, rules: rules ?? [links], bounds, renderPose, baseMatrix: group.matrix.clone(), meshCenter: meshBounds.getCenter(new THREE.Vector3()) };
}
function syncLinkedRenders(part: EnginePart, group: THREE.Group, debug?: SuspensionDebugSettings) {
  for (const child of group.children) {
    const binding = child.userData.linkedRender;
    if (!binding) continue;
    const links = selectLinkedRule(part, binding.rules);
    const pose = links && linkedRenderPose(part, links, binding.bounds);
    if (!pose) { child.matrix.copy(binding.baseMatrix); child.matrixWorldNeedsUpdate = true; continue; }
    // Single-anchor additional renders are the control arms; the CV shaft has
    // two anchors and must retain its independent rotation controls.
    if (!links![1]) {
      child.matrix.makeScale(100, 100, 100).multiply(partRenderPose(part).invert())
        .multiply(pose).multiply(binding.renderPose).multiply(new THREE.Matrix4().makeScale(0.01, 0.01, 0.01));
      if (debug && (suspensionCorner(part) ?? -1) >= 2) {
        const center = binding.meshCenter;
        const adjustment = rearArmAdjustment(debug, suspensionCorner(part)!);
        child.matrix.multiply(new THREE.Matrix4().makeTranslation(...adjustment.offset.map(value => value * 100) as [number, number, number]))
          .multiply(new THREE.Matrix4().makeTranslation(center.x, center.y, center.z))
          .multiply(debugRotation(adjustment.rotation))
          .multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z));
      }
      child.matrixWorldNeedsUpdate = true;
      continue;
    }
    if (debug && debug.rearShaftRotation.some(value => value !== 0) && (suspensionCorner(part) ?? -1) >= 2) {
      const center = binding.bounds.getCenter(new THREE.Vector3());
      pose.multiply(new THREE.Matrix4().makeTranslation(center.x, center.y, center.z))
        .multiply(debugRotation(debug.rearShaftRotation))
        .multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z));
    }
    child.matrix.makeScale(100, 100, 100).multiply(partRenderPose(part).invert())
      .multiply(pose).multiply(binding.renderPose).multiply(new THREE.Matrix4().makeScale(0.01, 0.01, 0.01));
    child.matrixWorldNeedsUpdate = true;
  }
}

export class Viewer {
  private javaFlapReader?: (id: number) => boolean;
  setJavaFlapReader(read: (id: number) => boolean) { this.javaFlapReader = read; }
  /** Optional garage alignment override; normal Java setsteer resumes when cleared. */
  calibrationSteering?: number;
  private suspensionDebug = defaultSuspensionDebug();
  private suspensionDebugActive = false;
  private visualPartMatrix(part: EnginePart) {
    return this.suspensionDebugActive ? suspensionDebugMatrix(part, this.suspensionDebug) : part.matrix();
  }
  setSuspensionDebug(settings: SuspensionDebugSettings) {
    this.suspensionDebug = structuredClone(settings);
    this.suspensionDebugActive = Object.values(settings).some((values: number[]) => values.some(value => value !== 0));
    for (const [part, group] of this.proxies) {
      if(!group.userData.panelViewOwnsTransform)group.matrix.copy(modelMatrix(this.visualPartMatrix(part), partRenderPose(part)));
      group.matrixWorldNeedsUpdate = true;
      syncLinkedRenders(part, group, this.suspensionDebug);
    }
  }
  readonly profiler: FrameProfiler;
  private performanceContext?:()=>string[];
  setPerformanceContext(read?:()=>string[]){this.performanceContext=read;}
  private readonly graphicsDiagnostics:GraphicsDiagnostics;
  private readonly inspection:InspectionCamera;
  private readonly rayOcclusion:MapRaycastOcclusion;
  private readonly gpuOcclusion:MapGpuOcclusion;
  setGpuOcclusionDebug(mode:string){this.gpuOcclusion.debugMode=mode;}
  setGpuOcclusionApply(enabled:boolean){this.gpuOcclusion.applyResults=enabled;}
  setGpuOcclusionFreeze(frozen:boolean){this.gpuOcclusion.freeze=frozen;}
  setGpuOcclusionInterval(frames:number){if(Number.isInteger(frames)&&frames>=1&&frames<=12)this.gpuOcclusion.intervalFrames=frames;}
  setGpuOcclusionEnabled(enabled:boolean){this.gpuOcclusion.setEnabled(enabled);if(enabled)this.rayOcclusion.setEnabled(false);}
  setRaycastOcclusionEnabled(enabled:boolean){this.rayOcclusion.setEnabled(enabled);}
  setRaycastOcclusionBudget(ms:number){if(Number.isFinite(ms)&&ms>=.5&&ms<=8)this.rayOcclusion.budgetMs=ms;}
  private inspectResident=false;
  private inspectionManualOverride=false;
  private mapPackPath?:string;
  private collisionOnlyMapMeshes=0;
  private lastNight=false;
  private nightMapVariants=0;
  private nightMapInstances=0;
  private geometryCutoff=false;
  private staticBatching=false;
  private autoMapLod=true;
  /** Generated meshoptimizer LOD chains shared by map objects and vehicles. */
  private readonly lodLibrary=new LodLibrary();
  readonly vehicleLod=new ObjectLod(this.lodLibrary);
  private readonly vehicleLodRefresh=this.lodLibrary.onChange(()=>this.vehicleLod.refresh());
  get lodInfo(){return `Vehicle LOD: ${this.vehicleLod.enabled?'on':'off'} · ${this.vehicleLod.size} tracked · ${this.lodLibrary.info}`;}
  setVehicleLodEnabled(enabled:boolean){this.vehicleLod.enabled=enabled;}
  /**
   * Compile programs for objects about to appear, against the live scene lights, without blocking: with
   * KHR_parallel_shader_compile the driver links in the background and the promise resolves when ready.
   */
  private warmShaders(objects:THREE.Object3D[]):Promise<unknown> {
    // A detached holder: traversal sees the objects without reparenting them out of the stream.
    const holder=new THREE.Object3D();holder.children=objects;
    // The other part of the day first, in the background; the current state last, so its programs are what
    // the returned promise waits for (compileAsync polls each material's current program).
    void this.compileDaypart(holder,!this.lastNight);
    return this.compileDaypart(holder,this.lastNight);
  }
  /**
   * Compile programs as they will be needed by day or night. Night swaps the sun to hard shadows and turns on
   * the player's headlight spots; both are part of every lit program's key, so a dusk switch would otherwise
   * recompile every material on the spot. Only the synchronous program creation sees the temporary state.
   */
  private compileDaypart(objects:THREE.Object3D,night:boolean):Promise<unknown> {
    const renderer=this.renderer,shadowType=renderer.shadowMap.type,added:THREE.SpotLight[]=[],hidden:THREE.SpotLight[]=[];
    const spots:THREE.SpotLight[]=[];this.scene.traverse(object=>{if((object as THREE.SpotLight).isSpotLight)spots.push(object as THREE.SpotLight);});
    const visible=(light:THREE.Object3D)=>{for(let o:THREE.Object3D|null=light;o;o=o.parent)if(!o.visible)return false;return true;};
    try{
      if(night!==this.lastNight){
        renderer.shadowMap.type=night?THREE.BasicShadowMap:THREE.PCFSoftShadowMap;
        if(night){const lit=spots.filter(visible).length;for(let i=lit;i<Math.max(2,spots.length);i++){const spot=new THREE.SpotLight();spot.castShadow=false;this.scene.add(spot);added.push(spot);}}
        else for(const spot of spots)if(spot.visible&&visible(spot)){spot.visible=false;hidden.push(spot);}
      }
      return renderer.compileAsync(objects,this.camera,this.scene).catch(()=>undefined);
    }catch{return Promise.resolve();}
    finally{
      for(const spot of added){spot.removeFromParent();spot.dispose();}for(const spot of hidden)spot.visible=true;
      renderer.shadowMap.type=shadowType;
    }
  }
  private lodStrength=1;
  get lodReachDistance(){return lodReach(this.mapStreamRange,this.lodStrength);}
  /** Shared by map objects and vehicles: higher strength reaches the coarsest level closer to the camera. */
  setLodStrength(strength:number){this.lodStrength=strength;this.mapStream?.setLodStrength(strength);this.nextStreamUpdate=-Infinity;}
  private tightMapFrustum=true;
  private globalFacadeBatching=false;
  private mapGlobalFacadeBatching=false;
  setGlobalFacadeBatching(enabled:boolean){this.globalFacadeBatching=enabled;if(enabled)this.unifiedBuildingMaterials=true;}
  private unifiedBuildingMaterials=false;
  private mapUnifiedBuildingMaterials=false;
  private readonly unifiedBuildingOutputs=new Map<THREE.Material,{parts:number}>();
  private readonly buildingTextureArrays=new BuildingTextureArrays();
  setUnifiedBuildingMaterials(enabled:boolean){this.unifiedBuildingMaterials=enabled;}
  private unifyBuildingParts(parts:THREE.Mesh[],warnings:string[]){
    const plans=planBuildingBatches(parts),replaced=new Set<THREE.Mesh>(),outputs:THREE.Mesh[]=[];
    for(const plan of plans){
      let array:ReturnType<BuildingTextureArrays['acquire']>|undefined,material:THREE.MeshStandardMaterial|undefined;
      try{
        array=this.buildingTextureArrays.acquire(this.renderer,plan.materials);
        const source=plan.materials[0],first=plan.parts[0];
        material=new THREE.MeshStandardMaterial({color:0xffffff,roughness:source.roughness,metalness:source.metalness,
          side:THREE.DoubleSide,shadowSide:THREE.DoubleSide,depthTest:source.depthTest,depthWrite:source.depthWrite,
          blending:source.blending,polygonOffset:source.polygonOffset,polygonOffsetFactor:source.polygonOffsetFactor,polygonOffsetUnits:source.polygonOffsetUnits});
        this.lighting.configureMaterial(material,true,false);this.mapDistanceCutoff.configure(material);this.staticMapShadows.configure(material);
        this.mapBackfaces.configure(material,plan.geometry);configureBuildingArrayMaterial(material,array.texture);
        const mesh=new THREE.Mesh(plan.geometry,material);mesh.name=`${first.name} / unified ${plan.parts.length} parts`;
        mesh.castShadow=first.castShadow;mesh.receiveShadow=first.receiveShadow;mesh.renderOrder=first.renderOrder;mesh.layers.mask=first.layers.mask;
        mesh.userData={...first.userData,unifiedBuilding:true};outputs.push(mesh);for(const p of plan.parts)replaced.add(p);
        const owned=array,ownedMaterial=material;
        this.unifiedBuildingOutputs.set(material,{parts:plan.parts.length});
        material.addEventListener('dispose',()=>{owned.release();this.unifiedBuildingOutputs.delete(ownedMaterial);});
      }catch(error){array?.release();material?.dispose();plan.geometry.dispose();warnings.push(`Unified building ${plan.parts[0].name}: ${String(error)}`);}
    }
    const retained=parts.filter(p=>!replaced.has(p)),materials=new Set<THREE.Material>(),geometries=new Set<THREE.BufferGeometry>(),textures=new Set<THREE.Texture>();
    for(const part of replaced){geometries.add(part.geometry);for(const m of Array.isArray(part.material)?part.material:[part.material])materials.add(m);}
    const keptMaterials=new Set(retained.flatMap(p=>Array.isArray(p.material)?p.material:[p.material]));
    const keptTextures=new Set([...keptMaterials].flatMap(m=>[...Object.values(m),...Object.values(m.userData)].filter((v):v is THREE.Texture=>v instanceof THREE.Texture)));
    for(const geometry of geometries)if(!retained.some(p=>p.geometry===geometry))geometry.dispose();
    for(const m of materials)if(!keptMaterials.has(m)){
      for(const value of [...Object.values(m),...Object.values(m.userData)])if(value instanceof THREE.Texture&&!keptTextures.has(value))textures.add(value);
      m.dispose();
    }
    for(const texture of textures)texture.dispose();
    return [...retained,...outputs];
  }
  private precachedObjectCells=false;
  private objectCellSize=128;
  async setPrecachedObjectCells(enabled:boolean,size=128){
    this.precachedObjectCells=enabled;this.objectCellSize=size;
    this.rayOcclusion.reset();this.gpuOcclusion.reset();
    await this.mapStream?.setCachedCells(enabled,size);
    this.nextStreamUpdate=-Infinity;this.staticMapShadows.reset();this.vehicleReflections.reset();
  }
  private hideMapTrees=false;
  private readonly hiddenMapCategories=new Set<MapObjectCategory>();
  setMapObjectCategoryHidden(category:MapObjectCategory,hidden:boolean){
    if(hidden)this.hiddenMapCategories.add(category);else this.hiddenMapCategories.delete(category);
    this.mapStream?.setCategoryHidden(category,hidden);this.nextStreamUpdate=-Infinity;
    this.staticMapShadows.reset();this.vehicleReflections.reset();this.rayOcclusion.reset();this.gpuOcclusion.reset();
  }
  setMapTreesHidden(hidden:boolean){this.hideMapTrees=hidden;this.setMapObjectCategoryHidden('trees',hidden);}
  /** Trees, streetlights and bins beyond this many metres are camera-facing impostors (map-impostors.ts); 0 keeps real models. */
  private impostorDistance=60;
  private readonly impostorKinds=new Set<MapObjectCategory>(IMPOSTOR_CATEGORIES);
  private readonly impostorFade=new MapImpostorFade();
  setImpostorDistance(metres:number){this.impostorDistance=metres;this.mapStream?.setImpostorDistance(metres);this.nextStreamUpdate=-Infinity;}
  setImpostorCategory(category:MapObjectCategory,enabled:boolean){
    if(enabled)this.impostorKinds.add(category);else this.impostorKinds.delete(category);
    this.mapStream?.setImpostorCategory(category,enabled);this.nextStreamUpdate=-Infinity;
  }
  /** Bins and movable props are drawn only within this many metres; 0 draws them at full range. */
  private nearPropReach=50;
  setNearPropReach(metres:number){this.nearPropReach=metres;this.mapStream?.setNearPropReach(metres);this.nextStreamUpdate=-Infinity;this.staticMapShadows.reset();}
  private bakeMapImpostor(meshes:readonly THREE.Mesh[],category:MapObjectCategory):MapImpostorSource|undefined{
    const atlas=bakeMapImpostor(this.renderer,meshes,this.lighting.vertexColors.value);
    if(!atlas)return undefined;
    const material=this.impostorFade.createImpostorMaterial(atlas,category);
    // No static shadow mask: the quad runs through the middle of the crown, where the model's own leaves shade it.
    this.lighting.configureMaterial(material,false);
    return {geometry:atlas.geometry,material,dispose:()=>{material.dispose();atlas.dispose();}};
  }
  private sharedMapMaterials=true;
  private earlyMapCulling=true;
  setMapRenderProfile(optimized:boolean,tightFrustum=optimized){
    this.sharedMapMaterials=optimized;this.earlyMapCulling=optimized;this.setTightMapFrustumEnabled(tightFrustum);
  }
  setTightMapFrustumEnabled(enabled:boolean){this.tightMapFrustum=enabled;this.mapStream?.setTightFrustum(enabled);this.nextStreamUpdate=-Infinity;}
  setStaticBatchingEnabled(enabled:boolean){this.staticBatching=enabled;this.mapStream?.setStaticBatching(enabled);this.nextStreamUpdate=-Infinity;}
  setAutoMapLodEnabled(enabled:boolean){this.autoMapLod=enabled;this.mapStream?.setAutoLod(enabled);this.nextStreamUpdate=-Infinity;}
  private readonly mapDistanceCutoff=new MapDistanceCutoff();
  private readonly mapBackfaces=new MapBackfaceCulling();
  private streamThrottle=true;
  private streamIntervalMs=100;
  private nextStreamUpdate=-Infinity;
  private farPlaneEnabled=false;
  private normalCameraFar=1000;
  setFarPlaneEnabled(enabled:boolean){this.farPlaneEnabled=enabled;this.updateFarPlane();this.nextStreamUpdate=-Infinity;}
  private updateFarPlane(){
    const far=this.farPlaneEnabled&&this.mapStream?Math.max(this.camera.near+.001,Math.min(this.normalCameraFar,this.mapStreamRange)):this.normalCameraFar;
    if(this.camera.far!==far){this.camera.far=far;this.camera.updateProjectionMatrix();}
  }
  setStreamThrottleEnabled(enabled:boolean){this.streamThrottle=enabled;this.nextStreamUpdate=-Infinity;}
  setStreamIntervalMs(ms:number){
    if(!Number.isFinite(ms)||ms<0)return;
    this.streamIntervalMs=ms;this.nextStreamUpdate=-Infinity;
  }
  private updateMapStream(now:number){
    if(!this.mapStream)return;
    const continuation=this.streamThrottle&&now<this.nextStreamUpdate;
    if(continuation&&!this.mapStream.hasPendingWork)return;
    this.mapStream.update(this.camera.position,this.camera,continuation);
    if(!continuation)this.nextStreamUpdate=now+this.streamIntervalMs;
  }
  setMapBackfaceCullingEnabled(enabled:boolean){this.mapBackfaces.setEnabled(enabled);}
  private experimentalHubGeometry = false;
  setExperimentalHubGeometry(enabled: boolean) {
    this.experimentalHubGeometry = enabled;
    for (const part of this.proxies.keys()) part.world.experimentalHubGeometry = enabled;
  }
  private updateCutoff(){this.mapDistanceCutoff.enabled.value=this.geometryCutoff&&!(this.inspection.enabled&&this.inspectResident)?1:0;}
  setGeometryCutoffEnabled(enabled:boolean){this.geometryCutoff=enabled;this.mapStream?.setGeometryCutoff(enabled);this.updateCutoff();}
  setGraphicsDiagnosticsEnabled(enabled:boolean){this.graphicsDiagnostics.enabled=enabled;this.profiler.setDetailedGpu(enabled);}
  private worldModels=new WeakMap<Assets,Map<string,Promise<THREE.Group>>>();
  private worldEditRestore?:{inspection:boolean;resident:boolean};
  /** What engine mods' world (src/render/world-mods.ts) needs from the viewer. */
  private worldModsHost():import('./world-mods').WorldHost{
    return {
      scene:this.scene,container:this.container,
      camera:()=>this.inspection.enabled?this.inspection.camera:this.camera,
      generation:()=>this.generation,
      loadModel:(assets,pack,id)=>{
        let cache=this.worldModels.get(assets);if(!cache){cache=new Map();this.worldModels.set(assets,cache);}
        const key=`${normalizePath(pack)}:${id}`;let pending=cache.get(key);
        if(!pending){
          const generation=this.generation;
          pending=(async()=>{
            const model=await assets.modelForResource(pack,id),parsed=await parseScxAsync(await assets.read(model.path)),group=new THREE.Group();
            // Not tied to one map: a placed object outlives the generation it was first loaded in.
            const warnings=await this.append(parsed,assets,model.textures,group,generation,true,()=>true,undefined,undefined,false,THREE.DoubleSide);
            if(!group.children.length)throw Error(warnings[0]??`Model ${pack}:0x${id.toString(16)} is empty`);
            for(const part of group.children)if(part instanceof THREE.Mesh){part.geometry.scale(.01,.01,.01);part.castShadow=true;part.userData.staticMapCaster=false;}
            return group;
          })();
          cache.set(key,pending);pending.catch(()=>cache!.delete(key));
        }
        return pending;
      },
      loadCar:async(assets,pack,id)=>{const template=await this.trafficTemplate(assets,{pack,id,weight:1});return {group:template.group,bounds:template.bounds,mass:template.mass,wheels:template.wheels};},
      parkedCars:this.parkedCars,
      loadCharacter:(assets,id)=>loadSkinnedCharacter(assets,async(bytes,path)=>{
        const key=path.toLowerCase();let texture=this.javaCharacterTextures.get(key);
        if(!texture){texture=this.texture(bytes,path);this.javaCharacterTextures.set(key,texture);texture.catch(()=>this.javaCharacterTextures.delete(key));}
        return (await texture).clone();
      },'humans.rpk',id),
      vehicles:()=>{const bodies=this.parkedCars.bodies();if(this.trafficPeer)bodies.push(this.trafficPeer.body);for(const car of this.trafficCars)if(car.active)bodies.push(car.vehicle.body);return bodies;},
      timeScale:()=>this.scriptTimeScale?.()??1,
      timeOfDay:()=>this.timeOfDay(),
      previewTimeOfDay:seconds=>{this.timeOfDayPreview=seconds;},
      freeCamera:enabled=>{
        if(enabled){
          if(!this.worldEditRestore)this.worldEditRestore={inspection:this.inspection.enabled,resident:this.inspectResident};
          const forward=this.camera.getWorldDirection(new THREE.Vector3()),target=this.camera.position.clone().addScaledVector(forward,12);
          this.setInspectResidentEnabled(true);this.setInspectionCameraEnabled(true);
          this.inspection.helpers.visible=false;this.inspection.controls.target.copy(target);this.inspection.controls.update();
          // Java may hide the mouse on the viewport while driving (java-mouse.ts); the editor needs it.
          this.inspection.surface.classList.add('world-editing');
          return {camera:this.inspection.camera,surface:this.inspection.surface,controls:this.inspection.controls};
        }
        const restore=this.worldEditRestore;this.worldEditRestore=undefined;
        this.inspection.surface.classList.remove('world-editing');
        if(restore){this.setInspectionCameraEnabled(restore.inspection);this.setInspectResidentEnabled(restore.resident);}
        return undefined;
      },
    };
  }
  setInspectionCameraEnabled(enabled:boolean){this.inspectionManualOverride=true;this.inspection.replay=false;this.inspection.setEnabled(enabled,this.controls.target);if(enabled){this.inspection.camera.far=this.normalCameraFar;this.inspection.camera.updateProjectionMatrix();}this.mapStream?.setInspectResident(enabled&&this.inspectResident);this.updateCutoff();}
  setInspectResidentEnabled(enabled:boolean){this.inspectResident=enabled;this.mapStream?.setInspectResident(this.inspection.enabled&&enabled);this.updateCutoff();}
  resetInspectionCamera(){this.inspection.reset(this.controls.target);this.inspection.camera.far=this.normalCameraFar;this.inspection.camera.updateProjectionMatrix();}
  graphicsDebugLines(fullReport=true){return [
    `FPS ${this.fps}`,
    `Map ambience: emitters ${this.mapAmbience?.stats.emitters??0} · nearby ${this.mapAmbience?.stats.nearby??0} · voices ${this.mapAmbience?.stats.voices??0} · pending ${this.mapAmbience?.stats.pending??0}`,
    ...(this.ambientAudio?[this.ambientAudio.diagnosticLine()]:[]),
    `Detailed diagnostics: ${this.graphicsDiagnostics.enabled?'on':'off'} · displayed vehicles ${new Set([...this.proxies.keys()].map(p=>p.world)).size} · vehicle part proxies ${this.proxies.size}`,
    `Java scene: render nodes ${this.javaRenderNodes.size} · lights ${this.javaRenderLights.size} · characters ${this.javaCharacters.size} · driver bindings ${this.javaDrivers.size}`,
    `Map: ${this.mapPackPath??'none'} · primary camera: ${this.camera.position.toArray().map(n=>n.toFixed(2)).join(', ')} · streaming focus: ${(this.mapStreamFocus??this.camera.position).toArray().map(n=>n.toFixed(2)).join(', ')}`,
    `Suspension bone animation: ${this.suspensionBonesEnabled?'on':'off'} · bound parts ${this.suspensionSkins.size}`,
    `Static environment: ${this.environmentPath??'none'}`,
    `Lighting ${this.lighting.dynamic.value?'on':'off'} · vertex colors ${this.lighting.vertexColors.value?'on':'off'} · dynamic shadows ${this.lighting.shadows?'on':'off'} · baked ${this.bakedLightmaps.value?'on':'off'} · brake helping ${this.drivingHelping.brake.toFixed(2)} · steer helping ${this.drivingHelping.steer.toFixed(2)} · clutch helping ${this.drivingHelping.clutch.toFixed(2)} · acceleration helping ${this.drivingHelping.acceleration.toFixed(2)} · ABS ${this.drivingHelping.abs.toFixed(2)} · headlights plain spots · shadow filter ${this.renderer.shadowMap.type===THREE.BasicShadowMap?'hard (night)':'soft'} ${this.sunLight.shadow.mapSize.x}² · reflections ${this.vehicleReflections.enabled?'on':'off'}`,
    `Unified building materials: ${this.mapUnifiedBuildingMaterials?'on':'off'}${this.unifiedBuildingMaterials!==this.mapUnifiedBuildingMaterials?' (reload map to apply selection)':''} · prepared parts ${[...this.unifiedBuildingOutputs.values()].reduce((n,v)=>n+v.parts,0)} → ${this.unifiedBuildingOutputs.size} · array storage ≈ ${(this.buildingTextureArrays.bytes/1048576).toFixed(1)} MiB (${this.buildingTextureArrays.count} shared arrays)`,
    `Map variants: day/night swap (${this.mapStream&&this.lastNight?'night':'day'}) · night batches ${this.nightMapVariants} · component instances ${this.nightMapInstances}`,
    `Collision-only map meshes excluded from rendering: ${this.collisionOnlyMapMeshes}`,
    `Map back-face culling: ${this.mapBackfaces.enabled?'on':'off'} (opaque, consistent winding only; two-sided shadows)`,
    `Map render preparation: shared materials ${this.sharedMapMaterials?'on':'off'} · early main-pass culling ${this.earlyMapCulling?'on':'off'}`,
    'Ground material batching: on (required surface sections share resident geometry batches)',
    `Scene transform cache: ${this.stableTransforms?'on':'off'} (unchanged containers; dynamic children still update)`,
    `Experimental hub geometry: ${this.experimentalHubGeometry?'on':'off'} (pose only; supported independent arm/hub 0/-1; unsupported corners retain legacy pose)`,
    `Streamer updates: ${this.streamThrottle?`interval ${this.streamIntervalMs} ms`:'every frame'}`,
    `Far plane: ${this.farPlaneEnabled?'on':'off'} · primary camera far ${this.camera.far.toFixed(1)} m`,
    `Auxiliary map caster instances (excluded from main color): ${this.mapStream?.auxiliaryVisible??0}`,
    this.lodInfo,
    ...(this.mapStream?[this.mapStream.chunkInfo,this.mapStream.optimizationInfo,this.mapStream.treeInfo,this.mapStream.impostorInfo,this.mapStream.cachedCellInfo,this.mapStream.globalFacadeInfo]:[]),
    ...this.rayOcclusion.lines(),...this.gpuOcclusion.lines(),
    ...(this.inspection.enabled?[`Observer camera · streamer/culling still use primary camera`,
      `Observer position: ${this.inspection.camera.position.toArray().map(n=>n.toFixed(2)).join(', ')} · far ${this.inspection.camera.far.toFixed(1)} m`,
      `Primary submissions: ${this.mapStream?.primaryVisible??0} · observer batch: ${this.mapStream?.visible??0} · resident: ${this.mapStream?.active??0}`]:[]),
    ...(fullReport?this.graphicsDiagnostics.lines(this.scene):[]),
    ...(this.physicsWork?[this.physicsWork]:[]),...(fullReport?this.performanceContext?.()??[]:[])];}
  physicsWork = '';
  private frameDuration = 1000 / 60;
  private previousFrame?: number;
  get fps() { return Math.round(1000 / this.frameDuration); }
  get streamInfo() { return this.mapStream ? `Map instances: submitted ${this.mapStream.visible} · resident ${this.mapStream.active} · indexed ${this.mapStream.total} · ${this.mapStream.queueInfo}` : ''; }
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.01, 1000);
  private controls: OrbitControls;
  private model = new THREE.Group();
  private stableTransforms=true;
  setStableTransformsEnabled(enabled:boolean){this.stableTransforms=enabled;}
  private javaRenderRoot = new THREE.Group();
  private javaRenderNodes = new Map<number, THREE.Group>();
  private javaRenderModels = new Map<number, THREE.Group>();
  /** SCX path of script models drawn unmodified (no texture swaps or colour), for static-map duplicate checks. */
  private javaRenderPaths = new Map<number, string>();
  private readonly staticDuplicates = new StaticMapDuplicates();
  private javaSkyDomeNodes = new Map<number, { group: THREE.Group; offset: THREE.Vector3 }>();
  private javaRenderTypes = new Map<number, string>();
  private javaRenderRequests = new Map<number, number>();
  private javaRenderRevisions = new Map<number, number>();
  private javaRenderTemplates = new Map<string, Promise<THREE.Group>>();
  private driverIk?:DriverIk;private driverCutawayVisibility=new Map<THREE.Group,boolean>();
  private driverCameraChassis?:EnginePart;
  private javaDrivers=new Map<number,{node:RenderObject;chassis:EnginePart;driver?:DriverIk;pending?:Promise<void>}>();
  private readonly vehiclePhysics=new VehiclePhysicsClient();
  private readonly parkedCars=new ParkedCars();
  private parkedPrevious?:number;
  private readonly registerTrafficTickContacts=this.vehiclePhysics.setTickContacts(()=>{this.trafficPeerContacts();this.parkedCars.contacts(this.trafficPeer);});
  /**
   * Player against road traffic on every 120 Hz player physics tick. In the 60 Hz traffic loop the player had
   * already moved a whole rendered frame (≈1.9 m at 200 km/h and 30 fps), so a check per frame could skip a
   * 1.8 m wide car or find it so deep that the push-out sent the player through. Distant LOD cars are tested
   * too: an overlap makes them physical, so a car outside the physics radius still stops a fast player.
   */
  private trafficPeerContacts(){
    const peer=this.trafficPeer;if(!peer||!this.trafficTestEnabled)return;
    for(const test of this.trafficCars)if(test.active)this.trafficPeerContact(peer,test);
  }
  private trafficPeerContact(peer:Vehicle3D,test:TrafficTestCar){
    const hit=vehiclePairContact(peer.body,test.vehicle.body);if(!hit)return;
    if(hit.impulse.lengthSq()>1){peer.vehicleContact(hit.impulse,hit.point,test.vehicle.body.bounds.clone().applyMatrix4(test.vehicle.body.matrix()),hit.closing);test.bot.hit(hit.impulse.clone().negate(),hit.point,hit.closing);}
    const total=1/peer.body.mass+1/test.vehicle.body.mass,correction=Math.min(.15,Math.max(0,hit.depth-.002)*.6);
    peer.body.position.addScaledVector(hit.normal,correction/peer.body.mass/total);test.vehicle.body.position.addScaledVector(hit.normal,-correction/test.vehicle.body.mass/total);
  }
  private javaRaces=new Map<EnginePart,{car:Vehicle3D;update(now:number):void;publish():void;pause():void;dispose():void}>();
  private sceneVisibility=new SceneVisibility();
  readonly framePacer=new FramePacer();
  setFramePacing(mode:FramePacing){this.framePacer.setMode(mode);}
  private *visibilityObjects(compactMap:boolean):Iterable<VisibilityObject>{
    const cars=[...this.javaRaces.values()].map(r=>r.car);
    if(this.trafficPeer)cars.push(this.trafficPeer);
    const bounds=new Map(cars.map(car=>[car.root,car.body.bounds.clone().applyMatrix4(car.body.matrix()).expandByScalar(.5)]));
    for(const [part,object]of this.proxies){let root=part;while(root.parent)root=root.parent;yield {object,bounds:bounds.get(root)};}
    for(const car of this.trafficCars)if(car.active)yield {object:car.group,bounds:car.vehicle.body.bounds.clone().applyMatrix4(car.vehicle.body.matrix()).expandByScalar(.5)};
    for(const [id,object]of this.javaRenderNodes)if(!this.javaSkyDomeNodes.has(id))yield {object};
    for(const binding of this.javaDrivers.values())if(binding.driver)yield {object:binding.driver.root};
    if(this.pedestrianCrowd)yield* this.pedestrianCrowd.visibilityObjects();
    if(compactMap)return;
    for(const object of [...this.staticMapRoot?.children??[]]){
      if(object.userData.globalFacadeBatch||object.userData.mergedStatic)continue;
      yield {object,exclude:!!object.userData.streamAuxiliary};
    }
  }
  get vehicleSceneRevision(){return this.generation;}
  private javaCharacters=new Map<number,{character:SkinnedCharacter;node:RenderObject;key:string;serial:number;ready:boolean;state?:RenderAnimationState;revision?:number}>();
  private javaCharacterTextures=new Map<string,Promise<THREE.Texture>>();
  private javaRenderLights = new Map<number, { key: string; group: THREE.Group }>();
  private javaLightDefinitions = new Map<string, Promise<ResourceLight | null>>();
  private proxies = new Map<EnginePart, THREE.Group>();
  /** Per physics world: parent of its part proxies and drivers, carrying them from the last tick to render time. */
  private renderCarriers = new Map<EngineWorld, THREE.Group>();
  private internalView = false;
  private readonly vehicleReflections = new VehicleReflections();
  private readonly reflectionUniforms: VehicleReflectionUniforms = {
    environment: { value: null }, available: { value: 0 }, dynamic: { value: 0 },
  };
  private postFx!: PostProcessing;
  /** Bloom, light balance and exposure for the main view; all off draws straight to the canvas. */
  private readonly modBufferSize=new THREE.Vector2();private modFrameTime=0;
  setPostProcessing(settings: PostFxSettings) { this.postFx.setSettings(settings); }
  setRealReflectionsEnabled(enabled: boolean) {
    this.vehicleReflections.enabled = enabled; this.reflectionUniforms.dynamic.value = enabled ? 1 : 0;
    if (!enabled) this.vehicleReflections.reset();
  }
  private inertialCameraEnabled = false;
  setInertialCameraEnabled(enabled: boolean) { this.inertialCameraEnabled = enabled; }
  private collisionMeshes = new Map<EnginePart, number[]>();
  private alphaModes = new Map<string, ReturnType<typeof textureAlphaMode>>();
  private skyFogUniforms = new Set<{ color: THREE.Color; enabled: { value: number } }>();
  private mapFogEnabled = true;
  private grid = new THREE.GridHelper(12, 24, 0x46515a, 0x222c34);
  private driveGrid = new THREE.GridHelper(2000, 1000, 0x798893, 0x45535b);
  private ground = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), new THREE.MeshStandardMaterial({ color: 0x171f25, roughness: 1, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  private frame?: (now: number) => void;
  private afterFrame?:()=>void;
  private suspensionPlayground?:SuspensionPlayground;
  private lodPlayground?:LodPlayground;
  private suspensionSkins=new Map<EnginePart,VehicleSuspensionSkin>();
  private suspensionBonesEnabled=true;
  setSuspensionBonesEnabled(enabled:boolean){this.suspensionBonesEnabled=enabled;for(const binding of this.suspensionSkins.values())binding.setEnabled(enabled);}
  private releaseSuspensionSkin(part:EnginePart){this.suspensionSkins.get(part)?.dispose();this.suspensionSkins.delete(part);}
  private characterPreview?:SkinnedCharacter;
  private characterFollowingRagdoll=false;
  private frameCapture?:{resolve:(blob:Blob)=>void;reject:(reason:Error)=>void};
  captureFrame(){return new Promise<Blob>((resolve,reject)=>{
    if(this.frameCapture){reject(Error('A frame capture is already pending'));return;}
    this.frameCapture={resolve,reject};
  });}
  private routeStatus?:string;
  private routeReferenceLines:string[]=[];
  private renderRecorder?:DriveTelemetry;
  benchmarkDebugLines(){
    const info=this.renderer.info.render,size=this.renderer.getDrawingBufferSize(new THREE.Vector2());
    return [this.routeStatus??'Route benchmark idle',`FPS ${this.fps}`,...this.routeReferenceLines,`Draw calls ${info.calls} · triangles ${info.triangles.toLocaleString('en-US')}`,
      `Drawing buffer ${size.x} × ${size.y}`, 'Java game loop / OSD: off · live counters refresh every 500 ms',...this.rayOcclusion.lines(),...this.gpuOcclusion.lines(),...(this.physicsWork?[this.physicsWork]:[]),...this.profiler.lines()];
  }
  private stopDriving?: () => void;
  private scriptCamera?: () => JavaSceneCamera | null;
  private scriptCameraId?: number;
  private scriptCameraPose?:{id:number;position:THREE.Vector3;target:THREE.Vector3};
  private scriptPathChase=new PathChaseCamera();
  private scriptPathChaseActive=false;
  private scriptTimeOfDay?: () => number;
  private scriptTimeScale?:()=>number;private ambientEffectsVolume?:()=>number;
  private mapAmbience?:MapAmbience;private ambientAudio?:AmbientAudio;
  private drivingTimeOfDay?: () => number;
  /** A time of day an engine mod shows instead of the game clock (the world editor's preview); the game clock is not changed. */
  private timeOfDayPreview?: number;
  /** Seconds since midnight that the picture follows: a mod's preview, the driving game's clock, a Java scene's, or the map's sun. */
  timeOfDay(): number {
    return this.timeOfDayPreview ?? this.drivingTimeOfDay?.() ?? this.scriptTimeOfDay?.() ?? ((this.lighting?.direction.y ?? 1) < 0.1 ? 0 : 12 * 3600);
  }
  setJavaSceneCamera(reader?: () => JavaSceneCamera | null, timeOfDay?: () => number, timeScale?:()=>number, soundVolume?:()=>number) {
    if (this.scriptCameraId !== undefined && !this.stopDriving) this.controls.enabled = true;
    this.scriptCamera = reader; this.scriptCameraId = undefined; this.scriptCameraPose=undefined;
    this.scriptTimeOfDay = timeOfDay;this.scriptTimeScale=timeScale;this.ambientEffectsVolume=soundVolume;
  }
  private generation = 0;
  private mapProps?:MapProps;
  private previousPropFrame?:number;
  private mapStream?: MapObjectStream;
  private mapTextures = new TextureSourceCache();
  private vehicleTextures = new AssetTextureSources();
  private readonly livePaint=new WeakMap<EnginePart,{color:number|undefined;strokes:readonly PaintStroke[]|undefined}>();
  javaPaintTargets(hit:{id:number;local:number[];normal?:number[]},size:number){return paintTargets(this.proxies,hit,size);}
  /** Publish a native paint edit straight onto its existing GPU proxy. */
  async updateJavaPaint(id:number,color:number|undefined,strokes:readonly PaintStroke[]|undefined,assets:Assets){
    for(const [part]of this.proxies)if(part.nativeId===id&&!part.world.disposed){
      this.livePaint.set(part,{color,strokes});part.paintColor=color;part.paintStrokes=strokes;
      await this.updatePartPaint(part,assets);
    }
  }
  private mapStreamRange = 500;
  private mapFarCullPixels = 4;
  /** Map objects beyond 40 m that would span fewer pixels than this are not drawn (0 = off). */
  setMapFarCullPixels(value:number){if(!Number.isFinite(value)||value<0)return;this.mapFarCullPixels=value;this.mapStream?.setFarCullPixels(value);}
  get streamRange() { return this.mapStreamRange; }
  setMapStreamRange(value: number) {
    if (!Number.isFinite(value) || value <= 0) throw new Error('Invalid map stream range');
    this.mapStreamRange = value;
    this.mapStream?.setRange(value);
    this.updateFarPlane();this.nextStreamUpdate=-Infinity;
  }
  private mapStreamFocus?: THREE.Vector3;
  private mapDebug?: MapDebugView;
  private mapRoadDebug?: MapRoadDebug;
  private mapRoadSource?: { assets: Assets; pack: string; groundId?: number; terrain?: MapTerrain; collision?: MapCollision };
  private mapRoadRevision = 0;
  private mapRoadPending?: Promise<void>;
  private mapRoadLayers = new Set<RoadDebugLayer>();
  roadDebugStatus = 'Road graph off';
  pedestrianDebugStatus='Pedestrian graph off';
  pedestrianCrowdStatus='Walking pedestrians off';
  walkingPedestriansEnabled=true;
  private pedestrianCrowd?:PedestrianCrowd;
  private pedestrianCrowdRevision=0;
  private pedestrianCount=25;private pedestrianRadius=100;
  private pedestrianSpawnFrustum=new THREE.Frustum();private pedestrianSpawnProjection=new THREE.Matrix4();private pedestrianSpawnSphere=new THREE.Sphere(new THREE.Vector3(),1.5);
  private pedestrianOffscreen=(point:THREE.Vector3,bounds?:THREE.Box3)=>{
    if(bounds)return !this.pedestrianSpawnFrustum.intersectsBox(bounds);
    this.pedestrianSpawnSphere.center.copy(point).y+=.9;return !this.pedestrianSpawnFrustum.intersectsSphere(this.pedestrianSpawnSphere);
  };
  private updatePedestrianSpawnView(){this.camera.updateMatrixWorld();this.pedestrianSpawnFrustum.setFromProjectionMatrix(this.pedestrianSpawnProjection.multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse));}
  setPedestrianCount(count:number){if(!Number.isInteger(count)||count<0||count>50)throw Error('Pedestrian count must be 0–50');this.pedestrianCount=count;this.pedestrianCrowd?.configure(count,this.pedestrianRadius);}
  setPedestrianRadius(radius:number){if(!Number.isFinite(radius)||radius<50||radius>300)throw Error('Pedestrian radius must be 50–300 m');this.pedestrianRadius=radius;this.pedestrianCrowd?.configure(this.pedestrianCount,radius);}
  pedestrianInfo(){const crowd=this.pedestrianCrowd;return crowd?`Pedestrians ${crowd.count}/${this.pedestrianCount} · ragdolls ${crowd.ragdollCount} · cached models ${crowd.cachedCount} · spawn ${this.pedestrianRadius} m · unload ${this.pedestrianRadius+50} m · movement ${crowd.movementMode}${crowd.lastError?' · '+crowd.lastError:''}`:this.pedestrianCrowdStatus;}

  private mapPedestrianDebug?:MapPedestrianDebug;
  private mapPedestrianLayers=new Set<PedestrianDebugLayer>();
  private mapPedestrianPending?:Promise<void>;
  private trafficTestEnabled = false;
  get trafficTestActive(){return this.trafficTestEnabled;}
  private trafficTestRevision = 0;
  private trafficCars:TrafficTestCar[]=[];
  private get trafficTest(){return this.trafficCars.find(car=>car.active);}
  private get trafficFollower(){return this.trafficCars.filter(car=>car.active)[1];}
  private trafficCount=25;
  private trafficPhysicsRadius=30;
  private trafficSpawnRadius=275;
  get trafficSpawnRange(){return this.trafficSpawnRadius;}
  setTrafficSpawnRadius(radius:number){if(!Number.isFinite(radius)||radius<25||radius>500)throw Error('Traffic activation radius must be 25–500 m');this.trafficSpawnRadius=radius;}
  private trafficOccupant(body:import('../engine/rigid-body-3d').RigidBody3D):TrafficOccupant {const point=body.position.clone() as TrafficOccupant,size=body.bounds.getSize(new THREE.Vector3());point.trafficRadius=Math.hypot(size.x,size.z)*.5;point.trafficVelocity=body.velocity.clone();return point;}
  private rivalInRange(model:TrafficModel){const pose=this.javaTrafficBridge?.location(model);return !!pose&&Math.hypot(pose.position.x-this.trafficFocus().x,pose.position.z-this.trafficFocus().z)<=this.mapStreamRange;}
  private registeredTrafficSpawn(model:TrafficModel){
    const pose=this.javaTrafficBridge?.location(model);
    return pose&&this.trafficSpawns?.nearest(new THREE.Vector3(pose.position.x,pose.position.y,pose.position.z));
  }
  private trafficSpawns?:TrafficSpawnIndex;
  get trafficAmount(){return this.trafficCount;}
  async prepareJavaScene(){
    const generation=this.generation,focus=this.trafficFocus().clone();
    await this.mapStream?.prepareNear(focus);
    // Behind the loading screen: vehicles, ground and props outside the stream warm for both parts of the day.
    if(generation===this.generation)await Promise.all([this.compileDaypart(this.scene,!this.lastNight),this.compileDaypart(this.scene,this.lastNight)]);
    if(generation===this.generation&&this.trafficTestEnabled)await this.restartTrafficTest(true);
  }
  get trafficPhysicalRange(){return this.trafficPhysicsRadius;}
  setTrafficPhysicsRadius(radius:number){if(!Number.isFinite(radius)||radius<5||radius>200)throw Error("Traffic physics radius must be 5–200 m");this.trafficPhysicsRadius=radius;}
  async setTrafficCount(count:number){
    if(!Number.isInteger(count)||count<0||count>MAX_TRAFFIC_CARS)throw Error(`Traffic count must be an integer from 0 to ${MAX_TRAFFIC_CARS}`);
    this.trafficCount=count;this.trafficTestEnabled=true;
    this.trafficCars.forEach((car,i)=>{if(i>=count){car.active=false;this.showTrafficCar(car,false);car.voice?.setActive(false);}});
    if(this.mapRoadSource&&(!this.trafficControl||this.trafficCars.length<count))await this.restartTrafficTest(true);
  }
  private trafficFocus(){return this.trafficPeer?.body.position??this.mapStreamFocus??this.camera.position;}
  private trafficPrevious?:number;
  private trafficClock=new FixedClock(60,15);
  private mapTrafficFixtures:TrafficFixture[]=[];
  private trafficControl?:TrafficControl;
  private trafficAgents?:AgentWorkerClient;
  private trafficAgentIds=new WeakMap<Bot,number>();private nextTrafficAgentId=0;private trafficAgentTime=0;
  private trafficSignals?:Awaited<ReturnType<typeof createTrafficSignals>>;
  private trafficSignalError?:string;
  private trafficTemplates=new Map<Assets,Map<string,Promise<TrafficTemplate>>>();
  private javaTrafficTypes?:readonly TrafficModel[];
  private javaTrafficEligible?:readonly TrafficModel[];
  private javaTrafficBridge?:JavaTrafficBridge;
  private trafficModelErrors=new Map<string,string>();
  setJavaTrafficTypes(types:readonly TrafficModel[]|undefined){
    const changed=this.javaTrafficTypes!==types;this.javaTrafficTypes=types;
    const eligible=types?.filter(model=>!model.registrationId||this.rivalInRange(model));
    const previous=this.javaTrafficEligible;this.javaTrafficEligible=eligible;
    if(!changed&&(eligible===previous||eligible&&previous&&eligible.length===previous.length&&eligible.every((model,i)=>model===previous[i])))return;
    if(this.trafficTestEnabled&&this.mapRoadSource)void this.restartTrafficTest(true);
  }
  private trafficAudio?:TrafficAudio;
  private ambienceVisibility=()=>{
    this.ambientAudio?.pause(document.hidden||(this.scriptTimeScale?.()??1)<=0);
    // rAF may stop completely while minimized: reset on the event itself,
    // rather than waiting for a frame that observes document.hidden.
    this.previousFrame=this.trafficPrevious=this.previousPropFrame=undefined;
    this.vehiclePhysics.pause();
    this.trafficClock.restore(this.trafficClock.tick);
    for(const racer of this.javaRaces.values())racer.pause();
  };
  private trafficAudioStart=()=>{this.trafficAudio?.activate();this.ambientAudio?.activate();};
  private trafficPeer?:Vehicle3D;
  private playerTrafficDriver?:PlayerTrafficDriver;
  private playerTrafficRevision=0;
  get playerTrafficEnabled(){return !!this.playerTrafficDriver;}
  playerTrafficInfo(){const bot=this.playerTrafficDriver?.bot;return bot?`Player bot · ${bot.mode} · target ${(bot.cruiseSpeed*3.6).toFixed(0)} km/h · ${bot.route.phase} · ${bot.trafficStatus||'free'}`:'';}
  async setPlayerTrafficEnabled(enabled:boolean){
    const revision=++this.playerTrafficRevision,vehicle=this.trafficPeer;
    if(!enabled){if(vehicle)vehicle.controlInput=undefined;this.playerTrafficDriver?.dispose();this.playerTrafficDriver=undefined;return;}
    const source=this.mapRoadSource;
    if(!vehicle||!source)throw Error('Start driving on a map with a road graph first.');
    const roads=await loadMapRoads(source.assets,source.pack,source.groundId);
    if(revision!==this.playerTrafficRevision||vehicle!==this.trafficPeer)return;
    if(!roads)throw Error('No traffic road graph on this map.');
    const control=this.trafficControl??=new TrafficControl(roads.network,this.mapTrafficFixtures);
    this.playerTrafficDriver?.dispose();this.playerTrafficDriver=new PlayerTrafficDriver(vehicle,roads.network,control);
    vehicle.controlInput=dt=>{
      const driver=this.playerTrafficDriver!;
      this.trafficControl??=driver.control;
      if(this.trafficControl&&driver.control!==this.trafficControl){driver.dispose();this.playerTrafficDriver=new PlayerTrafficDriver(vehicle,this.trafficControl.network,this.trafficControl);}
      const current=this.playerTrafficDriver!;
      if(!this.trafficTestEnabled)current.control.advance(dt);
      return this.profiler.measure('Player traffic driver CPU',()=>current.sample(dt,this.trafficCars.filter(car=>car.active).map(car=>car.vehicle.body)));
    };
  }
  trafficTestStatus = 'Traffic test off';
  private mapFog: MapFogSettings = { ...DEFAULT_MAP_FOG };
  private environmentTexture?: THREE.Texture;
  private environmentPath?:string;
  private environmentRevision = 0;
  private ambientLight = new THREE.HemisphereLight(0xe5efff, 0x47524b, 2.5);
  private sunLight = new THREE.DirectionalLight(0xffddb8, 3);
  private lighting = new SceneLighting();
  private drivingHelping:DrivingHelping={...DEFAULT_DRIVING_HELPING};
  setDrivingHelping(settings:DrivingHelping){
    for(const key of ['brake','steer','clutch','acceleration','abs'] as const){
      if(!Number.isFinite(settings[key])||settings[key]<0||settings[key]>1)throw Error('Driving helping must be between 0 and 1');
      this.drivingHelping[key]=settings[key];
    }
  }
  private bakedLightmaps = { value: 0 };
  private staticMapShadows = new StaticMapShadows();
  /** A 4096² static shadow map by day; costs 64 MiB instead of 16. */
  setDetailedStaticShadows(detailed:boolean){this.staticMapShadows.setDetailed(detailed);}
  private staticMapRoot?: THREE.Group;
  setBakedLightmapsEnabled(enabled: boolean) {
    this.bakedLightmaps.value = this.staticMapShadows.enabled.value = enabled ? 1 : 0;
    this.mapStream?.setShadowRange(enabled ? 150 : 0);
  }
  setShadowMapsEnabled(enabled: boolean) {
    this.lighting.shadows = enabled;
    this.renderer.shadowMap.enabled = enabled;
    this.sunLight.castShadow = enabled;
    this.mapStream?.setShadowRange(this.bakedLightmaps.value ? 150 : 0);
    this.scene.traverse(object => {
      if (object instanceof THREE.Mesh) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach(material => { material.needsUpdate = true; });
      }
    });
  }
  setDynamicLightingEnabled(enabled: boolean) { this.lighting.dynamic.value = enabled ? 1 : 0; }
  setVertexColorsEnabled(enabled: boolean) { this.lighting.vertexColors.value = enabled ? 1 : 0; }
  private sunFlare?: Lensflare;
  private sunFlareTexture?: THREE.Texture;
  private sunFlareRevision = 0;
  private observer: ResizeObserver;
  private viewportSize={width:1,height:1};
  getViewportSize(): { width: number; height: number } {
    return {...this.viewportSize};
  }
  constructor(private container: HTMLElement) {
    for(const root of [this.scene,this.model,this.javaRenderRoot])cacheUnchangedTransform(root,()=>this.stableTransforms);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.profiler = new FrameProfiler(this.renderer);
    this.graphicsDiagnostics=new GraphicsDiagnostics(this.renderer,this.profiler);
    this.rayOcclusion=new MapRaycastOcclusion(this.renderer);
    this.gpuOcclusion=new MapGpuOcclusion(this.renderer);
    this.postFx=new PostProcessing(this.renderer);
    // Off by default: on Chrome/ANGLE (D3D11) getBufferSubData is a synchronous round trip to the GPU process
    // even after both fences signal. It measured 20–45 ms whenever that process was busy presenting, once per
    // interval, while the city route drew no faster with the verdicts applied.
    this.gpuOcclusion.setEnabled(false);
    this.mapBackfaces.setEnabled(true);
    this.setBakedLightmapsEnabled(true);
    this.setShadowMapsEnabled(true);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(0x11171c);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.lighting.configureSun(this.sunLight);
    this.lighting.configureMaterial(this.ground.material);
    this.ground.receiveShadow = true;
    container.append(this.renderer.domElement);
    container.addEventListener('pointerdown',this.trafficAudioStart,true);document.addEventListener('keydown',this.trafficAudioStart,true);document.addEventListener('visibilitychange',this.ambienceVisibility);
    this.camera.position.set(4, 3, 6);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.inspection=new InspectionCamera(container,this.camera);this.scene.add(this.inspection.helpers);
    worldMods.attach(this.worldModsHost());
    this.scene.add(this.ambientLight);
    this.sunLight.position.set(3, 5, 4); this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.scene.add(this.grid);
    this.driveGrid.visible = false; this.scene.add(this.driveGrid);
    this.ground.rotation.x = -Math.PI / 2; this.ground.position.y = -0.002; this.ground.visible = false; this.scene.add(this.ground);
    this.scene.add(this.model);
    this.scene.add(this.javaRenderRoot);
    this.observer = new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = container;
      this.viewportSize={width:Math.max(1,w),height:Math.max(1,h)};
      if(this.mapStream)this.mapStream.screenHeight=this.viewportSize.height;
      this.renderer.setSize(w, h); this.camera.aspect = w / Math.max(h, 1); this.camera.updateProjectionMatrix();
    }); this.observer.observe(container);
    this.renderer.setAnimationLoop(now => {
      // Skipped refreshes do nothing at all: the display keeps the last frame and simulations see one longer step.
      if(!this.framePacer.shouldRender(now))return;
      const callbackStart=performance.now();
      this.profiler.captureCpuFrame=!!this.renderRecorder?.status.recording;
      this.mapStream?.workProfile.setEnabled(this.profiler.captureCpuFrame);
      this.gpuOcclusion.workProfile.setEnabled(this.profiler.captureCpuFrame);
      this.profiler.beginFrame(now);
      try {
      this.profiler.measure('GPU occlusion CPU',()=>this.gpuOcclusion.beginFrame());
      this.suspensionPlayground?.update(now);
      this.characterPreview?.update(now);
      this.profiler.measure('Java characters CPU',()=>{for(const actor of this.javaCharacters.values()){
        actor.character.update(now,false);
        if(actor.ready&&actor.node.animation)actor.node.animation.position=actor.character.playbackTime;
      }});
      if(this.characterPreview&&(this.characterPreview.isRagdoll||this.characterFollowingRagdoll)){
        const center=new THREE.Box3().setFromObject(this.characterPreview.root).getCenter(new THREE.Vector3());
        const delta=center.sub(this.controls.target);
        // Keep the same orbit/zoom while following the falling body and its reset.
        delta.multiplyScalar(this.characterPreview.isRagdoll?.15:1);
        this.camera.position.add(delta);this.controls.target.add(delta);this.controls.update();
        this.characterFollowingRagdoll=this.characterPreview.isRagdoll;
      }
      if (document.hidden) this.previousFrame = undefined;
      if (this.previousFrame !== undefined && now > this.previousFrame) {
        this.profiler.recordFrame(now - this.previousFrame);
        this.frameDuration += ((now - this.previousFrame) - this.frameDuration) * 0.1;
      }
      const flapSeconds = this.previousFrame === undefined ? 0 : (now - this.previousFrame) / 1000;
      this.previousFrame = document.hidden ? undefined : now;
      let flapChanged = false;
      if (this.javaFlapReader) for (const [part] of this.proxies) {
        if (part.nativeId !== undefined)
          flapChanged = advancePartFlap(part, this.javaFlapReader(part.nativeId), flapSeconds) || flapChanged;
      }
      this.graphicsDiagnostics.beginFrame();
      this.vehiclePhysics.beginFrame();
      this.profiler.measure('Simulation + vehicle visuals', () => this.frame?.(now));
      if (flapChanged) this.syncWorld();
      this.profiler.measure('Race opponents CPU',()=>{for(const racer of this.javaRaces.values())racer.update(now);});
      this.profiler.measure('Physics frame finalize CPU',()=>this.vehiclePhysics.flush());
      this.profiler.measure('Race vehicle visuals CPU',()=>{for(const racer of this.javaRaces.values())racer.publish();});
      this.profiler.record('Shared vehicle physics CPU',this.vehiclePhysics.workMs);

      this.profiler.measure('Map props CPU',()=>this.mapProps?.update(this.previousPropFrame===undefined?0:(now-this.previousPropFrame)/1000));this.previousPropFrame=now;
      // Cars placed by engine mods: whole cars that sleep until the player (or another of them) hits them.
      if(this.parkedCars.count)this.profiler.measure('Placed cars CPU',()=>{if(!this.vehiclePhysics.runsTickContacts)this.parkedCars.contacts(this.trafficPeer);this.parkedCars.update(this.parkedPrevious===undefined||(this.scriptTimeScale?.()??1)<=0?0:(now-this.parkedPrevious)/1000);});
      this.parkedPrevious=now;
      worldMods.update(now);
      this.profiler.measure('Driver IK CPU',()=>{this.driverIk?.update();
      for(const binding of this.javaDrivers.values())if(binding.driver){
        binding.driver.root.visible=this.driverCameraChassis!==binding.chassis&&(this.javaRenderNodes.get(binding.node.id)?.visible??false);
        binding.driver.update();
      }});
      this.profiler.measure('Traffic CPU',()=>this.updateTrafficTest(now));
      const timeOfDay = this.timeOfDay();
      const night = isNightTime(timeOfDay);
      this.lastNight=night;this.mapStream?.setNight(night);
      this.profiler.measure('Pedestrians CPU',()=>{
      if(this.pedestrianCrowd||this.pedestrianCrowdStatus==='Loading walking pedestrians…')this.updatePedestrianSpawnView();
      if(this.pedestrianCrowd){const cars=this.trafficCars.filter(c=>c.active).map(c=>c.vehicle.body);if(this.trafficPeer)cars.push(this.trafficPeer.body);this.pedestrianCrowd.update(now,cars,this.trafficPeer?.body.position??this.controls.target,this.pedestrianOffscreen,this.scriptTimeScale?.()??1,!night);}
      });
      // Shops and garages share the same day/night quality policy as driving.
      if (this.lighting.setNightShadows(this.renderer, this.sunLight, night)) {
        this.staticMapShadows.setNightQuality(night);
        this.scene.traverse(object => {
          if (object instanceof THREE.Mesh) for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.needsUpdate = true;
        });
      }

      const scriptCamera = this.scriptCamera?.();
      if (scriptCamera) {
        const chaseSnap=this.scriptCameraId!==scriptCamera.id||!this.scriptPathChaseActive;
        const factor = this.scriptCameraId !== scriptCamera.id || !scriptCamera.smoothing ? 1
          : 1 - Math.exp(-Math.min(this.frameDuration, 100) / 1000 / scriptCamera.smoothing);
        this.scriptCameraId = scriptCamera.id;
        this.controls.enabled = false;
        // The player's chase frame runs before this override. Smooth from the
        // last SCRIPT pose, never from that unrelated player-camera position.
        if(this.scriptCameraPose?.id!==scriptCamera.id)this.scriptCameraPose={id:scriptCamera.id,position:scriptCamera.position.clone(),target:scriptCamera.target.clone()};
        if(scriptCamera.pathChase){
          const offset=scriptCamera.position.clone().sub(scriptCamera.target);offset.y=0;
          if(offset.lengthSq()<1e-8)offset.set(0,0,1);
          offset.normalize().multiplyScalar(12);offset.y=2.4;
          this.scriptPathChase.update(this.scriptCameraPose.position,this.scriptCameraPose.target,scriptCamera.target,offset,document.hidden?0:this.frameDuration/1000,chaseSnap);
        }else{
          this.scriptCameraPose.position.lerp(scriptCamera.position,factor);
          this.scriptCameraPose.target.lerp(scriptCamera.target,factor);
        }
        this.scriptPathChaseActive=!!scriptCamera.pathChase;
        this.camera.position.copy(this.scriptCameraPose.position);
        this.controls.target.copy(this.scriptCameraPose.target);
        this.camera.lookAt(this.controls.target);
        this.camera.fov = scriptCamera.fov; this.camera.near = scriptCamera.near; this.normalCameraFar = scriptCamera.far;
        this.updateFarPlane();
        this.camera.updateProjectionMatrix();
      } else {
        this.scriptPathChaseActive=false;
        this.scriptCameraPose=undefined;
        if (this.scriptCameraId !== undefined) { this.scriptCameraId = undefined; if (!this.stopDriving) this.controls.enabled = true; }
        if (this.controls.enabled) this.controls.update();
      }
      this.updateFarPlane();
      this.mapDistanceCutoff.focus.value.copy(this.camera.position);
      this.mapDistanceCutoff.radius.value=this.mapStreamRange;
      this.profiler.measure('Streaming CPU', () => this.updateMapStream(now));
      this.profiler.measure('Occlusion CPU',()=>this.rayOcclusion.prepare(this.camera,this.staticMapRoot));
      const size=this.getViewportSize();
      this.inspection.update(size.width,size.height,this.camera.position,this.mapStreamRange);
      const renderCamera=this.inspection.enabled?this.inspection.camera:this.camera;
      this.trafficAudio?.listener(renderCamera);
      if(this.mapAmbience){this.ambientAudio?.listener(renderCamera);this.mapAmbience.update(now,renderCamera.position,timeOfDay,document.hidden?0:this.scriptTimeScale?.()??1);}
      this.mapRoadDebug?.updateTraffic(this.trafficControl);
      this.mapRoadDebug?.update(renderCamera,size.width,size.height,now);
      for (const { group, offset } of this.javaSkyDomeNodes.values())
        group.position.copy(this.camera.position).add(offset);
      this.lighting.updateSun(this.sunLight, this.camera.position);
      if (this.sunFlare) this.sunFlare.position.copy(this.camera.position)
        .addScaledVector(this.lighting.direction, 500);
      this.profiler.beginGpu();
      // Bake BEFORE camera culling: the cache outlives this view, so casters behind the camera (the stream's
      // shadow reserve) belong in it. With them in, turning the camera never needs a re-bake.
      this.profiler.measure('Static shadow bake CPU', () => this.graphicsDiagnostics.pass('Static bake',()=>this.staticMapShadows.update(this.renderer,this.staticMapRoot,
        this.camera.position,this.lighting.direction,this.mapStream?.shadowRevision??0,now)));
      // The observer shows primary-camera culling; only the explicit resident
      // inspection switch bypasses it. Keep the filter active for all camera passes.
      if(!(this.inspection.enabled&&this.inspectResident))
        this.profiler.measure('Scene visibility CPU',()=>{
          const range=this.mapStream?this.mapStreamRange:Infinity;
          const compactMap=!this.rayOcclusion.enabled&&!this.gpuOcclusion.enabled;
          this.sceneVisibility.apply(this.camera,range,this.visibilityObjects(compactMap));
          if(compactMap&&this.staticMapRoot)this.sceneVisibility.applyMap(this.staticMapRoot,this.camera,range);
        });
      // Pedestrians load lazily; tracking an already tracked mount is a map lookup.
      if(this.pedestrianCrowd)for(const mount of this.pedestrianCrowd.mounts)this.vehicleLod.track(mount,1,{skinned:true});
      this.profiler.measure('Vehicle LOD CPU',()=>this.vehicleLod.update(this.camera.position,this.lodReachDistance));
      this.inspection.helpers.visible=false;
      if(this.mapRoadDebug)this.mapRoadDebug.root.visible=false;
      try {
        this.profiler.measure('Reflections CPU', () => this.graphicsDiagnostics.pass('Reflections',()=>this.vehicleReflections.update(this.renderer, this.scene,
          this.camera.position, [...this.proxies.values()], now)));
      } finally {this.inspection.helpers.visible=this.inspection.enabled&&!this.worldEditRestore;if(this.mapRoadDebug)this.mapRoadDebug.root.visible=true;}
      for (const { group, offset } of this.javaSkyDomeNodes.values())
        group.position.copy(renderCamera.position).add(offset);
      if(this.sunFlare)this.sunFlare.position.copy(renderCamera.position).addScaledVector(this.lighting.direction,500);
      this.gpuOcclusion.observerView=this.inspection.enabled;
      if(this.gpuOcclusion.enabled)this.gpuOcclusion.setDynamicObjects(this.camera,this.trafficCars.filter(car=>car.active).map(car=>({
        object:car.group,bounds:car.vehicle.body.bounds.clone().applyMatrix4(car.vehicle.body.matrix()).expandByScalar(1),
        padding:Math.max(1,car.vehicle.body.velocity.length()*(this.gpuOcclusion.intervalFrames/60+.1)),
      })),this.inspection.enabled&&this.inspectResident);
      this.profiler.measure('GPU occlusion CPU',()=>this.graphicsDiagnostics.pass('GPU occlusion',()=>this.gpuOcclusion.prepare(this.camera,this.staticMapRoot,this.geometryCutoff||this.inspection.enabled&&this.inspectResident||this.rayOcclusion.enabled,this.mapStream?.revision??0,this.mapStream?.consumeOcclusionChanges())));
      {const buffer=this.renderer.getDrawingBufferSize(this.modBufferSize),seconds=now/1000;
        renderMods.frame({time:seconds,dt:this.modFrameTime?Math.min(.25,seconds-this.modFrameTime):0,camera:renderCamera,renderer:this.renderer,scene:this.scene},buffer.x,buffer.y);
        this.modFrameTime=seconds;}
      this.profiler.measure('Render CPU', () => this.graphicsDiagnostics.pass('Main color',()=>
        this.gpuOcclusion.renderMain(()=>this.rayOcclusion.renderMain(this.inspection.enabled&&this.inspectResident,()=>this.postFx.render(this.scene,renderCamera),this.earlyMapCulling?this.staticMapRoot:undefined))));
      this.profiler.measure('GPU occlusion debug CPU',()=>this.gpuOcclusion.renderDebug(renderCamera));
      this.profiler.endGpu();
      this.profiler.measure('GPU occlusion CPU',()=>this.gpuOcclusion.endFrame());
      }finally{
        this.sceneVisibility.restore();
        this.profiler.endGpu();this.profiler.endFrame();
        if(this.renderRecorder?.status.recording){const size=this.renderer.getDrawingBufferSize(new THREE.Vector2());
          this.renderRecorder.recordRenderFrame(now,{...this.renderer.info.render,width:size.x,height:size.y},document.hidden);
          const timings=this.profiler.frameTimings(),workFields:Record<string,number>={};
          // Completed async stream finalization belongs to the interval since the previous drain.
          for(const [prefix,work] of [['stream_',this.mapStream?.workProfile],['hiz_',this.gpuOcclusion.workProfile]] as const)
            if(work)for(const [key,value] of Object.entries(work.drain()))workFields[prefix+key]=value;
          this.renderRecorder.recordPerformanceFrame(now,timings,document.hidden,workFields);}
        this.afterFrame?.();
        this.framePacer.recordWork(performance.now()-callbackStart);
        const capture=this.frameCapture;if(capture){this.frameCapture=undefined;
          this.renderer.domElement.toBlob(blob=>blob?capture.resolve(blob):capture.reject(Error('Frame capture failed')),'image/png');}
      }
    });
  }
  clear() {
    this.lodPlayground?.dispose();this.lodPlayground=undefined;
    this.suspensionPlayground?.dispose();this.suspensionPlayground=undefined;
    this.setDriverCutaway(false);this.driverIk?.dispose();this.driverIk=undefined;
    for(const racer of this.javaRaces.values())racer.dispose();this.javaRaces.clear();
    for(const id of this.javaDrivers.keys())this.releaseJavaDriver(id);
    for(const actor of this.javaCharacters.values())actor.character.dispose();this.javaCharacters.clear();
    for(const texture of this.javaCharacterTextures.values())void texture.then(t=>t.dispose()).catch(()=>{});this.javaCharacterTextures.clear();
    this.characterPreview?.dispose();this.characterPreview=undefined;
    this.frameCapture?.reject(Error('Scene cleared'));this.frameCapture=undefined;
    this.rayOcclusion.reset();this.gpuOcclusion.reset();
    this.mapPackPath=undefined;
    this.collisionOnlyMapMeshes=0;this.nightMapVariants=this.nightMapInstances=0;
    // Loads from a previous scene retain their own pool until their clones dispose.
    this.mapTextures = new TextureSourceCache();
    this.vehicleTextures = new AssetTextureSources();
    this.staticMapShadows.reset();this.staticMapRoot=undefined;
    this.vehicleReflections.reset();
    this.sunFlareRevision++;
    this.sunFlare?.removeFromParent(); this.sunFlare = undefined;
    this.sunFlareTexture?.dispose(); this.sunFlareTexture = undefined;
    this.javaRenderRoot.clear(); this.javaRenderNodes.clear(); this.javaRenderModels.clear(); this.javaSkyDomeNodes.clear();
    this.javaRenderLights.clear(); this.javaLightDefinitions.clear();
    this.javaRenderTypes.clear(); this.javaRenderRequests.clear();
    this.javaRenderRevisions.clear();
    this.skyFogUniforms.clear();
    for (const promise of this.javaRenderTemplates.values())
      void promise.then(group => this.disposeGroup(group)).catch(() => undefined);
    this.javaRenderTemplates.clear();
    this.stopDriving?.(); this.carryVehicleRenders(); for(const part of this.suspensionSkins.keys())this.releaseSuspensionSkin(part); this.proxies.clear(); this.collisionMeshes.clear(); this.alphaModes.clear();
    this.mapAmbience?.dispose();this.mapAmbience=undefined;this.ambientAudio=undefined;
    worldMods.mapCleared();
    this.mapProps?.dispose();this.mapProps=undefined;this.previousPropFrame=undefined;
    this.mapStream?.dispose(); this.mapStream = undefined;
    this.mapDebug?.dispose(); this.mapDebug = undefined;
    this.resetRoadDebug();
    this.scene.fog = null; this.scene.background = null;
    this.internalView = false;this.driverCameraChassis=undefined;
    this.generation++;
    this.grid.visible = true; this.driveGrid.visible = false; this.ground.visible = false;
    this.camera.near = 0.01; this.normalCameraFar = 1000; this.updateFarPlane(); this.camera.updateProjectionMatrix();
    this.model.traverse(obj => {
      if (obj instanceof THREE.Sprite) { obj.material.map?.dispose(); obj.material.dispose(); return; }
      if (!(obj instanceof THREE.Mesh)) return;
      obj.geometry.dispose();
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      materials.forEach(material => { material.map?.dispose(); material.userData.detailTexture?.dispose(); material.userData.reflectionTexture?.dispose(); material.userData.bakedLightmapTexture?.dispose(); disposePaintLayer(material); material.dispose(); });
    });
    this.model.clear();
  }
  async upsertJavaRenderObject(node: RenderObject, assets: Assets, bindVehicleDriver = false): Promise<void> {
    const generation = this.generation;
    let group = this.javaRenderNodes.get(node.id);
    if (node.resourceType !== 3||isOsdRender(node)) {
      this.releaseJavaDriver(node.id);this.javaCharacters.get(node.id)?.character.dispose();this.javaCharacters.delete(node.id);
      group?.removeFromParent(); this.javaRenderNodes.delete(node.id);
      this.javaRenderModels.delete(node.id); this.javaRenderPaths?.delete(node.id);
      this.javaRenderLights.get(node.id)?.group.removeFromParent(); this.javaRenderLights.delete(node.id);
      this.javaSkyDomeNodes.delete(node.id);
      this.javaRenderTypes.delete(node.id); this.javaRenderRequests.delete(node.id);
      this.javaRenderRevisions.delete(node.id);
      return;
    }
    if (!group) {
      group = new THREE.Group();
      this.javaRenderNodes.set(node.id, group);
      const modelGroup = new THREE.Group();
      modelGroup.name = `${node.alias} model`;
      group.add(modelGroup);
      this.javaRenderModels.set(node.id, modelGroup);
    }
    const parent = node.parent instanceof RenderObject
      ? this.javaRenderNodes.get(node.parent.id) ?? this.javaRenderRoot : this.javaRenderRoot;
    if (group.parent !== parent) parent.add(group);
    group.name = node.alias;
    group.userData.resourceTypeId = node.typeId;
    group.position.set(node.position.x, node.position.y, node.position.z);
    group.rotation.set(node.orientation.p, node.orientation.y, node.orientation.r, 'YXZ');
    const modelGroup = this.javaRenderModels.get(node.id)!;
    const revision = (this.javaRenderRevisions.get(node.id) ?? 0) + 1;
    this.javaRenderRevisions.set(node.id, revision);
    const unit=this.javaCharacters.has(node.id)?1:.01;
    modelGroup.scale.set(unit * node.meshScale.x, unit * node.meshScale.y, unit * node.meshScale.z);
    // Navigator tiles and car markers belong to the OSD map, not the 3D world.
    const isNavigatorOverlay = node.alias === 'navigator_segment' || node.alias === 'marker' || node.alias === 'navigator_route';
    const unboundVehicleDriver = node.nativeVehicleDriver && !bindVehicleDriver && !this.javaDrivers.has(node.id);
    if (isNavigatorOverlay || node.renderType?.sceneLightManaged || previewScope(node) || unboundVehicleDriver) {
      group.visible = false;
      if (unboundVehicleDriver) {
        this.javaCharacters.get(node.id)?.character.dispose();this.javaCharacters.delete(node.id);
      }
      modelGroup.clear();
      this.javaRenderTypes.delete(node.id);
      this.javaRenderRequests.set(node.id, (this.javaRenderRequests.get(node.id) ?? 0) + 1);
      this.javaRenderLights.get(node.id)?.group.removeFromParent(); this.javaRenderLights.delete(node.id);
      return;
    }
    const lightIdentity = node.renderResource;
    if (lightIdentity && (!node.renderType?.resourceType || node.renderType.resourceType === 13)) {
      const key = `${lightIdentity.pack.toLowerCase()}:${lightIdentity.id}`;
      let definition = this.javaLightDefinitions.get(key);
      if (!definition) {
        definition = assets.resource(lightIdentity.pack, lightIdentity.id).then(({ entry }) => parseResourceLight(entry));
        this.javaLightDefinitions.set(key, definition);
        void definition.catch(() => { if (this.javaLightDefinitions.get(key) === definition) this.javaLightDefinitions.delete(key); });
      }
      const light = await definition;
      if (generation !== this.generation || this.javaRenderRevisions.get(node.id) !== revision
        || this.javaRenderNodes.get(node.id) !== group || !group.parent) return;
      if (light) {
        if (node.renderType) node.renderType.resourceType = 13;
        modelGroup.clear(); this.javaRenderTypes.delete(node.id);
        this.javaRenderRequests.set(node.id, (this.javaRenderRequests.get(node.id) ?? 0) + 1);
        this.javaSkyDomeNodes.delete(node.id); group.visible = true;
        if (this.javaRenderLights.get(node.id)?.key !== key) {
          this.javaRenderLights.get(node.id)?.group.removeFromParent();
          const lights = createResourceLight(light);
          group.add(lights); this.javaRenderLights.set(node.id, { key, group: lights });
        }
        return;
      }
    }
    this.javaRenderLights.get(node.id)?.group.removeFromParent(); this.javaRenderLights.delete(node.id);
    group.visible = true;
    // Scene.java names map sky shells "egbolt-*". The original renderer keeps these
    // shells around the camera; leaving one at map origin makes it look like a hill.
    const isSkyDome = /^egbolt[-_]/i.test(node.alias);
    if (isSkyDome) {
      const offset = new THREE.Vector3(node.position.x, node.position.y, node.position.z);
      this.javaSkyDomeNodes.set(node.id, { group, offset });
      group.position.copy(this.camera.position).add(offset);
      group.renderOrder = -1000;
    } else {
      this.javaSkyDomeNodes.delete(node.id);
      group.renderOrder = 0;
    }
    for (const child of node.children) if (child instanceof RenderObject) {
      const childGroup = this.javaRenderNodes.get(child.id);
      if (childGroup && childGroup.parent !== group) group.add(childGroup);
    }

    // A render instance is just a transform until its RPK resource is resolved and its SCX is loaded.
    const identity = node.renderResource;
    // Navigator tiles and Painter decal buttons both clone a model and replace
    // its texture without changing the shared resource template.
    const overrides = node.renderType?.resourceReplacements.size ? node.renderType : null;
    const overrideKey = overrides ? [...overrides.resourceReplacements]
      .map(([source, target]) => `${source.toString(16)}>${target.toString(16)}@${overrides.resourceReplacementPacks.get(source) ?? ''}`)
      .sort().join(',') : '';
    const key = identity ? `${identity.pack.toLowerCase()}:${identity.id}|${overrideKey}|color:${node.color}` : '';
    if (this.javaRenderTypes.get(node.id) === key) {this.hideStaticDuplicate?.(node.id);await this.syncJavaCharacter(node,assets);return;}
    this.javaRenderPaths?.delete(node.id); modelGroup.visible = true;
    this.releaseJavaDriver(node.id);this.javaCharacters.get(node.id)?.character.dispose();this.javaCharacters.delete(node.id);
    modelGroup.scale.set(.01*node.meshScale.x,.01*node.meshScale.y,.01*node.meshScale.z);
    this.javaRenderTypes.set(node.id, key);
    modelGroup.clear();
    const request = (this.javaRenderRequests.get(node.id) ?? 0) + 1;
    this.javaRenderRequests.set(node.id, request);
    if (!identity) return;

    const descriptor=await assets.resource(identity.pack,identity.id);
    if(generation!==this.generation||this.javaRenderRequests.get(node.id)!==request||!group.parent)return;
    if(entryProperties(descriptor.entry).some(p=>p.key==='skeleton')){
      const character=await loadSkinnedCharacter(assets,async(bytes,path)=>{
        const key=path.toLowerCase();let pending=this.javaCharacterTextures.get(key);
        if(!pending){pending=this.texture(bytes,path);this.javaCharacterTextures.set(key,pending);}
        return (await pending).clone();
      },identity.pack,identity.id);
      if(generation!==this.generation||this.javaRenderRequests.get(node.id)!==request||!group.parent){character.dispose();return;}
      modelGroup.scale.set(node.meshScale.x,node.meshScale.y,node.meshScale.z);modelGroup.add(character.root);character.refresh();
      for(const mesh of character.meshes){if(mesh.boundingSphere)mesh.boundingSphere.radius+=1;}
      this.javaCharacters.set(node.id,{character,node,key:'',serial:0,ready:false});await this.syncJavaCharacter(node,assets);return;
    }

    const templateKey = `${key}|${isSkyDome ? 'sky' : 'model'}`;
    let templatePromise = this.javaRenderTemplates.get(templateKey);
    if (!templatePromise) {
      templatePromise = (async () => {
        const model = await assets.modelForResource(identity.pack, identity.id, new Set(), overrides ? {
          replacements: overrides.resourceReplacements,
          replacementPacks: overrides.resourceReplacementPacks,
          sourcePacks: overrides.resourceReplacementSourcePacks,
        } : undefined);
        const parsed = await parseScxAsync(await assets.read(model.path));
        const template = new THREE.Group(); template.userData.modelPath = model.path;
        const warnings = await this.append(parsed, assets, model.textures, template, generation);
        if (isSkyDome) template.traverse(object => {
          if (!(object instanceof THREE.Mesh)) return;
          object.renderOrder = -1000;
          object.castShadow = false; object.receiveShadow = false;
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          const sky=materials.map(material=>this.configureSkyMaterial(material));
          object.material=Array.isArray(object.material)?sky:sky[0];
        });
        if (generation !== this.generation) this.disposeGroup(template);
        if (warnings.length) console.warn(`Java RenderRef ${node.alias}: ${warnings.join('; ')}`);
        return template;
      })();
      this.javaRenderTemplates.set(templateKey, templatePromise);
      void templatePromise.catch(() => {
        if (this.javaRenderTemplates.get(templateKey) === templatePromise) this.javaRenderTemplates.delete(templateKey);
      });
    }
    const template = await templatePromise;
    if (generation !== this.generation || this.javaRenderRequests.get(node.id) !== request
      || this.javaRenderNodes.get(node.id) !== group || !group.parent) return;
    const instance = template.clone(true);
    applyRenderColor(instance, node.color);
    modelGroup.add(instance);
    if (!overrides && node.color === null && !isSkyDome && template.userData.modelPath) {
      this.javaRenderPaths?.set(node.id, template.userData.modelPath); this.hideStaticDuplicate?.(node.id);
    }
  }
  /** A script copy of a model the static map already draws at the same pose is not drawn (see StaticMapDuplicates). */
  private hideStaticDuplicate(id: number) {
    const path = this.javaRenderPaths.get(id), modelGroup = this.javaRenderModels.get(id);
    if (!path || !modelGroup) return;
    const root = this.staticMapRoot;
    let duplicate = false;
    if (root?.parent && this.staticDuplicates.size) {
      modelGroup.updateWorldMatrix(true, false); root.updateWorldMatrix(true, false);
      duplicate = this.staticDuplicates.covers(path, modelGroup.matrixWorld, root.matrixWorld);
    }
    modelGroup.visible = !duplicate;
  }
  private refreshStaticDuplicates() { for (const id of this.javaRenderPaths.keys()) this.hideStaticDuplicate(id); }
  private releaseJavaDriver(id:number){
    const binding=this.javaDrivers.get(id);this.javaDrivers.delete(id);binding?.driver?.dispose();
  }
  async bindJavaDriver(node:RenderObject,chassis:EnginePart,assets:Assets){
    // Load the existing Java render first; an in-flight model replacement must not
    // leave a binding referring to the character it just disposed.
    await this.upsertJavaRenderObject(node,assets,true);
    if(chassis.world.disposed||node.resourceType!==3)return;
    this.releaseJavaDriver(node.id);
    const binding:{node:RenderObject;chassis:EnginePart;driver?:DriverIk;pending?:Promise<void>}={node,chassis};
    this.javaDrivers.set(node.id,binding);
    await this.attachJavaDriver(node,assets);
  }
  private async attachJavaDriver(node:RenderObject,assets:Assets){
    const binding=this.javaDrivers.get(node.id),actor=this.javaCharacters.get(node.id);
    if(!binding||binding.driver||binding.pending||!actor)return;
    const generation=this.generation;
    binding.pending=(async()=>{
      const driver=await DriverIk.create(binding.chassis,assets,(bytes,path)=>this.texture(bytes,path),actor.character,()=>this.javaDrivers.get(node.id)===binding&&this.javaCharacters.get(node.id)===actor&&generation===this.generation&&!binding.chassis.world.disposed);
      if(this.javaDrivers.get(node.id)!==binding||this.javaCharacters.get(node.id)!==actor||generation!==this.generation||binding.chassis.world.disposed){driver.dispose();return;}
      actor.serial++;actor.ready=false;actor.key='';actor.character.animate(false);driver.debug.visible=false;driver.character.helper.visible=false;
      this.model.add(driver.root);binding.driver=driver;driver.update();
    })();
    try{await binding.pending;}catch(error){if(this.javaDrivers.get(node.id)!==binding)return;this.releaseJavaDriver(node.id);throw error;}
  }
  private async syncJavaCharacter(node:RenderObject,assets:Assets){
    const actor=this.javaCharacters.get(node.id);if(!actor)return;
    if(this.javaDrivers.has(node.id)){await this.attachJavaDriver(node,assets);return;}
    const state=node.animation,key=state?`${state.pack}:${state.id}`:'';
    if(!state){actor.serial++;actor.ready=false;actor.key='';actor.state=undefined;actor.character.animate(false);return;}
    if(actor.key!==key){
      const serial=++actor.serial;actor.key=key;actor.ready=false;
      try{
        const {clip}=await actor.character.loadOriginalClip(assets,state.id,false,state.pack);
        if(this.javaCharacters.get(node.id)!==actor||actor.serial!==serial)return;
        actor.character.playClip(clip,false,state.loop);actor.ready=true;actor.state=undefined;
      }catch(error){if(this.javaCharacters.get(node.id)===actor&&actor.serial===serial)actor.key='';throw error;}
    }
    const current=node.animation;
    if(!actor.ready||!current||`${current.pack}:${current.id}`!==actor.key)return;
    if(actor.state!==current||actor.revision!==current.revision){
      actor.character.setPlaybackSpeed(current.speed);actor.character.setPlaybackLoop(current.loop);actor.character.setPlaybackPlaying(current.playing);actor.character.seek(current.position);
      if(current.playing&&current.fade>0)actor.character.fadeIn(current.fade);
      actor.state=current;actor.revision=current.revision;
    }
  }
  setMapFog(settings: MapFogSettings) {
    if (!Number.isInteger(settings.color) || settings.color < 0 || settings.color > 0xffffff || !Number.isFinite(settings.near) || !Number.isFinite(settings.far) || settings.near < 0 || settings.far <= settings.near) throw new Error('Invalid map fog settings');
    this.mapFog = { ...settings };
    for (const fog of this.skyFogUniforms) fog.color.setHex(settings.color);
    if (this.mapFogEnabled) this.scene.fog = new THREE.Fog(settings.color, settings.near, settings.far);
    this.scene.background = new THREE.Color(settings.color);
  }
  setMapFogEnabled(enabled: boolean) {
    this.mapFogEnabled = enabled;
    this.scene.fog = enabled ? new THREE.Fog(this.mapFog.color, this.mapFog.near, this.mapFog.far) : null;
    for (const fog of this.skyFogUniforms) fog.enabled.value = enabled ? 1 : 0;
  }
  setSceneLight(settings: RenderLightSettings) {
    for (const color of [settings.diffuse, settings.ambient, settings.specular])
      if (!Number.isInteger(color) || color < 0 || color > 0xffffff) throw new Error('Invalid scene light color');
    this.sunLight.color.setHex(settings.diffuse);
    this.ambientLight.color.setHex(settings.ambient);
    this.ambientLight.groundColor.setHex(settings.ambient);
    // Three.js standard materials have no per-light specular color; retain it for future material work.
    this.sunLight.userData.specularColor = settings.specular;
  }
  async setSceneFlare(source: RenderFlareSource): Promise<void> {
    const revision = ++this.sunFlareRevision;
    let phase = 'PTX header';
    try {
    const bytes = source.bytes;
    if (!source.path.toLowerCase().endsWith('.ptx') || bytes.length < 40)
      throw new Error(`Unsupported flare texture: ${source.path}`);
    // SL2 PTX stores a color JPEG and a separate grayscale alpha JPEG after its 36-byte header.
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const colorSize = header.getUint32(20, true), alphaSize = header.getUint32(24, true);
    if (!colorSize || !alphaSize || 36 + colorSize + alphaSize > bytes.length)
      throw new Error(`Invalid flare PTX: ${source.path}`);
    phase = 'JPEG decode';
    const loadJpeg = (part: Uint8Array) => createImageBitmap(new Blob([Uint8Array.from(part)], { type: 'image/jpeg' }));
    const [color, alpha] = await Promise.all([
      loadJpeg(bytes.subarray(36, 36 + colorSize)),
      loadJpeg(bytes.subarray(36 + colorSize, 36 + colorSize + alphaSize)),
    ]);
    if (revision !== this.sunFlareRevision) { color.close(); alpha.close(); return; }
    phase = 'alpha compositing';
    // The upper-left 128x128 tile is the game's sun glow; the remaining tiles are smaller ghosts.
    const size = Math.min(128, color.width, color.height, alpha.width, alpha.height);
    const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) { color.close(); alpha.close(); throw new Error('Flare canvas unavailable'); }
    context.drawImage(color, 0, 0); const pixels = context.getImageData(0, 0, size, size);
    context.clearRect(0, 0, size, size); context.drawImage(alpha, 0, 0);
    const mask = context.getImageData(0, 0, size, size);
    for (let i = 0; i < pixels.data.length; i += 4) pixels.data[i + 3] = mask.data[i];
    context.putImageData(pixels, 0, 0); color.close(); alpha.close();
    phase = 'lens flare setup';
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
    if (source.sunDirection) this.lighting.direction.set(source.sunDirection.x, source.sunDirection.y, source.sunDirection.z).normalize();
    const tint = new THREE.Color((source.color >>> 8) & 0xffffff);
    const flare = new Lensflare();
    const renderFlare = flare.onBeforeRender;
    // Lensflare copies the framebuffer for occlusion; time it separately so
    // driver stalls here are distinguishable from ordinary scene submission.
    flare.onBeforeRender = (...args) => this.profiler.measure('Sun flare CPU', () => renderFlare.apply(flare, args));
    const glowSize = Math.max(48 + source.minSize * 16, Math.min(384, 96 + source.maxSize * 16));
    flare.addElement(new LensflareElement(texture, glowSize, 0, tint));
    const ghosts = Math.min(5, Math.max(0, Math.floor(source.flareCount / 3)), Math.max(0, source.rayCount));
    for (let i = 0; i < ghosts; i++)
      flare.addElement(new LensflareElement(texture, Math.max(24, glowSize * (0.15 + i * 0.07)),
        (i + 1) / (ghosts + 1), tint.clone().multiplyScalar(0.35)));
    this.sunFlare?.removeFromParent(); this.sunFlareTexture?.dispose();
    this.sunFlare = flare; this.sunFlareTexture = texture; this.scene.add(flare);
    } catch (reason) {
      const description = reason instanceof Error ? reason.message || reason.name : String(reason);
      throw new Error(`Scene flare ${phase} failed (${source.path}): ${description || 'unknown error'}`, { cause: reason });
    }
  }
  async setGlobalEnvmap(source: EnvironmentMapSource | null): Promise<void> {
    const revision = ++this.environmentRevision;
    if (!source) {
      this.reflectionUniforms.environment.value = null; this.reflectionUniforms.available.value = 0;
      this.scene.environment = null;this.environmentPath=undefined;
      this.environmentTexture?.dispose(); this.environmentTexture = undefined;
      return;
    }
    const texture = await this.texture(source.bytes, source.path);
    if (revision !== this.environmentRevision) { texture.dispose(); return; }
    texture.colorSpace = THREE.SRGBColorSpace;
    // Original skydome envmaps are 2D panoramas (DDS caps have no cubemap faces).
    // Equirectangular lookup is the closest supported Three.js projection here.
    texture.mapping = THREE.EquirectangularReflectionMapping;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;
    const previous = this.environmentTexture;
    this.environmentTexture = texture;this.environmentPath=source.path;
    this.reflectionUniforms.environment.value = texture; this.reflectionUniforms.available.value = 1;
    this.scene.environment = texture;
    previous?.dispose();
  }
  async restoreRouteEnvironment(metadata:Record<string,unknown>,assets:Assets){
    if(typeof metadata.environment_map==='string'){
      const path=metadata.environment_map;
      await this.setGlobalEnvmap(path?{path,bytes:await assets.read(path)}:null);
      return;
    }
    // Old route files omit Scene.java's environment state. Use a deterministic
    // stock daytime environment, not whichever garage/map happened to run first.
    const {entry}=await assets.resource('maps/skydome.rpk',0x26);
    const path=entryProperties(entry).find(property=>property.key==='sourcefile')?.value;
    if(!path)throw Error('Stock daytime environment texture is missing');
    await this.setGlobalEnvmap({path,bytes:await assets.read(path)});
  }
  showMapDebug(layer: MapDebugLayer, visible: boolean) { this.mapDebug?.show(layer, visible); }
  private stopTrafficTest() {
    this.trafficAgents?.dispose();this.trafficAgents=undefined;this.trafficAgentTime=0;
    this.trafficTestRevision++;
    for(const test of this.trafficCars)this.disposeTrafficCar(test);
    this.trafficCars=[];this.trafficSpawns=undefined;this.trafficPrevious=undefined;this.trafficClock=new FixedClock(60,15);
    this.trafficSignals?.dispose();this.trafficSignals=undefined;this.trafficControl=undefined;
    this.trafficSignalError=undefined;
    this.trafficModelErrors.clear();this.trafficTestStatus='Traffic test off';
  }
  /**
   * Hidden residents leave the scene graph: three.js recomputes world matrices of invisible objects too, and a
   * few hundred parked cars of ~50 nodes each otherwise cost more per frame than the whole visible city.
   */
  private showTrafficCar(test:TrafficTestCar,shown:boolean){
    test.group.visible=shown;
    if(!shown)test.group.removeFromParent();else if(!test.group.parent)this.scene.add(test.group);
  }
  /** Bend a lit headlight pool over the road ahead; skipped while it is hidden, far away or the car has barely moved. */
  private drapeTrafficPool(pool:NonNullable<TrafficTestCar['pool']>,group:THREE.Group,terrain:TrafficVehicle['terrain']){
    if(!pool.mesh.visible||!group.parent)return;
    const at=new THREE.Vector3().setFromMatrixPosition(group.matrix);
    if(at.distanceToSquared(this.camera.position)>160*160)return;
    const forward=new THREE.Vector3(0,0,-1).transformDirection(group.matrix);
    if(at.distanceToSquared(pool.at)<.3*.3&&forward.dot(pool.forward)>.9995)return;
    pool.at.copy(at);pool.forward.copy(forward);
    conformLightPool(pool.mesh,group.matrix,(x,z,reference)=>terrain.height(x,z,reference));
  }
  private disposeTrafficCar(test:TrafficTestCar){this.vehicleLod.untrack(test.group);test.java?.remove();test.java=undefined;test.voice?.dispose();test.lamps.dispose();test.pool?.mesh.geometry.dispose();test.damage.dispose();test.group.removeFromParent();}
  async setTrafficPairEnabled(enabled:boolean){await this.setTrafficCount(enabled?2:1);}
  private trafficTemplate(assets:Assets,key:TrafficModel=DEFAULT_TRAFFIC_MODELS[0]):Promise<TrafficTemplate>{
    let cache=this.trafficTemplates.get(assets);if(!cache){cache=new Map();this.trafficTemplates.set(assets,cache);}
    const identity=`${normalizePath(key.pack)}:${key.id}:${key.registrationId??0}`;
    let pending=cache.get(identity);if(pending)return pending;
    const generation=this.generation;
    pending=(async()=>{
      const selection=await this.javaTrafficBridge?.selection(key);
      const built=await new PartFactory(assets).stock({pack:key.pack,id:key.id},{javaSelection:selection});let group:THREE.Group|undefined;
      try{
        const paint=this.javaTrafficBridge?.paint?.(key)??selection?.rootTexture;
        if(paint)for(const part of built.world.parts.values())if(part.definition.config.texture!==undefined&&!part.paintTexture)part.paintTexture=paint;
        group=await this.createPreviewWorld(built.world,assets,false);
        const bounds=new THREE.Box3().setFromObject(group),wheels=built.root.definition.config.wheels.map((wheel,i)=>({...wheel,radius:built.world.wheelRefs[i]?.radius??wheel.radius}));
        for(let i=0;i<wheels.length;i++){
          const wheel=wheels[i],installedWheel=built.root.definition.config.slots.find(slot=>slot.type===101+i);
          if(!wheel.render||installedWheel&&built.root.children.get(installedWheel.id)?.definition.model){
            const frame=trafficWheelFrame(built.root,i),inverse=frame.clone().invert();wheel.position=new THREE.Vector3().setFromMatrixPosition(frame).toArray();
            const mount=new THREE.Group(),rotor=new THREE.Group();mount.name=`Traffic wheel ${i}`;mount.userData.trafficWheel=true;mount.userData.spinSign=new THREE.Vector3(1,0,0).transformDirection(frame).x<0?-1:1;mount.matrixAutoUpdate=false;mount.matrix.copy(frame);mount.add(rotor);group.add(mount);
            for(const part of built.world.parts.values()){
              if(trafficWheelIndex(part,built.root)!==i)continue;
              const mesh=group.getObjectByName(`Preview part ${part.id}`);
              if(mesh){mesh.removeFromParent();mesh.matrix.premultiply(inverse);rotor.add(mesh);}
            }
            continue;
          }
          const resource=await assets.modelForResource(built.root.definition.key.pack,wheel.render.resource),model=await parseScxAsync(await assets.read(resource.path));
          const mount=new THREE.Group();mount.name=`Traffic wheel ${i}`;mount.userData.trafficWheel=true;mount.matrixAutoUpdate=false;mount.matrix.copy(poseMatrix(wheel));group.add(mount);
          const rotor=new THREE.Group();mount.add(rotor);const mesh=new THREE.Group();mesh.matrixAutoUpdate=false;mesh.matrix.copy(modelMatrix(new THREE.Matrix4(),wheel.render.pose?poseMatrix(wheel.render.pose):undefined));rotor.add(mesh);
          const warnings=await this.append(model,assets,resource.textures,mesh,generation,false,()=>generation===this.generation,undefined,undefined,false,THREE.FrontSide);
          if(warnings.length)throw Error(warnings.join('\n'));
        }
        if(generation!==this.generation)throw Error('Traffic template load superseded');
        const panels:RivalPanelDefinition[]=[];
        if(key.registrationId){group.updateMatrixWorld(true);const inverse=group.matrixWorld.clone().invert();
          for(const part of built.world.parts.values()){
            const root=part===built.root,file=part.definition.cfgPath.split('/').at(-1)??'';
            if(!root&&!/hood|trunk|door|quarterpanel|bumper|sideskirt/i.test(file))continue;
            const meshGroup=group.getObjectByName(`Preview part ${part.id}`);if(!meshGroup)continue;
            const samples:number[]=[],point=new THREE.Vector3();meshGroup.traverse(object=>{if(!(object instanceof THREE.Mesh))return;const positions=object.geometry.getAttribute('position'),frame=inverse.clone().multiply(object.matrixWorld);for(let j=0;j<positions.count;j++){point.fromBufferAttribute(positions,j).applyMatrix4(frame);samples.push(point.x,point.y,point.z);}});
            if(samples.length<9)continue;
            const slot=part.definition.config.slots.find(s=>s.id===part.ownSlot),mount=new THREE.Vector3(...(slot?.position??[0,0,0])).applyMatrix4(part.matrix());
            panels.push({id:meshGroup.name,samples,mass:Math.max(.1,part.definition.config.bodies.reduce((s,b)=>s+b.mass,0)),mount:mount.toArray(),root,hood:/hood/i.test(file)});
          }
        }
        const lamps=await trafficLampDefinitions(built.world,assets);
        // Cars stay hidden until they wake; compile their programs meanwhile instead of on the first visible frame.
        void this.warmShaders([group]);
        const height=-new THREE.Box3().setFromObject(group).min.y;
        // Headlight light on the road: a projected beam pattern instead of a scene light per car.
        const pool=await createLightPool(lamps,-height,assets).catch(error=>{console.warn(`Traffic light pool ${identity}: ${String(error)}`);return undefined;});
        const result={group,bounds,height,pool,mass:Math.max(800,[...built.world.parts.values()].reduce((sum,part)=>sum+part.definition.config.bodies.reduce((s,b)=>s+b.mass,0),0)),wheels,lamps,panels};group=undefined;return result;
      }finally{built.world.dispose();if(group)this.disposeGroup(group);}
    })();
    cache.set(identity,pending);pending.catch(()=>{if(cache!.get(identity)===pending)cache!.delete(identity);});return pending;
  }
  async setTrafficTestEnabled(enabled:boolean) {
    this.trafficTestEnabled=enabled;
    if(!enabled){this.stopTrafficTest();return;}
    if(this.mapRoadSource&&!this.trafficTest)await this.restartTrafficTest();
  }
  async restartTrafficTest(preserve=false) {
    if(!preserve)this.stopTrafficTest();else this.trafficTestRevision++;
    const source=this.mapRoadSource;if(!source||!this.trafficTestEnabled)return;
    const revision=this.trafficTestRevision,generation=this.generation;
    const current=()=>revision===this.trafficTestRevision&&generation===this.generation&&this.trafficTestEnabled;
    this.trafficTestStatus='Loading traffic models…';
    const staged:TrafficTestCar[]=[];
    try{
      const roads=await loadMapRoads(source.assets,source.pack,source.groundId);
      if(!current())return;
      if(!roads){this.trafficTestStatus='No road graph for traffic test';return;}
      this.trafficSpawns??=new TrafficSpawnIndex(roads.network);
      const control=this.trafficControl??new TrafficControl(roads.network,this.mapTrafficFixtures);
      control.setHalts(this.javaTrafficBridge?.halts?.()??{revision:0,roads:[],crossings:[]});
      this.trafficAgents??=new AgentWorkerClient({kind:'traffic-init',network:roads.network,control:control.snapshot()});
      const models=this.javaTrafficTypes??DEFAULT_TRAFFIC_MODELS;
      for(const test of [...this.trafficCars])if(this.javaTrafficBridge&&(!this.javaTrafficBridge.available(test.model)||test.model.registrationId&&!test.active&&!this.rivalInRange(test.model))){this.disposeTrafficCar(test);this.trafficCars.splice(this.trafficCars.indexOf(test),1);}
      if(this.javaTrafficBridge){
        const nearby=models.filter(m=>m.registrationId&&this.javaTrafficBridge!.available(m)&&this.rivalInRange(m));
        const target=Math.min(Math.floor(this.trafficCount/2),nearby.length),present=this.trafficCars.filter(c=>c.model.registrationId).length;
        if(target>present){
          const replace=this.trafficCars.filter(c=>!c.model.registrationId&&!c.active).slice(0,target-present);
          for(const car of replace){this.disposeTrafficCar(car);this.trafficCars.splice(this.trafficCars.indexOf(car),1);}
        }
      }
      if(!source.terrain)throw Error('Traffic test requires map terrain');
      for(let index=this.trafficCars.length;index<this.trafficCount;index++){
        const eligible=models.filter(model=>(!this.javaTrafficBridge||this.javaTrafficBridge.available(model)&&(!model.registrationId||this.rivalInRange(model)))&&!this.trafficModelErrors.has(`${normalizePath(model.pack)}:${model.id}:${model.registrationId??0}`)&&(!model.registrationId||![...this.trafficCars,...staged].some(car=>car.model.registrationId===model.registrationId)));
        const individuals=eligible.filter(model=>model.registrationId),rivalCount=[...this.trafficCars,...staged].filter(car=>car.model.registrationId).length;
        const model=pickTrafficModel(rivalCount<Math.floor(this.trafficCount/2)&&individuals.length?individuals:eligible.filter(model=>!model.registrationId))??pickTrafficModel(individuals);
        if(!model)break;
        let template:TrafficTemplate;
        try{template=await this.trafficTemplate(source.assets,model);}catch(error){if(!current())return;this.trafficModelErrors.set(`${normalizePath(model.pack)}:${model.id}:${model.registrationId??0}`,String(error));index--;continue;}
        if(!current())return;
        const route=new RoadTrafficCar(roads.network,this.trafficFocus());
        const lamps=await createTrafficLamps(template.lamps,source.assets);
        if(!current()){lamps.dispose();return;}
        const poolMesh=template.pool&&ownLightPool(template.pool);if(poolMesh)lamps.group.add(poolMesh);
        // Track before lamps join the car: lamp glows are not surfaces to simplify.
        const group=template.group.clone(true);this.vehicleLod.track(group);group.matrixAutoUpdate=false;group.add(lamps.group);
        const vehicle=new TrafficVehicle(template.bounds.clone(),template.mass,template.wheels,source.terrain,source.collision);
        vehicle.place(route.position,route.direction,template.height);
        const lod=new TrafficVehicleLod(vehicle,route,template.height);lod.updateRange(this.trafficFocus(),this.trafficPhysicsRadius);
        const bot=new Bot(route,lod,Math.random,(15+Math.random()*20)/3.6,control),damage=template.panels.length?new RivalPanelView(group,template.panels):new TrafficDamageView(group,vehicle.crush);
        if(damage instanceof RivalPanelView)vehicle.panelImpact=(impulse,point,closing)=>damage.physics.hit(impulse,point,closing,vehicle.body.mass);
        const wheels=template.wheels.map((_,i)=>{const mount=group.getObjectByName(`Traffic wheel ${i}`) as THREE.Group;return {mount,rotor:mount.children[0] as THREE.Group};});
        group.name=`Traffic ${model.pack.split('/').at(-1)} ${index+1}`;group.visible=false;
        staged.push({model,active:false,lod,car:route,bot,vehicle,damage,lamps,group,wheels,...(poolMesh?{pool:{mesh:poolMesh,at:new THREE.Vector3(Infinity,0,0),forward:new THREE.Vector3()}}:{})});
      }
      this.trafficCars.push(...staged);
      this.trafficControl=control;
      const cars=staged.splice(0);for(const test of cars){
        const occupied=this.trafficCars.filter(car=>car.placed).map(car=>this.trafficOccupant(car.vehicle.body));
        const bounds=test.vehicle.body.bounds,bodyRadius=Math.hypot(bounds.max.x-bounds.min.x,bounds.max.z-bounds.min.z)*.5;
        const spawn=test.model.registrationId?this.registeredTrafficSpawn(test.model):worldTrafficSpawn(this.trafficSpawns!,occupied,bodyRadius,this.trafficFocus());
        if(spawn)this.recycleTrafficCar(test,spawn);
      }
      this.trafficTestStatus=`Persistent world population · ${this.javaTrafficTypes?`Java traffic catalogue ${this.javaTrafficTypes.length} models`:'preview Pickup'} · model errors ${this.trafficModelErrors.size}`;this.updateTrafficTest(performance.now());
      for(const test of cars){
        try{this.trafficAudio??=new TrafficAudio();void this.trafficAudio.voice(source.assets).then(voice=>{if(generation===this.generation&&this.trafficCars.includes(test))test.voice=voice;else voice.dispose();}).catch(()=>{});}catch{/* Missing audio must not stop physics. */}
      }
      if(!this.trafficSignals&&control.signals.length)void createTrafficSignals(source.assets,control).then(signals=>{if(current()){this.trafficSignals=signals;this.scene.add(signals.root);}else signals.dispose();}).catch(error=>{if(current()){this.trafficSignalError=String(error);console.warn('Traffic signal glows:',error);}});
    }catch(error){if(current())this.trafficTestStatus=`Traffic test: ${String(error)}`;}
    finally{for(const test of staged)this.disposeTrafficCar(test);}
  }
  trafficTestInfo() {
    const cars=this.trafficCars.filter(car=>car.active),physical=cars.filter(car=>car.lod.physical).length;
    return `Traffic active ${cars.length} / world ${this.trafficCars.filter(car=>car.placed).length} (limit ${this.trafficCount}) · physics ${physical} · puppets ${cars.length-physical} · physics radius ${this.trafficPhysicsRadius} m · activation ${this.trafficSpawnRadius} m · stream ${this.mapStreamRange} m\n`+
      cars.map((test,i)=>`${test.model.pack.split('/').at(-1)?.replace(/\.rpk$/i,'')} ${i+1} · ${test.lod.physical?'physics':'puppet'} · target ${(test.bot.cruiseSpeed*3.6).toFixed(0)} km/h · ${(test.vehicle.body.velocity.length()*3.6).toFixed(1)} km/h · ${test.car.phase} · ${test.bot.trafficStatus||'free'}`).join('\n')+
      `\nDriver calculations: ${this.trafficAgents?.available?`worker · 30 Hz · last CPU ${this.trafficAgents.workMs.toFixed(2)} ms · round trip ${this.trafficAgents.roundTripMs.toFixed(1)} ms`:`main thread${this.trafficAgents?.error?' · '+this.trafficAgents.error:''}`}\nSignals ${this.trafficControl?.signals.length??0} · ${this.trafficSignalError??this.trafficTestStatus}`;
  }
  private recycleTrafficCar(test:TrafficTestCar,spawn:TrafficSpawn){
    const network=this.trafficSpawns!.network,route=new RoadTrafficCar(network,spawn.position,Math.random,spawn.road);
    if(!test.model.registrationId)test.damage.reset();test.vehicle.crush.offsets.fill(0);test.vehicle.crush.version=0;test.vehicle.collisionVersion=0;
    test.vehicle.place(route.position,route.direction,test.lod.height);test.vehicle.setMode('cruise');
    test.car=route;test.lod.route=route;test.lod.physical=false;test.lod.setMode('cruise');
    test.lod.updateRange(this.trafficFocus(),this.trafficPhysicsRadius);
    const peers=this.trafficCars.filter(car=>car.active&&car!==test).map(car=>car.vehicle.body);if(this.trafficPeer)peers.push(this.trafficPeer.body);
    test.bot=initializeTrafficMotion(route,test.lod,this.trafficControl,peers);
    test.group.matrix.copy(test.vehicle.body.matrix());test.group.matrixWorldNeedsUpdate=true;
    test.java?.remove();test.java=undefined;test.placed=true;
    test.active=false;this.showTrafficCar(test,false);
  }
  private wakeTrafficResident(test:TrafficTestCar){
    if(this.javaTrafficBridge){
      const forward=new THREE.Vector3(0,0,-1).applyQuaternion(test.vehicle.body.orientation);
      test.java=this.javaTrafficBridge.spawn(test.model,{position:test.vehicle.body.position,yaw:Math.atan2(-forward.x,-forward.z),velocity:test.vehicle.body.velocity});
      if(!test.java)return false;
    }
    test.active=true;return true;
  }
  focusTrafficTest() {
    if(!this.trafficTest)return;
    const target=this.trafficTest.vehicle.body.position.clone();if(this.trafficFollower)target.lerp(this.trafficFollower.vehicle.body.position,.5);
    this.setInspectionCameraEnabled(true);this.inspection.focus(target);
  }
  impactTrafficTest(){
    const test=this.trafficTest;if(!test)return;
    const body=test.vehicle.body,impulse=new THREE.Vector3(1,.1,0).applyQuaternion(body.orientation).multiplyScalar(body.mass*5);
    const point=new THREE.Vector3(.7,0,body.bounds.min.z).applyMatrix4(body.matrix());test.bot.hit(impulse,point,12);
  }
  private updateTrafficTest(now:number) {
    if(!this.trafficControl||!this.trafficTestEnabled)return;
    if((this.scriptTimeScale?.()??1)<=0){this.trafficPrevious=undefined;return;}
    this.trafficControl.setHalts(this.javaTrafficBridge?.halts?.()??{revision:0,roads:[],crossings:[]});
    const center=this.trafficFocus();
    const activation=Math.max(this.trafficPhysicsRadius+10,Math.min(this.trafficSpawnRadius,this.mapStreamRange));
    for(const [i,test] of this.trafficCars.entries()){
      const available=!this.javaTrafficBridge||this.javaTrafficBridge.available(test.model);
      // Script-owned rivals keep their existing global Java location. Ordinary
      // traffic never chooses another spawn when it leaves the active range.
      if(test.model.registrationId&&!test.active&&available&&this.rivalInRange(test.model)){
        const pose=this.javaTrafficBridge?.location(test.model),spawn=pose&&this.trafficSpawns?.nearest(new THREE.Vector3(pose.position.x,pose.position.y,pose.position.z));
        if(spawn&&(!test.placed||test.vehicle.body.position.distanceTo(new THREE.Vector3(pose!.position.x,pose!.position.y,pose!.position.z))>5))this.recycleTrafficCar(test,spawn);
      }
      const wanted=i<this.trafficCount&&test.placed&&available&&trafficResidentActive(test.vehicle.body.position,center,activation,test.active)&&!this.trafficControl.roadHalted(test.car.roadId);
      if(!wanted||test.java&&!test.java.active()){
        test.java?.remove();test.java=undefined;test.active=false;this.showTrafficCar(test,false);
      }else{
        if(!test.active)this.wakeTrafficResident(test);
        const distance=Math.hypot(test.vehicle.body.position.x-center.x,test.vehicle.body.position.z-center.z);
        this.showTrafficCar(test,test.active&&distance<=this.mapStreamRange);
      }
      test.voice?.setActive(test.active&&test.group.visible);
    }
    const cars=this.trafficCars.filter(car=>car.active);
    this.trafficAgents?.ready(now);
    const planned=this.trafficAgents?.take();
    if(planned?.kind==='traffic')for(const result of planned.agents){
      const test=cars.find(car=>this.trafficAgentIds.get(car.bot)===result.id);
      // A collision/recycle after dispatch invalidates the old control, never the current physical body.
      if(!test||test.bot.impactRevision!==result.revision||test.vehicle.collisionVersion!==result.collision||result.haltsRevision!==this.trafficControl.halts.revision)continue;
      test.car.applyPlan(result.cursor);Object.assign(test.bot,{input:result.input,mode:result.mode,rpm:result.rpm,cruiseSpeed:result.speed,desiredSpeed:result.desired,trafficStatus:result.status});test.lod.setMode(result.mode);
    }
    this.trafficAudio?.setHidden(document.hidden);
    if(document.hidden){this.trafficPrevious=undefined;return;}
    const time=this.timeOfDay();
    const peer=this.trafficPeer;
    const bodies=cars.map(car=>car.vehicle.body);if(peer)bodies.push(peer.body);
    const backgroundDrivers=this.trafficAgents?.available,staleDrivers=backgroundDrivers&&this.trafficAgents!.stale;
    if(this.trafficPrevious!==undefined)this.trafficClock.advance(Math.min(.25,Math.max(0,(now-this.trafficPrevious)/1000)),()=>{
      this.trafficControl?.advance(this.trafficClock.dt);
      for(const test of cars){test.lod.updateRange(center,this.trafficPhysicsRadius);
        if(backgroundDrivers){if(staleDrivers)test.bot.input={throttle:0,steer:test.bot.input.steer,brake:true,brakeAxis:.8};else if(test.bot.mode==='cruise'||test.bot.mode==='recover')trackCruiseSpeed(test);test.lod.step(this.trafficClock.dt,test.bot.input);}else test.bot.advance(this.trafficClock.dt,bodies);
      }
      for(const [i,test] of cars.entries()){
        for(const {car:racer} of this.javaRaces.values()){
          raceTrafficContact(racer,{body:test.vehicle.body,hit:(impulse,point,closing)=>test.bot.hit(impulse,point,closing)});
        }
        // The player's own physics tick tests traffic when it can (trafficPeerContacts); this is the fallback.
        if(peer&&test.lod.physical&&!this.vehiclePhysics.runsTickContacts)this.trafficPeerContact(peer,test);
        for(const other of cars.slice(i+1)){
          if(!test.lod.physical&&!other.lod.physical)continue;
          const a=test.vehicle.body,b=other.vehicle.body,hit=vehiclePairContact(a,b);if(!hit)continue;
          if(hit.impulse.lengthSq()>1){test.bot.hit(hit.impulse,hit.point,hit.closing);other.bot.hit(hit.impulse.clone().negate(),hit.point,hit.closing);}
          const total=1/a.mass+1/b.mass,correction=Math.min(.15,Math.max(0,hit.depth-.002)*.6);
          a.position.addScaledVector(hit.normal,correction/a.mass/total);b.position.addScaledVector(hit.normal,-correction/b.mass/total);
        }
      }
    });
    const panelDt=this.trafficPrevious===undefined?0:Math.min(.05,Math.max(0,(now-this.trafficPrevious)/1000));
    this.trafficPrevious=now;
    if(cars.length&&this.trafficAgents?.ready(now)){
      const time=this.trafficControl.time,dt=Math.min(.1,Math.max(0,time-this.trafficAgentTime));
      if(this.trafficAgents.request({kind:'traffic',dt,time,halts:this.trafficControl.halts,peer:peer?agentBody(peer.body):undefined,agents:cars.map(test=>{
        let id=this.trafficAgentIds.get(test.bot);if(id===undefined){id=++this.nextTrafficAgentId;this.trafficAgentIds.set(test.bot,id);}
        return {id,revision:test.bot.impactRevision,body:agentBody(test.vehicle.body),cursor:test.car.snapshot(),collision:test.vehicle.collisionVersion,physical:test.lod.physical,wheelbase:test.vehicle.wheelbase,maxSteer:test.vehicle.maxSteerAngle,speed:test.bot.cruiseSpeed,mode:test.bot.mode};
      })},now))this.trafficAgentTime=time;
    }
    this.trafficSignals?.update();
    let rivalPanelCpu=0;
    // Traffic ticks at 60 Hz: draw each car where it is now, not at its last tick (see extrapolationMatrix).
    const trafficLead=Math.min(this.trafficClock.pendingSeconds,this.trafficClock.dt);
    for(const test of cars){
      const forward=new THREE.Vector3(0,0,-1).applyQuaternion(test.vehicle.body.orientation);
      test.lamps.update(drivingLightMask(0,(test.bot.input.brakeAxis??0)>.05,test.bot.input.throttle<0,true,time),test.vehicle.wheels[0]?.steer??0,test.vehicle.body.velocity.dot(forward),now/1000);
      test.group.matrix.multiplyMatrices(extrapolationMatrix(test.vehicle.body,trafficLead,trafficCarry),test.vehicle.body.matrix());test.group.matrixWorldNeedsUpdate=true;
      if(test.pool)this.drapeTrafficPool(test.pool,test.group,test.vehicle.terrain);
      test.vehicle.wheels.forEach((wheel,i)=>{test.wheels[i].mount.matrix.setPosition(wheel.center);test.wheels[i].mount.matrixWorldNeedsUpdate=true;test.wheels[i].rotor.rotation.set(-wheel.spin*(test.wheels[i].mount.userData.spinSign??1),wheel.steer,0,'YXZ');});
      test.java?.sync({position:test.vehicle.body.position,yaw:Math.atan2(-forward.x,-forward.z),velocity:test.vehicle.body.velocity});
      if(test.damage instanceof RivalPanelView){const started=performance.now();test.damage.update(panelDt,now);rivalPanelCpu+=performance.now()-started;}else test.damage.update();
      test.voice?.update(test.vehicle.body.position,test.bot.rpm,test.bot.input.throttle);
    }
    this.profiler.record('Rival panels CPU',rivalPanelCpu);
  }
  private resetRoadDebug() {
    this.pedestrianCrowdRevision++;if(this.pedestrianCrowd)this.vehicleLod.untrackWithin(this.pedestrianCrowd.root);this.pedestrianCrowd?.dispose();this.pedestrianCrowd=undefined;this.pedestrianCrowdStatus='Walking pedestrians off';
    this.mapPedestrianDebug?.dispose();this.mapPedestrianDebug=undefined;this.mapPedestrianLayers.clear();this.mapPedestrianPending=undefined;this.pedestrianDebugStatus='Pedestrian graph off';
    this.stopTrafficTest();this.javaTrafficBridge=undefined;this.javaTrafficTypes=undefined;this.javaTrafficEligible=undefined;
    this.mapTrafficFixtures=[];
    this.mapRoadRevision++; this.mapRoadDebug?.dispose(); this.mapRoadDebug=undefined;
    this.mapRoadSource=undefined;this.mapRoadPending=undefined;this.mapRoadLayers.clear();this.roadDebugStatus='Road graph off';
  }
  async showRoadDebug(layer: RoadDebugLayer, visible: boolean): Promise<void> {
    if(visible)this.mapRoadLayers.add(layer);else this.mapRoadLayers.delete(layer);
    if(this.mapRoadDebug){this.mapRoadDebug.show(layer,visible);return;}
    if(!visible)return;
    const source=this.mapRoadSource;
    if(!source){this.roadDebugStatus='No map loaded';return;}
    if(this.mapRoadPending)return this.mapRoadPending;
    const revision=this.mapRoadRevision;
    this.roadDebugStatus='Loading road graph…';
    const pending=(async()=>{
      try{
        const result=await loadMapRoads(source.assets,source.pack,source.groundId);
        if(revision!==this.mapRoadRevision)return;
        if(!result){this.roadDebugStatus='No TRC road graph declared for this map';return;}
        this.mapRoadDebug=new MapRoadDebug(this.scene,this.container,result.network);
        for(const enabled of this.mapRoadLayers)this.mapRoadDebug.show(enabled,true);
        const network=result.network;
        this.roadDebugStatus=`${result.path} · ${network.nodes.length} crossings · ${network.paths.length} paths · ${network.others.length} road records\nCyan: paths · green → red: road spline start → end · grey: crossing lanes · gold/pink: crossing pools A/B\nLabels: stored spline length, segment/link/lane counts. Raw tail fields: unverified meaning/units; speed limits and stop lines not identified.`;
      }catch(error){if(revision===this.mapRoadRevision)this.roadDebugStatus=`Road graph: ${String(error)}`;}
    })();
    this.mapRoadPending=pending;
    try{await pending;}finally{if(this.mapRoadPending===pending)this.mapRoadPending=undefined;}
  }
  inspectPedestrians(){
    const point=this.pedestrianCrowd?.inspectionPoint;if(!point)return;
    this.inspection.enabled=false;this.controls.target.copy(point).add(new THREE.Vector3(0,1,0));this.camera.position.copy(point).add(new THREE.Vector3(6,4,6));this.controls.update();
  }
  async showWalkingPedestrians(enabled:boolean){
    this.walkingPedestriansEnabled=enabled;
    const revision=++this.pedestrianCrowdRevision,source=this.mapRoadSource,mapRevision=this.mapRoadRevision;
    if(this.pedestrianCrowd)this.vehicleLod.untrackWithin(this.pedestrianCrowd.root);this.pedestrianCrowd?.dispose();this.pedestrianCrowd=undefined;
    this.pedestrianCrowdStatus=enabled?'Loading walking pedestrians…':'Walking pedestrians off';
    if(!enabled)return;
    if(!source){this.pedestrianCrowdStatus='No map loaded';return;}
    try{
      const data=await loadMapPedestrians(source.assets,source.pack,source.groundId);
      if(revision!==this.pedestrianCrowdRevision||mapRevision!==this.mapRoadRevision)return;
      if(!data){this.pedestrianCrowdStatus='No pedestrian AI files for this map';return;}
      this.updatePedestrianSpawnView();
      const crowd=await PedestrianCrowd.create(source.assets,data.walk,this.trafficPeer?.body.position??this.controls.target,async(bytes,path)=>{
        const key=path.toLowerCase();let texture=this.javaCharacterTextures.get(key);
        if(!texture){texture=this.texture(bytes,path);this.javaCharacterTextures.set(key,texture);texture.catch(()=>this.javaCharacterTextures.delete(key));}
        return (await texture).clone();
      },source.terrain?(point)=>source.terrain!.height(point.x,point.z,point.y+1):undefined,{count:this.pedestrianCount,radius:this.pedestrianRadius},this.pedestrianOffscreen);
      if(revision!==this.pedestrianCrowdRevision||mapRevision!==this.mapRoadRevision){crowd.dispose();return;}
      this.pedestrianCrowd=crowd;crowd.configure(this.pedestrianCount,this.pedestrianRadius);
      crowd.root.visible=!isNightTime(this.timeOfDay());this.scene.add(crowd.root);
      this.pedestrianCrowdStatus=`${crowd.count} walking pedestrians · experimental zone routing / curved transitions / car avoidance / contact ragdoll. Toggle again to respawn nearby.`;
    }catch(error){if(revision===this.pedestrianCrowdRevision)this.pedestrianCrowdStatus=String(error);}
  }
  async showPedestrianDebug(layer:PedestrianDebugLayer,visible:boolean){
    visible?this.mapPedestrianLayers.add(layer):this.mapPedestrianLayers.delete(layer);
    if(this.mapPedestrianDebug){this.mapPedestrianDebug.show(layer,visible);return;}
    if(!visible)return;if(this.mapPedestrianPending)return this.mapPedestrianPending;
    const source=this.mapRoadSource,revision=this.mapRoadRevision;
    if(!source){this.pedestrianDebugStatus='No map loaded';return;}
    this.pedestrianDebugStatus='Loading pedestrian AI…';
    const pending=(async()=>{try{
      const data=await loadMapPedestrians(source.assets,source.pack,source.groundId);if(revision!==this.mapRoadRevision)return;
      if(!data){this.pedestrianDebugStatus='No pedestrian AI files for this map';return;}
      this.mapPedestrianDebug=new MapPedestrianDebug(this.scene,data.walk,data.rest);for(const enabled of this.mapPedestrianLayers)this.mapPedestrianDebug.show(enabled,true);
      this.pedestrianDebugStatus=`${data.path} · ${data.walk.length} walk records · ${data.rest.length} rest areas\nCyan: walking-zone boundaries · blue: goal/transition spans · yellow: transition-corridor boundaries (observed in original game)\nRest groups: purple / orange / green; no matching behavior confirmed. Lines do not indicate walking direction.`;
    }catch(error){if(revision===this.mapRoadRevision)this.pedestrianDebugStatus=String(error);}})();
    this.mapPedestrianPending=pending;try{await pending;}finally{if(this.mapPedestrianPending===pending)this.mapPedestrianPending=undefined;}
  }
  dispose() {
    this.container.removeEventListener('pointerdown',this.trafficAudioStart,true);document.removeEventListener('keydown',this.trafficAudioStart,true);document.removeEventListener('visibilitychange',this.ambienceVisibility);this.stopTrafficTest();this.trafficAudio?.dispose();
    for(const cache of this.trafficTemplates.values())for(const pending of cache.values())void pending.then(template=>{this.disposeGroup(template.group);template.pool?.geometry.dispose();(template.pool?.material as THREE.Material|undefined)?.dispose();}).catch(()=>{});this.trafficTemplates.clear();
    this.vehicleLod.dispose();this.vehicleLodRefresh();this.lodLibrary.dispose();
    this.profiler.dispose();this.gpuOcclusion.dispose();
    this.environmentRevision++;
    this.scene.environment = null;
    this.environmentTexture?.dispose(); this.environmentTexture = undefined;
    this.renderer.setAnimationLoop(null); this.observer.disconnect(); this.controls.dispose(); this.clear();
    this.scene.traverse(object => {
      if (object instanceof THREE.GridHelper) { object.geometry.dispose(); const materials = Array.isArray(object.material) ? object.material : [object.material]; materials.forEach(m => m.dispose()); }
    });
    this.postFx.dispose(); this.renderer.dispose(); this.renderer.domElement.remove();
    this.ground.geometry.dispose(); this.ground.material.dispose();
  }
  async show(model: ScxModel, assets: Assets, textures: string[]): Promise<string[]> {
    this.clear(); const generation = this.generation;
    const warnings = await this.append(model, assets, textures, this.model, generation);
    if (generation === this.generation) this.fit();
    return warnings;
  }
  async showLodPlayground(model:ScxModel,assets:Assets,textures:string[]){
    this.clear();const generation=this.generation;
    await this.append(model,assets,textures,this.model,generation);
    if(generation!==this.generation)throw Error('LOD preview superseded');
    this.fit();return this.lodPlayground=new LodPlayground(this.model);
  }
  setDriverCutaway(enabled:boolean){
    for(const [group,visible] of this.driverCutawayVisibility)group.visible=visible;this.driverCutawayVisibility.clear();
    if(!enabled||!this.driverIk)return;
    for(const [part,group] of this.proxies)if(part.world===this.driverIk.chassis.world&&!/(seat|steering|dashboard|console|interior|pedal)/i.test(part.definition.model?.path??'')){this.driverCutawayVisibility.set(group,group.visible);group.visible=false;}
  }
  async showDriverIk(root:EnginePart,assets:Assets){
    this.setDriverCutaway(false);this.driverIk?.dispose();this.driverIk=undefined;const generation=this.generation;
    const driver=await DriverIk.create(root,assets,(bytes,path)=>this.texture(bytes,path));
    if(generation!==this.generation||root.world.disposed){driver.dispose();throw Error('Driver preview superseded');}
    this.driverIk=driver;this.model.add(driver.root);this.scene.add(driver.character.helper);driver.update();
    const target=new THREE.Vector3(...root.definition.config.seat!.position).applyMatrix4(root.matrix()).applyMatrix4(this.model.matrixWorld);
    this.controls.target.copy(target).add(new THREE.Vector3(0,.35,0));this.camera.position.copy(target).add(new THREE.Vector3(-1.6,1.1,-1.6));this.controls.update();
    return {headFit:(enabled:boolean)=>{driver.setHeadFit(enabled);driver.update();},wristPivot:(enabled:boolean)=>{driver.setWristPivot(enabled);driver.update();},steering:(degrees:number)=>{driver.setSteeringAngle(degrees*Math.PI/180);driver.update();this.syncWorld();},skeleton:(visible:boolean)=>{driver.character.helper.visible=visible;driver.debug.visible=visible;},cutaway:(enabled:boolean)=>this.setDriverCutaway(enabled),info:()=>driver.info()};
  }
  async showSuspensionPlayground(assets:Assets){
    this.clear();const generation=this.generation;
    const lab=await SuspensionPlayground.create(assets,(bytes,path)=>this.texture(bytes,path));
    if(generation!==this.generation){lab.dispose();throw Error('Suspension preview superseded');}
    this.suspensionPlayground=lab;this.model.add(lab.root);this.fit();this.camera.position.set(1.5,1,8);this.controls.update();return lab;
  }
  async showVin(assets:Assets,id=0xc){
    this.clear();this.characterFollowingRagdoll=false;const generation=this.generation;
    const character=await loadSkinnedCharacter(assets,(bytes,path)=>this.texture(bytes,path),'humans.rpk',id);
    if(generation!==this.generation){character.dispose();throw Error('Character preview superseded');}
    this.characterPreview=character;this.model.add(character.root);this.scene.add(character.helper);this.fit();character.refresh();
    const bounds=new THREE.Box3().setFromObject(this.model);this.model.position.y-=bounds.min.y;
    this.model.updateMatrixWorld(true);character.refresh();
    character.setRagdollFloor(character.root.worldToLocal(new THREE.Vector3(0,0,0)).y);
    this.ground.visible=true;this.controls.target.set(0,bounds.getSize(new THREE.Vector3()).y/2,0);this.camera.position.set(6,5,6);this.controls.update();
    return character;
  }
  removeWorld(world: EngineWorld): void {
    for(const [root,racer]of this.javaRaces)if(root.world===world)racer.dispose();
    for(const [id,binding] of this.javaDrivers)if(binding.chassis.world===world)this.releaseJavaDriver(id);
    if(this.driverIk?.chassis.world===world){this.setDriverCutaway(false);this.driverIk.dispose();this.driverIk=undefined;}
    for (const [part, group] of this.proxies) if (part.world === world) {
      applySavedPanel(group,part);
      this.releaseSuspensionSkin(part);
      group.removeFromParent(); this.disposeGroup(group);
      this.proxies.delete(part); this.collisionMeshes.delete(part);
    }
  }
  /** Build an isolated inventory mesh tree; never publish its objects/lights into the world. */
  async createPreviewRender(node: RenderObject, assets: Assets): Promise<THREE.Group> {
    if (!node.renderResource) throw new Error('Preview render has no resource');
    const model = await assets.modelForResource(node.renderResource.pack, node.renderResource.id);
    const parsed = await parseScxAsync(await assets.read(model.path));
    const root = new THREE.Group(), mesh = new THREE.Group(); root.add(mesh);
    try {
      await this.append(parsed, assets, model.textures, mesh, this.generation);
      mesh.scale.set(.01 * node.meshScale.x, .01 * node.meshScale.y, .01 * node.meshScale.z);
      applyRenderColor(mesh, node.color, false);
      mesh.position.set(node.position.x,node.position.y,node.position.z);
      mesh.rotation.set(node.orientation.p,node.orientation.y,node.orientation.r,'YXZ');
      root.add(new THREE.HemisphereLight(0xffffff,0x777777,2));
      const light = new THREE.DirectionalLight(0xffffff,2); light.position.set(2,4,3);root.add(light);
      return root;
    } catch (error) { this.disposeGroup(root); throw error; }
  }

  async createPreviewWorld(world: EngineWorld, assets: Assets, unlitPreview = true): Promise<THREE.Group> {
    const root = new THREE.Group(), generation = this.generation;
    try {
      for (const part of world.parts.values()) {
        const model = part.definition.model;
        if (!model) continue;
        const paint = await partPaint(part, assets);
        const group = new THREE.Group(); group.name=`Preview part ${part.id}`;group.matrixAutoUpdate = false;
        group.matrix.copy(modelMatrix(part.matrix(), partRenderPose(part))); root.add(group);
        await this.append(await parseScxAsync(await assets.read(model.path)), assets, model.textures, group, generation, false, () => true, undefined, paint, false, THREE.FrontSide);
        applySavedPanel(group,part);
        const pose = part.definition.config.renderPose ? poseMatrix(part.definition.config.renderPose) : new THREE.Matrix4();
        for (const extra of part.definition.additionalModels ?? []) {
          const sub = new THREE.Group(); sub.matrixAutoUpdate = false;
          sub.matrix.copy(pose.clone().invert().multiply(extra.pose ? poseMatrix(extra.pose) : new THREE.Matrix4()));
          const flags=cfgLampRenderFlags(extra.model.path,extra.flags);
          sub.userData.lightFlags = flags; sub.visible = cfgRenderVisible(flags, world.lightMask);
          group.add(sub);
          const extraModel = await parseScxAsync(await assets.read(extra.model.path));
          bindLinkedRender(sub, extra.links, extraModel, extra.pose, extra.linkRules);
          await this.append(extraModel, assets, extra.model.textures, sub, generation, false, () => true, undefined, paint, false, THREE.FrontSide);
          configureCfgLampEmission(sub, flags);
        }
        syncLinkedRenders(part, group);
        // Decals and spray strokes are part of the paint, in thumbnails too.
        if (part.paintStrokes?.length) {
          group.updateWorldMatrix(true, true);
          const surfaces: THREE.Mesh[] = [];
          group.traverse(object => { if (object instanceof THREE.Mesh && hasPaintSurface(object)) surfaces.push(object); });
          await Viewer.prototype.bakePartPaintLayers.call(this, part, assets, surfaces, part.paintStrokes, () => true);
        }
      }
      root.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        if (!unlitPreview) { object.castShadow = object.receiveShadow = true; return; }
        const unlit = (source: THREE.MeshStandardMaterial) => {
          const material = previewMaterial(source), layer = paintLayerOf(source);
          // Thumbnails are drawn by another renderer, which cannot sample this renderer's render target.
          const copy = layer && copyPaintLayer(this.renderer, layer);
          if (copy) { configurePaintLayer(material, object.geometry); const own = paintLayerOf(material)!; own.copy = copy; own.map.value = copy; }
          disposePaintLayer(source);
          source.userData.reflectionTexture?.dispose();
          source.dispose(); return material;
        };
        object.material = Array.isArray(object.material) ? object.material.map(unlit) : unlit(object.material);
        object.castShadow = object.receiveShadow = false;
      });
      return root;
    } catch (error) { this.disposeGroup(root); throw error; }
  }
  disposePreviewWorld(group: THREE.Group): void { this.disposeGroup(group); }
  private async updatePartPaint(part: EnginePart, assets: Assets): Promise<void> {
    if (part.definition.config.texture === undefined) return;
    // A slower Java assembly refresh may finish with an older paint snapshot.
    const latest=this.livePaint?.get(part);if(latest){part.paintColor=latest.color;part.paintStrokes=latest.strokes;}
    const group = this.proxies.get(part);
    if (!group) return;
    await this.updatePartPaintStrokes(part,assets,group);
    const key = part.paintColor!==undefined?`color:${part.paintColor}`:part.paintTexture ? `${part.paintTexture.pack}:${part.paintTexture.id}` : 'default';
    if (group.userData.paintKey === key) return;
    const paint = await partPaint(part, assets);
    if (!paint) return;
    const materials: THREE.MeshStandardMaterial[] = [];
    group.traverse(object => { if (object instanceof THREE.Mesh) {
      for (const material of Array.isArray(object.material) ? object.material : [object.material])
        if (material.userData.paintDefault) materials.push(material);
    } });
    for (const material of materials) {
      const texture = paint.color!==undefined?solidPartPaint(paint.color):await this.vehicleTextures.acquire(assets, paint.to,
        async () => this.texture(await assets.read(paint.to), paint.to));
      if (part.world.disposed || this.proxies.get(part) !== group) { texture.dispose(); return; }
      texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      if (material.map) { texture.repeat.copy(material.map.repeat); texture.offset.copy(material.map.offset); material.map.dispose(); }
      material.map = texture; material.needsUpdate = true;
    }
    group.userData.paintKey = key;
  }
  /**
   * Bake a part's decals into the paint layer of every paint surface whose UVs allow it (see paint-layer.ts).
   * Returns the meshes that still need projected overlays, or undefined when a newer request replaced this one.
   * Placement follows the overlay path exactly: the stroke frame, face filter and non-paintable mask.
   */
  private async bakePartPaintLayers(part:EnginePart,assets:Assets,meshes:THREE.Mesh[],strokes:readonly PaintStroke[],current:()=>boolean):Promise<THREE.Mesh[]|undefined>{
    const overlay:THREE.Mesh[]=[],targets:{mesh:THREE.Mesh;full:THREE.BufferGeometry;index:number;material:THREE.MeshStandardMaterial}[]=[];
    for(const mesh of meshes){
      const full=(mesh.geometry.userData.lodFull as THREE.BufferGeometry|undefined)??mesh.geometry;
      const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];let baked=false,needsOverlay=false;
      for(let index=0;index<materials.length;index++){
        const material=materials[index];if(!isPaintSurface(material))continue;
        const layer=paintLayerOf(material);
        const faces=layer&&(!layer.owner||layer.owner===mesh)?paintSurfaceGeometry(Object.assign(Object.create(mesh),{geometry:full}) as THREE.Mesh,undefined,index):undefined;
        const usable=faces?paintUvInfo(full,faces).usable:false;faces?.dispose();
        if(layer&&usable&&material instanceof THREE.MeshStandardMaterial){layer.owner=mesh;targets.push({mesh,full,index,material});baked=true;}else needsOverlay=true;
      }
      if(needsOverlay||!baked)overlay.push(mesh);
    }
    if(!targets.length)return overlay;
    const loaded:{stroke:PaintStroke;texture:THREE.Texture}[]=[];
    const release=()=>{for(const {texture} of loaded)texture.dispose();};
    for(const stroke of strokes){
      const source=await resourceTextureSource(assets,stroke.brush);if(!source)continue;
      const texture=await this.vehicleTextures.acquire(assets,source,()=>this.textureFromPaintBrush(assets,source));
      loaded.push({stroke,texture});
      if(part.world.disposed||!current()){release();return undefined;}
      texture.colorSpace=THREE.SRGBColorSpace;
    }
    try{
      const frame=part.matrix(),normalMatrix=new THREE.Matrix3().getNormalMatrix(frame);
      for(const {mesh,full,index,material} of targets){
        const proxy=Object.assign(Object.create(mesh),{geometry:full}) as THREE.Mesh,decals:PaintDecal[]=[];
        const detail=material.userData.detailTexture as THREE.Texture|undefined,diffuse=material.map;
        const coverageAttribute=detail&&full.hasAttribute('slrrDetailUv')?'slrrDetailUv':material.userData.slrrPaintMask&&diffuse?'uv':undefined;
        const mask=coverageAttribute==='slrrDetailUv'?detail:coverageAttribute?diffuse:undefined;
        if(coverageAttribute==='uv')diffuse?.updateMatrix();
        for(const {stroke,texture} of loaded){
          const point=new THREE.Vector3(...stroke.position).applyMatrix4(frame);
          const normal=new THREE.Vector3(...stroke.normal).applyNormalMatrix(normalMatrix);
          const orientation=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
          if(stroke.tangent){
            const x=new THREE.Vector3(...stroke.tangent).transformDirection(frame);
            x.addScaledVector(normal,-x.dot(normal)).normalize();
            const y=new THREE.Vector3().crossVectors(normal,x).normalize();
            orientation.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x,y,normal));
          }
          orientation.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),stroke.rotation));
          const faces=paintSurfaceGeometry(proxy,normal,index);if(!faces)continue;
          decals.push({faces,world:mesh.matrixWorld.clone(),inverse:new THREE.Matrix4().makeRotationFromQuaternion(orientation).setPosition(point).invert(),
            size:new THREE.Vector3(stroke.size,stroke.size,stroke.size*.5),normal,texture,color:new THREE.Color(stroke.color&0xffffff),
            opacity:(stroke.color>>>24)/255,flip:!!stroke.flip,
            coverage:mask&&coverageAttribute?{attribute:coverageAttribute,mask,matrix:coverageAttribute==='uv'?diffuse?.matrix:undefined}:undefined});
        }
        const info=paintUvInfo(full);
        bakePaintLayer(this.renderer,paintLayerOf(material)!,paintLayerSize(full,mesh.matrixWorld,Math.max(info.coverage,.05)),decals);
        for(const decal of decals)decal.faces.dispose();
      }
    }finally{release();}
    return overlay;
  }
  private async updatePartPaintStrokes(part:EnginePart,assets:Assets,group:THREE.Group){
    const strokes=part.paintStrokes;
    if(group.userData.paintStrokes===strokes)return;
    const request=(group.userData.paintStrokeRequest??0)+1;group.userData.paintStrokeRequest=request;
    let projected=group.userData.paintStrokeGroup as THREE.Group|undefined;
    if(!projected){projected=new THREE.Group();projected.name='Paint strokes';group.add(projected);group.userData.paintStrokeGroup=projected;}
    const existing:Map<PaintStroke,THREE.Group>=group.userData.paintStrokeMeshes??new Map();group.userData.paintStrokeMeshes=existing;
    const wanted=new Set(strokes??[]);
    const meshes:THREE.Mesh[]=[];
    group.updateWorldMatrix(true,true);
    // showWorld stages rebuilt cars with their proxy root hidden until every
    // part is ready. Culling may also hide that root. Neither means its paint
    // surfaces are absent: project before publishing the car, while retaining
    // authored visibility of child renders (e.g. inactive light variants).
    for (const child of group.children) child.traverseVisible(object=>{
      if(object instanceof THREE.Mesh&&!object.userData.paintStroke&&hasPaintSurface(object))meshes.push(object);
    });
    // Surfaces with a clean UV layout get the decals baked into their paint; the rest keep projected overlays.
    // Called through the prototype: lightweight hosts (tests, previews) reuse this method without defining it.
    const overlayMeshes=await Viewer.prototype.bakePartPaintLayers.call(this,part,assets,meshes,strokes??[],()=>group.userData.paintStrokeRequest===request);
    if(overlayMeshes===undefined)return;
    meshes.length=0;meshes.push(...overlayMeshes);
    for(const stroke of strokes??[]){
      if(existing.has(stroke)||!meshes.length)continue;
      const addition=new THREE.Group();
      try{
        const source=await resourceTextureSource(assets,stroke.brush);
        if(!source)continue;
        const texture=await this.vehicleTextures.acquire(assets,source,()=>this.textureFromPaintBrush(assets,source));
        if(part.world.disposed||group.userData.paintStrokeRequest!==request){texture.dispose();return;}
        texture.colorSpace=THREE.SRGBColorSpace;
        if(stroke.flip){texture.wrapS=THREE.RepeatWrapping;texture.repeat.x=-1;}
        const frame=part.matrix(),point=new THREE.Vector3(...stroke.position).applyMatrix4(frame);
        const normal=new THREE.Vector3(...stroke.normal).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(frame));
        const orientation=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
        if(stroke.tangent){
          const x=new THREE.Vector3(...stroke.tangent).transformDirection(frame);
          x.addScaledVector(normal,-x.dot(normal)).normalize();
          const y=new THREE.Vector3().crossVectors(normal,x).normalize();
          orientation.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x,y,normal));
        }
        orientation.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),stroke.rotation));
        const material=new THREE.MeshBasicMaterial({map:texture,color:stroke.color&0xffffff,opacity:(stroke.color>>>24)/255,
          transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-4,side:THREE.FrontSide});
        for(const mesh of meshes){
          const originals=Array.isArray(mesh.material)?mesh.material:[mesh.material];
          for(let index=0;index<originals.length;index++){
            const original=originals[index];if(!isPaintSurface(original))continue;
            const surface=paintSurfaceGeometry(mesh,normal,index);if(!surface)continue;
            const detail=original.userData.detailTexture as THREE.Texture|undefined;
            const diffuse=(original as THREE.MeshStandardMaterial).map;
            const coverage=detail&&surface.hasAttribute('slrrDetailUv')?'slrrDetailUv':original.userData.slrrPaintMask&&diffuse?'uv':undefined;
            const mask=coverage==='slrrDetailUv'?detail:coverage?diffuse:undefined;
            if(coverage==='uv')diffuse?.updateMatrix();
            const geometry=projectPaintGeometry(surface,mesh.matrixWorld,point,new THREE.Euler().setFromQuaternion(orientation),new THREE.Vector3(stroke.size,stroke.size,stroke.size*.5),coverage,coverage==='uv'?diffuse?.matrix:undefined);
            surface.dispose();
            if(!geometry.getAttribute('position').count){geometry.dispose();continue;}
            geometry.applyMatrix4(group.matrixWorld.clone().invert());
            const overlayMaterial=material.clone();if(mask)maskPaintProjection(overlayMaterial,mask);
            const overlay=new THREE.Mesh(geometry,overlayMaterial);overlay.userData.paintStroke=true;overlay.renderOrder=2;addition.add(overlay);
          }
        }
        material.dispose();if(!addition.children.length)texture.dispose();
        projected.add(addition);existing.set(stroke,addition);
      }catch(error){this.disposeGroup(addition);throw error;}
    }
    if(group.userData.paintStrokeRequest!==request)return;
    for(const [stroke,mesh]of existing)if(!wanted.has(stroke)){mesh.removeFromParent();this.disposeGroup(mesh);existing.delete(stroke);}
    group.userData.paintStrokes=strokes;
  }
  private async textureFromPaintBrush(assets:Assets,source:string){return this.texture(await assets.read(source),source);}
  syncWorldVisuals(world: EngineWorld): void {
    this.profiler.measure('Vehicle mesh sync CPU',()=>this.syncWorldVisualsCore(world));
  }
  private syncWorldVisualsCore(world:EngineWorld):void {
    const powered = poweredAssembly(world.parts.values());
    for (const [part, group] of this.proxies) if (part.world === world) {
      applySavedPanel(group,part);
      if (world.parts.get(part.id) !== part) {
        this.releaseSuspensionSkin(part);
        group.removeFromParent(); this.disposeGroup(group);
        this.proxies.delete(part); this.collisionMeshes.delete(part);
        continue;
      }
      if(!group.userData.panelViewOwnsTransform)group.matrix.copy(modelMatrix(this.visualPartMatrix(part), partRenderPose(part)));
      group.matrixWorldNeedsUpdate = true;
      group.visible = !group.userData.partLoading && this.partVisible(part);
      applyCfgRenderChannels(group, partLightMask(part, powered, world.lightMask));
      syncLinkedRenders(part, group, this.suspensionDebug);
      this.suspensionSkins.get(part)?.update();
    }
  }
  pickJavaPart(clientX: number, clientY: number): { id: number; local: number[]; world: number[];normal?:number[] } | undefined {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1,
      1 - (clientY - rect.top) / rect.height * 2), this.camera);
    const groups = [...this.proxies].filter(([part, group]) => part.nativeId && group.visible);
    this.scene.updateMatrixWorld(true);
    const hit = intersectPartGeometry(ray, groups.map(([, group]) => group));
    if (!hit) return;
    const entry = groups.find(([, group]) => { for (let node: THREE.Object3D | null = hit.object; node; node = node.parent) if (node === group) return true; return false; });
    if (!entry) return;
    const normal=hit.face?.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld));
    if(normal)normal.applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(entry[0].matrix().invert()));
    return { normal:normal?.toArray(),id: entry[0].nativeId!, local: hit.point.clone().applyMatrix4(entry[0].matrix().invert()).toArray(), world: hit.point.toArray() };
  }
  async showWorld(world: EngineWorld, assets: Assets, keepScene = false, publishTogether = false): Promise<string[]> {
    world.experimentalHubGeometry = this.experimentalHubGeometry;
    if (!keepScene) this.clear();
    const generation = this.generation, warnings: string[] = [];
    const staged: THREE.Group[] = [];
    for (const part of world.parts.values()) {
      if (this.proxies.has(part)) { await this.updatePartPaint(part, assets); continue; }
      const model = part.definition.model;
      if (!model) continue;
      const paint = await partPaint(part, assets);
      const parsed = await parseScxAsync(await assets.read(model.path));
      const collision = await loadPartCollision(assets, part.definition);
      if (generation !== this.generation || world.disposed) return warnings;
      const group = new THREE.Group(); group.name = `${part.id}: ${part.definition.alias}`;
      if (publishTogether) { group.visible = false; group.userData.partLoading = true; staged.push(group); }
      group.matrixAutoUpdate = false; group.matrix.copy(modelMatrix(this.visualPartMatrix(part), partRenderPose(part))); this.model.add(group);
      this.proxies.set(part, group);
      this.collisionMeshes.set(part, collision);
      warnings.push(...await this.append(parsed, assets, model.textures, group, generation, false, () => true, undefined, paint, true, THREE.FrontSide));
      if (generation !== this.generation) return warnings;
      await this.updatePartPaintStrokes(part,assets,group);
      applySavedPanel(group,part);
      const primaryPose = part.definition.config.renderPose ? poseMatrix(part.definition.config.renderPose) : new THREE.Matrix4();
      for (const extra of part.definition.additionalModels ?? []) {
        const submodel = new THREE.Group();
        submodel.matrixAutoUpdate = false;
        submodel.matrix.copy(primaryPose.clone().invert().multiply(extra.pose ? poseMatrix(extra.pose) : new THREE.Matrix4()));
        const flags=cfgLampRenderFlags(extra.model.path,extra.flags);
        submodel.userData.lightFlags = flags; submodel.visible = cfgRenderVisible(flags, world.lightMask);
        group.add(submodel);
        const extraModel = await parseScxAsync(await assets.read(extra.model.path));
        bindLinkedRender(submodel, extra.links, extraModel, extra.pose, extra.linkRules);
        warnings.push(...await this.append(extraModel, assets, extra.model.textures, submodel, generation, false, () => true, undefined, paint, true, THREE.FrontSide));
        configureCfgLampEmission(submodel, flags);
        if (generation !== this.generation) return warnings;
      }
      for (const light of part.definition.lights ?? []) {
        // A light is commonly placed at the lens centre, inside its SCX bounds.
        // Clear that lens before depth testing, rather than drawing through walls.
        let lensRadius = 0;
        for (const mesh of parsed.meshes) for (let i = 0; i < mesh.positions.length; i += 3)
          lensRadius = Math.max(lensRadius, Math.hypot(mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]) * 0.01);
        const flare = await createVehicleFlare(light.source, assets, Math.min(0.25, lensRadius), light.flags);
        if (generation !== this.generation || world.disposed) { flare.material.map?.dispose(); flare.material.dispose(); return warnings; }
        const lamp = new THREE.Group(); lamp.name = 'CFG lamp flare'; lamp.matrixAutoUpdate = false;
        // Cancel centimetre mesh scaling: RPK light positions are in metres.
        lamp.matrix.makeScale(100, 100, 100).multiply(partRenderPose(part).invert())
          .multiply(light.pose ? poseMatrix(light.pose) : new THREE.Matrix4());
        lamp.userData.lightFlags = light.flags ?? 0; lamp.visible = cfgRenderVisible(light.flags, world.lightMask);
        lamp.add(flare); group.add(lamp);
        if (!world.spriteOnlyLights && light.source.beam && ((light.flags ?? 0) & 4)) {
          try {
            const beam = createVehicleBeam(light.source);
            if (generation !== this.generation || world.disposed) {
              beam?.userData.disposeVehicleLight?.(); return warnings;
            }
            if (beam) lamp.add(beam);
            lamp.add(createHeadlightCameraFlare(light.source, flare, Math.min(0.25, lensRadius)));
          } catch (error) { warnings.push(`Headlight projector ${part.definition.alias}: ${String(error)}`); }
        }
      }
    }
    if (generation === this.generation && !world.disposed) {
      for(const [part,group] of this.proxies)if(part.world===world&&!this.suspensionSkins.has(part)){
        const kind=VehicleSuspensionSkin.kind(part);if(!kind||!part.parent)continue;
        let root=part;while(root.parent)root=root.parent;if(!linkedSuspensionAnchors(root,part))continue;
        try{
          const skin=await SuspensionSkin.create(kind,assets,(bytes,path)=>this.texture(bytes,path));
          if(generation!==this.generation||world.disposed||this.proxies.get(part)!==group){skin.dispose();return warnings;}
          const binding=new VehicleSuspensionSkin(part,group,skin);this.suspensionSkins.set(part,binding);binding.setEnabled(this.suspensionBonesEnabled);
        }catch(error){warnings.push(`Suspension skin ${part.definition.alias}: ${String(error)}`);}
      }
      for (const group of staged) delete group.userData.partLoading;
      for(const [part,group] of this.proxies)if(part.world===world)this.vehicleLod?.track(group);
      this.syncWorldVisuals(world);
    }
    if (generation === this.generation && !keepScene) this.fit();
    return warnings;
  }
  async showMap(packPath: string, assets: Assets, progress?: (done: number, total: number) => void, keepWorld = false,
    options?: { groundId?: number; preserveCamera?: boolean;trafficTypes?:readonly TrafficModel[];trafficBridge?:JavaTrafficBridge }) {
    if (!keepWorld) this.clear(); const generation = this.generation;
    this.mapPackPath=packPath;
    this.resetRoadDebug();this.javaTrafficBridge=options?.trafficBridge;this.javaTrafficTypes=options?.trafficTypes;this.mapRoadSource={assets,pack:packPath,groundId:options?.groundId};
    const pack = await assets.pack(packPath), warnings: string[] = [];
    const groundEntries=pack.entries.filter(entry=>entry.type===1);
    const groundEntry = options?.groundId === undefined ? (groundEntries.length===1?groundEntries[0]:undefined) : pack.entries.find(entry => entry.typeId === options.groundId);
    const ground = groundEntry && groundRenderDefinition(groundEntry);
    let packedGround: PackedGround | undefined;
    let room: typeof ground;
    if (ground) {
      const gameType = await assets.resource(packPath, ground.gameType);
      const render = await assets.resource(packPath, ground.renderId);
      const tableResource=entryProperties(render.entry).some(property=>property.key==='mesh')
        ? await assets.modelForResource(packPath,ground.renderId) : undefined;
      if (tableResource && /\.scy$/i.test(tableResource.path) && groundEntry) {
        const materials=await parseScxAsync(await assets.read(tableResource.path));
        if(materials.meshes.every(mesh=>!mesh.indices.length)){
          const compiled=parsePackedGround(await assets.read(packPath),groundEntry,materials);
          if(compiled.model.meshes.length)packedGround=compiled;
        }
      }
      // TestTrack also names a direct ground mesh, but its child renders form
      // the rest of the map. Only leaf meshes use the isolated room path.
      if (entryProperties(gameType.entry).some(property => property.key === 'native' && property.value === 'ground')
        && render.entry.type === 14 && entryProperties(render.entry).some(property => property.key === 'mesh')
        && !groundRenderHasChildren(pack, ground.renderId)) {
        const resource = await assets.modelForResource(packPath, ground.renderId);
        const model = await parseScxAsync(await assets.read(resource.path));
        if (groundRenderIsRoom(pack, ground.renderId, model)) room = ground;
      }
    }
    const mapSources = [{ path: packPath.replaceAll('\\', '/').toLowerCase(), pack, ground, packedGround }];
    // A map can declare a sibling map package as a continuation (for example City → City2).
    // Continuations can keep geometry/placements in their RPK or in external SCX/RDB files.
    for (const dependency of room ? [] : pack.dependencies) {
      const path = dependency.path.replaceAll('\\', '/').toLowerCase();
      if (!path.startsWith('maps/') || !path.endsWith('.rpk') || mapSources.some(source => source.path === path)) continue;
      try {
        const linkedPack = await assets.pack(path);
        const entries=linkedPack.entries.filter(entry=>entry.type===1);
        const linkedEntry=entries.length===1?entries[0]:undefined;
        const linkedGround=linkedEntry&&groundRenderDefinition(linkedEntry);
        let linkedPacked:PackedGround|undefined;
        if(linkedGround&&linkedEntry){
          const render=await assets.resource(path,linkedGround.renderId);
          const resource=entryProperties(render.entry).some(property=>property.key==='mesh')
            ? await assets.modelForResource(path,linkedGround.renderId) : undefined;
          if(resource&&/\.scy$/i.test(resource.path)){
            const materials=await parseScxAsync(await assets.read(resource.path));
            if(materials.meshes.every(mesh=>!mesh.indices.length)){
              const compiled=parsePackedGround(await assets.read(path),linkedEntry,materials);
              if(compiled.model.meshes.length)linkedPacked=compiled;
            }
          }
        }
        // Original City2 keeps placements and geometry inside its RPK. An RDB
        // is required only for the external-mesh variant of a continuation.
        if(linkedPacked||assets.byPath.has(path.replace(/\.rpk$/i,'.rdb'))&&mapRenderIds(linkedPack).length)
          mapSources.push({path,pack:linkedPack,ground:linkedGround,packedGround:linkedPacked});
      } catch (error) { warnings.push(`Map dependency ${path}: ${String(error)}`); }
    }
    const ids = room ? groundRoomRenderIds(pack,room.renderId).map(id=>({source:mapSources[0],id}))
      : mapSources.flatMap(source => source.packedGround&&source.ground
        ? [{source,id:source.ground.renderId}] : mapRenderIds(source.pack).map(id => ({ source, id })));
    const collision = new MapCollision(), terrain = new MapTerrain(collision);
    if (generation !== this.generation) return { loaded: 0, total: ids.length, triangles: 0, objects: 0, warnings, terrain, collision };
    this.mapAmbience?.dispose();this.ambientAudio=new AmbientAudio(assets,()=>this.ambientEffectsVolume?.()??1);this.mapAmbience=new MapAmbience(this.ambientAudio);this.ambientAudio.activate();
    worldMods.mapCleared();
    this.mapProps?.dispose();this.mapProps=new MapProps(collision,terrain);this.previousPropFrame=undefined;
    this.mapStream?.dispose(); this.mapStreamFocus = undefined;
    this.rayOcclusion.reset();this.gpuOcclusion.reset();
    this.mapDebug?.dispose(); this.mapDebug = undefined;
    this.grid.visible = false; this.driveGrid.visible = false; this.ground.visible = false;
    this.scene.fog = this.mapFogEnabled ? new THREE.Fog(this.mapFog.color, this.mapFog.near, this.mapFog.far) : null;
    this.scene.background = new THREE.Color(this.mapFog.color);
    this.model.scale.setScalar(1); this.model.position.set(0, 0, 0);
    this.camera.near = 0.1; this.normalCameraFar = 5000; this.updateFarPlane(); this.camera.updateProjectionMatrix();
    if (!options?.preserveCamera) {
      this.controls.target.set(0, 2, -650); this.camera.position.set(180, 130, -440); this.controls.update();
    }
    let loaded = 0, triangles = 0;
    this.collisionOnlyMapMeshes=0;this.nightMapVariants=this.nightMapInstances=0;
    this.staticMapShadows.reset();this.staticMapRoot?.removeFromParent();this.staticDuplicates.clear();this.refreshStaticDuplicates();
    this.staticMapRoot = new THREE.Group();this.staticMapRoot.name='Static map';this.model.add(this.staticMapRoot);
    cacheUnchangedTransform(this.staticMapRoot,()=>this.stableTransforms);
    const stream = new MapObjectStream(this.staticMapRoot, this.mapStreamRange);
    stream.frameBudgetMs=2;
    stream.setInspectResident(this.inspection.enabled&&this.inspectResident);
    stream.setGeometryCutoff(this.geometryCutoff);
    stream.setStaticBatching(this.staticBatching);
    stream.setLodLibrary(this.lodLibrary);stream.setAutoLod(this.autoMapLod);stream.setLodStrength(this.lodStrength);
    stream.setShaderWarmup(meshes=>this.warmShaders(meshes));
    stream.setImpostorFade(this.impostorFade);
    for(const category of IMPOSTOR_CATEGORIES)stream.setImpostorCategory(category,this.impostorKinds.has(category));
    stream.setImpostors((meshes,category)=>this.bakeMapImpostor(meshes,category),this.impostorDistance);
    stream.setNearPropReach(this.nearPropReach);
    stream.setTightFrustum(this.tightMapFrustum);
    for(const category of this.hiddenMapCategories)stream.setCategoryHidden(category,true);
    stream.setMaterialSharing(this.sharedMapMaterials);
    stream.setShadowRange(this.bakedLightmaps.value ? 150 : 0);
    stream.screenHeight=this.viewportSize.height;stream.setFarCullPixels(this.mapFarCullPixels);
    this.mapStream = stream;
    this.updateFarPlane();
    this.nextStreamUpdate=-Infinity;
    for(const source of mapSources)if(source.packedGround?.collision.meshes.length)collision.add(source.packedGround.collision);
    for (const { source, id } of ids) {
      if (generation !== this.generation) break;
      try {
        const resource = await assets.modelForResource(source.path, id);
        const placeGround = (parsed: ScxModel) => {
          if (!room) return parsed;
          const transform = poseMatrix(room.pose), point = new THREE.Vector3();
          for (const mesh of parsed.meshes) for (let i = 0; i < mesh.positions.length; i += 3)
            point.fromArray(mesh.positions, i).multiplyScalar(0.01).applyMatrix4(transform).multiplyScalar(100).toArray(mesh.positions, i);
          for (const mesh of parsed.meshes) for (let i = 0; i < mesh.normals.length; i += 3)
            point.fromArray(mesh.normals, i).transformDirection(transform).toArray(mesh.normals, i);
          return parsed;
        };
        const compiled=source.packedGround;
        const parsed = compiled?.model ?? placeGround(await parseScxAsync(await assets.read(resource.path)));
        if (generation !== this.generation) break;
        terrain.add(parsed, resource.textures);
        if(!compiled?.collision.meshes.length)collision.add(parsed);
        const collisionOnly=isStockMapCollisionShell(source.path,resource.path,source.pack.entries.find(entry=>entry.typeId===id)?.alias??'',parsed);
        if(collisionOnly)this.collisionOnlyMapMeshes++;
        if(!compiled&&!collisionOnly)this.staticDuplicates.add(resource.path,room?poseMatrix(room.pose):new THREE.Matrix4());
        const bounds = new THREE.Box3();
        const vertex = new THREE.Vector3();
        for (const mesh of parsed.meshes) for (let i = 0; i < mesh.positions.length; i += 3)
          bounds.expandByPoint(vertex.fromArray(mesh.positions, i).multiplyScalar(0.01));
        if (!collisionOnly && !bounds.isEmpty()) {
          const center = bounds.getCenter(new THREE.Vector3());
          // Ground is required before showMap resolves and driving starts.
          // A compiled city pack commits all its sections together; leaving it
          // in the background prop queue allowed driving on invisible roads.
          stream.add([{ matrix: new THREE.Matrix4(), position: center,
            bounds: { minX: bounds.min.x, maxX: bounds.max.x, minZ: bounds.min.z, maxZ: bounds.max.z } }], async wanted => {
            if (!wanted()) return [];
            const template = new THREE.Group();
            const model = compiled ? {...compiled.model,meshes:compiled.model.meshes.map(mesh=>({...mesh,positions:mesh.positions.slice(),normals:mesh.normals.slice()}))}
              : placeGround(await parseScxAsync(await assets.read(resource.path)));
            if (!wanted()) return [];
            warnings.push(...await this.append(model, assets, resource.textures, template, generation, true, wanted));
            const parts = template.children.filter((part): part is THREE.Mesh => part instanceof THREE.Mesh);
            for (const part of parts){part.geometry.scale(0.01, 0.01, 0.01);part.userData.mapOcclusionRole='terrain';}
            return parts;
          },false,true);
        }
        triangles += parsed.meshes.reduce((sum, mesh) => sum + mesh.indices.length / 3, 0);
        loaded++;
      } catch (error) { warnings.push(`0x${id.toString(16)}: ${String(error)}`); }
      progress?.(loaded, ids.length);
    }
    if (generation === this.generation) this.refreshStaticDuplicates();
    let objects = 0;
    const unifyBuildings=this.unifiedBuildingMaterials||this.globalFacadeBatching;this.mapUnifiedBuildingMaterials=unifyBuildings;
    const globalFacades=this.globalFacadeBatching;this.mapGlobalFacadeBatching=globalFacades;
    const objectBatches = new Map<string, { pack: string; id: number; alias: string; movable?:boolean; category?:MapObjectCategory; daypart?:'day'|'night'; placements: StreamPlacement[] }>();
    for (const source of room ? [] : mapSources) try {
      const placements = source.packedGround ? source.packedGround.placements
        : mapObjectPlacements(new TextDecoder('windows-1252').decode(await assets.read(source.path.replace(/\.rpk$/i, '.rdb'))),source.pack);
      const byType = new Map<number, typeof placements>();
      for (const placement of placements) {
        const list = byType.get(placement.typeId) ?? [];
        if (!list.length) byType.set(placement.typeId, list);
        list.push(placement);
      }
      for (const [typeId, instances] of byType) {
        if (generation !== this.generation) break;
        try {
          const resource = await assets.resource(source.path, typeId);
          if (resource.entry.type !== 8) continue;
          const cfg = parseIcfg(resource.entry.data);
          const ambience=parseMapAmbience(cfg);
          if(ambience.loop||ambience.randoms.length)for(const instance of instances)this.mapAmbience?.add(resource.packPath,new THREE.Vector3(...instance.pose.position),ambience);
          const movableBounds=new THREE.Box3();
          const movableBodies=cfg.bodies.filter(body=>body.mass>0&&body.collision!==false);
          for(const body of movableBodies)try{
            const bodyFrame=poseMatrix(body),half=body.shape.slice(1,4).map(Number);
            if(body.shape[0]?.toLowerCase()==='box'&&half.length===3&&half.every(Number.isFinite)){
              movableBounds.union(new THREE.Box3(new THREE.Vector3(-half[0],-half[1],-half[2]),new THREE.Vector3(...half as [number,number,number])).applyMatrix4(bodyFrame));
            }else if(body.shape[0]?.toLowerCase().endsWith('.scx')){
              const model=await parseScxAsync(await assets.read(body.shape[0]));const point=new THREE.Vector3();
              for(const mesh of model.meshes)for(let i=0;i<mesh.positions.length;i+=3)movableBounds.expandByPoint(point.fromArray(mesh.positions,i).multiplyScalar(.01).applyMatrix4(bodyFrame));
            }
          }catch(error){warnings.push(`Prop collision ${resource.entry.alias}: ${String(error)}`);}
          if(movableBodies.length){
            const raw=cfg.unknown.find(command=>command.command==='bounds')?.args.slice(0,6).map(Number);
            if(raw?.length===6&&raw.every(Number.isFinite)){
              const declared=new THREE.Box3(new THREE.Vector3(raw[0],raw[1],raw[2]),new THREE.Vector3(raw[3],raw[4],raw[5]));
              // `bounds` is a legacy broad-phase extent, not a replacement for
              // the authored body pose. tabla_c's declared extent is 0.8 m below
              // both its physical SCX and render. Use it only if no body loaded.
              if(movableBounds.isEmpty())movableBounds.copy(declared);
            }
          }
          const movable=movableBodies.length>0&&!movableBounds.isEmpty();
          const propFrames=new Map<number,THREE.Matrix4>();
          if(movable)for(const instance of instances)propFrames.set(instance.id,settleMapPropFrame(poseMatrix(instance.pose),movableBounds,terrain));
          const movingParts=new Map<number,Array<{placement:StreamPlacement;original:THREE.Matrix4}>>();
          if(movable)for(const instance of instances){
            const parts:Array<{placement:StreamPlacement;original:THREE.Matrix4}>=[];movingParts.set(instance.id,parts);
            this.mapProps!.add(propFrames.get(instance.id)!,movableBounds,movableBodies.reduce((n,b)=>n+b.mass,0),delta=>{
              for(const {placement,original}of parts){placement.matrix.multiplyMatrices(delta,original);placement.position.setFromMatrixPosition(placement.matrix);}
              stream.placementsMoved(parts.map(p=>p.placement));
            });
          }
          const nativeClass=new TextDecoder().decode(resource.entry.data.subarray(8,resource.entry.data.indexOf(0,8)));
          const fixtureKind=trafficFixtureKind(resource.entry.alias,nativeClass);
          if(fixtureKind)for(const instance of instances)this.mapTrafficFixtures.push({kind:fixtureKind,position:new THREE.Vector3(...instance.pose.position),pose:instance.pose});
          // Keep the highest-detail LOD for the nearby-object stream. Lower LODs
          // are substitutes, not extra pieces; loading all of them hides the map
          // behind overlapping tree/building meshes, while skipping them all
          // removes objects that only define LOD-tagged render entries.
          const lodRenders = cfg.renders.filter(render => render.lod);
          const nearLod = lodRenders.sort((a, b) =>
            (b.lod![0] + b.lod![1]) - (a.lod![0] + a.lod![1]) || b.lod![1] - a.lod![1]
          )[0];
          for (const render of cfg.renders) {
            // LOD entries are alternate versions. Unmarked render entries are
            // simultaneous pieces of one object (e.g. a traffic-light head + pole,
            // or the building and signage meshes of a City storefront).
            if (render.lod && render !== nearLod) continue;
            for (const instance of instances) {
              const seed = mapObjectSeed(instance), id = mapRenderResource(render, seed);
              if (!id) continue;
              const color = render.colors?.length ? render.colors[seed % render.colors.length] : undefined;
              const category=mapObjectCategory(resource.entry.alias),daypart=mapRenderDaypart(cfg.renders,render);
              const key = `${resource.packPath.toLowerCase()}:${id}:${category??'other'}:${movable?'movable':'static'}:${daypart??'always'}`;
              let batch = objectBatches.get(key);
              if (!batch) {
                batch = { pack: resource.packPath, id, alias: resource.entry.alias, movable, category, daypart, placements: [] };
                objectBatches.set(key, batch);
              }
              const matrix = propFrames.get(instance.id)?.clone()??poseMatrix(instance.pose);
              if (render.pose) matrix.multiply(poseMatrix(render.pose));
              const placement:StreamPlacement={matrix,position:new THREE.Vector3().setFromMatrixPosition(matrix),paintColor:color,movable};
              batch.placements.push(placement);movingParts.get(instance.id)?.push({placement,original:matrix.clone()});
            }
          }
          if(!movable)for (const instance of instances) for (const body of cfg.bodies) {
            if (body.collision === false || body.shape[0]?.toLowerCase() !== 'box') continue;
            const half = body.shape.slice(1, 4).map(Number);
            if (half.length === 3) collision.addBox(poseMatrix(instance.pose).multiply(poseMatrix(body)), new THREE.Vector3(half[0], half[1], half[2]));
          }
          objects += instances.length;
        } catch (error) { warnings.push(`Object type 0x${typeId.toString(16)}: ${String(error)}`); }
      }
    } catch (error) { warnings.push(`Map objects ${source.path}: ${String(error)}`); }
    // Signs, poles and other components shared by different CFG types use one
    // model batch; local render poses and palette colors belong to each instance.
    for (const batch of objectBatches.values()) {
      if(generation!==this.generation)break;
      // Resolve the selected variant's own alias, not the parent building alias.
      // Filter before SCX/textures/cached cells are loaded, including night signs.
      try{
        const {entry}=await assets.resource(batch.pack,batch.id);
        // A night resource without a CFG day partner still only belongs to the night.
        if(isNightMapRenderResource(entry.alias))batch.daypart='night';
        if(batch.daypart==='night'){this.nightMapVariants++;this.nightMapInstances+=batch.placements.length;}
      }catch(error){warnings.push(`Map render metadata ${batch.pack}:0x${batch.id.toString(16)}: ${String(error)}`);continue;}
      stream.add(batch.placements, async wanted => {
      const model = await assets.modelForResource(batch.pack, batch.id);
      if (!wanted()) return [];
      const parsed = await parseScxAsync(await assets.read(model.path)), component = new THREE.Group();
      if (!wanted()) return [];
      warnings.push(...await this.append(parsed, assets, model.textures, component, generation, true, wanted, undefined, undefined, false, THREE.DoubleSide, batch.daypart==='night'));
      for (const part of component.children) if (part instanceof THREE.Mesh) {
        part.geometry.scale(0.01, 0.01, 0.01);
        part.name = `map object ${batch.alias}: ${part.name}`;
      }
      const parts=component.children.filter((part): part is THREE.Mesh => part instanceof THREE.Mesh);
      // Night variants keep per-part materials: the shared texture-array material has no self-illumination slot.
      const outputs=unifyBuildings&&isBuildingAlias(batch.alias)&&batch.daypart!=='night'&&wanted()?this.unifyBuildingParts(parts,warnings):parts;
      for(const part of outputs){
        // Models of impostor categories thin out where their impostors take over (map-impostors.ts).
        if(batch.category&&IMPOSTOR_CATEGORIES.includes(batch.category))for(const material of Array.isArray(part.material)?part.material:[part.material])this.impostorFade.configureModel(material,batch.category);
        part.userData.mapOcclusionRole=batch.movable||batch.category?'prop':'structure';
        if(batch.movable){part.userData.staticMapCaster=false;const materials=Array.isArray(part.material)?part.material:[part.material];part.castShadow=materials.some(m=>!m.transparent);}
      }
      return outputs;
    },batch.category,unifyBuildings&&isBuildingAlias(batch.alias),batch.daypart);
    }
    if (generation === this.generation) {
      await stream.preparePinnedModels();
      if(globalFacades&&generation===this.generation){
        try{stream.compileGlobalFacades();}catch(error){this.mapGlobalFacadeBatching=false;warnings.push(`Global facade batches: ${String(error)}`);}
      }
      await stream.setCachedCells(this.precachedObjectCells,this.objectCellSize);
      if(generation!==this.generation)return {loaded,total:ids.length,triangles,objects,warnings,terrain,collision};
      terrain.prepare(); this.mapDebug = new MapDebugView(this.model, terrain, collision); stream.update(this.camera.position);
      if(this.mapRoadSource){this.mapRoadSource.terrain=terrain;this.mapRoadSource.collision=collision;}
      if(this.trafficTestEnabled)void this.restartTrafficTest();
      if(this.walkingPedestriansEnabled)void this.showWalkingPedestrians(true);
      worldMods.mapReady({pack:packPath,assets,terrain,collision,props:this.mapProps,generation});
    }
    return { loaded, total: ids.length, triangles, objects, warnings, terrain, collision };
  }
  showInternals(value: boolean) {
    this.internalView = value;
    for (const [part, group] of this.proxies) group.visible = this.partVisible(part);
  }
  private partVisible(part: EnginePart): boolean {
    const type = part.parent?.definition.config.slots.find(s => s.id === part.parentSlot)?.type;
    return part.renderVisible && (!this.internalView || !!part.definition.mechanics || type !== undefined && type >= 101 && type < 200);
  }
  /**
   * Show full-physics vehicles where they are at render time, not at their last fixed tick (see
   * extrapolationMatrix). Each world's proxies and drivers move under one carrier group, so world-space panel
   * skins, lamps and wheels shift together; physics state is untouched. Worlds that left the shared physics
   * clock hand their objects back to the model.
   */
  private carryVehicleRenders() {
    const pending = this.vehiclePhysics.pendingSeconds, active = new Set<EngineWorld>();
    for (const car of this.vehiclePhysics.cars()) {
      const world = car.root.world; active.add(world);
      let carrier = this.renderCarriers.get(world);
      if (!carrier) {
        carrier = new THREE.Group(); carrier.name = 'Vehicle render time'; carrier.matrixAutoUpdate = false;
        carrier.userData.vehicleCarrier = true; this.model.add(carrier); this.renderCarriers.set(world, carrier);
      }
      extrapolationMatrix(car.body, Math.min(pending, car.physicsDt), carrier.matrix); carrier.matrixWorldNeedsUpdate = true;
    }
    for (const [world, carrier] of this.renderCarriers) if (!active.has(world)) {
      // Culling detaches off-screen objects and re-adds them to their recorded parent; reattach them first so
      // none return to this carrier after it leaves the scene.
      this.sceneVisibility.restore();
      while (carrier.children.length) this.model.add(carrier.children[0]);
      carrier.removeFromParent(); this.renderCarriers.delete(world);
    }
    if (!this.renderCarriers.size) return;
    const place = (object: THREE.Object3D, world: EngineWorld) => {
      const parent = object.parent; if (parent !== this.model && !parent?.userData.vehicleCarrier) return;
      const wanted = this.renderCarriers.get(world) ?? this.model; if (parent !== wanted) wanted.add(object);
    };
    for (const [part, group] of this.proxies) place(group, part.world);
    for (const binding of this.javaDrivers.values()) if (binding.driver) place(binding.driver.root, binding.chassis.world);
  }
  private syncWorld(exclude?: EnginePart | Set<EnginePart>) {
    const powered = new Map<EngineWorld, ReturnType<typeof poweredAssembly>>();
    for (const [part, group] of this.proxies) {
      if (!powered.has(part.world)) powered.set(part.world, poweredAssembly(part.world.parts.values()));
      applyCfgRenderChannels(group, partLightMask(part, powered.get(part.world), part.world.lightMask));
      syncLinkedRenders(part, group, this.suspensionDebug);
      if (part === exclude || exclude instanceof Set && exclude.has(part)) continue;
      if(group.userData.panelViewOwnsTransform)continue;
      group.matrix.copy(modelMatrix(this.visualPartMatrix(part), partRenderPose(part)));
      group.matrixWorldNeedsUpdate = true;
      this.suspensionSkins.get(part)?.update();
    }
  }
  async hood(definition: PartDefinition, assets: Assets, telemetry: (text: string) => void) {
    this.clear(); const generation = this.generation;
    if (!definition.model) throw new Error('Hood model missing');
    const parsed = await parseScxAsync(await assets.read(definition.model.path));
    if (generation !== this.generation) return;
    const transform = modelMatrix(new THREE.Matrix4().makeTranslation(0, 1.25, 0), definition.config.renderPose && poseMatrix(definition.config.renderPose));
    for (const mesh of parsed.meshes) for (let i = 0; i < mesh.positions.length; i += 3) {
      const point = new THREE.Vector3().fromArray(mesh.positions, i).applyMatrix4(transform); point.toArray(mesh.positions, i);
    }
    await this.append(parsed, assets, definition.model.textures, this.model, generation);
    if (generation !== this.generation) return;
    const slot = definition.config.slots.find(s => s.attach.length);
    if (!slot) throw new Error('Hood mount slot missing');
    const lab = new HoodLab(this.model, definition.config.bodies.reduce((sum, b) => sum + b.mass, 0), [slot.position[0], slot.position[1] + 1.25, slot.position[2]], telemetry);
    this.model.position.set(0, 0, 0); this.model.scale.setScalar(1); this.ground.visible = true;
    this.controls.target.set(0, 0.9, 0); this.camera.position.set(1.9, 2.5, -2.5); this.controls.update();
    this.frame = now => {
      lab.frame(now);
      if (!lab.panel.attached) {
        const center = new THREE.Vector3(), p = lab.panel.positions;
        for (let i = 0; i < p.length; i += 3) center.add(new THREE.Vector3(p[i], p[i + 1], p[i + 2]));
        center.multiplyScalar(0.6 / (p.length / 3)).add(new THREE.Vector3(0, 0.36, 0));
        const delta = center.sub(this.controls.target).multiplyScalar(0.06);
        this.camera.position.add(delta); this.controls.target.add(delta);
      }
    };
    let stopped = false;
    const stop = () => { if (stopped) return; stopped = true; this.frame = undefined; this.stopDriving = undefined; this.ground.visible = false; lab.dispose(); };
    this.stopDriving = stop;
    return { hit: (impulse: number) => lab.hit(impulse), reset: () => { lab.reset(); const delta = new THREE.Vector3(0, 0.9, 0).sub(this.controls.target); this.camera.position.add(delta); this.controls.target.add(delta); }, wireframe: (value: boolean) => lab.wireframe(value), dispose: stop };
  }
  async suspensionRoad(root:EnginePart,assets:Assets){
    this.stopDriving?.();
    const originals=new Map<THREE.Object3D,boolean>();
    const skins=[...this.suspensionSkins.values()].filter(binding=>binding.part.world===root.world);
    if(!skins.length)throw Error('No original spring/shock anchor pairs installed');
    const bounds=new THREE.Box3(),proxy=this.proxies.get(root)!;
    const transform=modelMatrix(new THREE.Matrix4(),root.definition.config.renderPose&&poseMatrix(root.definition.config.renderPose));
    for(const mesh of proxy.children)if(mesh instanceof THREE.Mesh){const p=mesh.geometry.getAttribute('position');for(let i=0;i<p.count;i++)bounds.expandByPoint(new THREE.Vector3().fromBufferAttribute(p,i).applyMatrix4(transform));}
    const test=new SuspensionRoadTest(root,bounds);
    this.model.position.set(0,0,0);this.model.scale.setScalar(1);this.grid.visible=this.driveGrid.visible=this.ground.visible=false;this.controls.enabled=true;
    const geometry=new THREE.PlaneGeometry(5,200,20,1000);geometry.rotateX(-Math.PI/2);geometry.translate(0,0,-70);
    const colors=new Float32Array(geometry.getAttribute('position').count*3);geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
    const road=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,side:THREE.DoubleSide}));road.receiveShadow=true;this.model.add(road);
    const rebuildRoad=()=>{const p=geometry.getAttribute('position');for(let i=0;i<p.count;i++){const h=test.terrain.height(p.getX(i),p.getZ(i));p.setY(i,h-.002);const c=h>.005?new THREE.Color(0x957146):new THREE.Color(Math.abs(p.getX(i))>2?0x4d6251:0x3e4a54);c.toArray(colors,i*3);}p.needsUpdate=true;geometry.getAttribute('color').needsUpdate=true;geometry.computeVertexNormals();geometry.computeBoundingSphere();};rebuildRoad();
    for(const [part,group] of this.proxies)if(part.world===root.world){originals.set(group,group.visible);for(const child of group.children)originals.set(child,child.visible);}
    let selected=0,showBody=false,showBones=true,slow=false,last:number|undefined,stopped=false;
    const visibility=()=>{
      for(const [part,group] of this.proxies)if(part.world===root.world){
        const type=part.parent?.definition.config.slots.find(s=>s.id===part.parentSlot)?.type??0;
        const mechanical=!!part.definition.mechanics||type>=101&&type<200;
        const linked=group.children.some(c=>c.userData.linkedRender);
        group.visible=showBody||mechanical||linked;
        for(const child of group.children)child.visible=originals.get(child)!&&(showBody||mechanical||!!child.userData.linkedRender);
        this.suspensionSkins.get(part)?.update();
      }
    };
    const updateSkins=()=>{for(const binding of skins){binding.update();binding.skin.debug.visible=showBones&&this.suspensionBonesEnabled&&suspensionCorner(binding.part)===selected;}};
    const focus=(reset=false)=>{const target=test.wheelPosition(selected),delta=target.clone().sub(this.controls.target);this.camera.position.add(delta);this.controls.target.copy(target);if(reset)this.camera.position.copy(target).add(new THREE.Vector3(Math.sign(test.suspension.wheels[selected].center.x)*1.8,.65,selected<2?-1.2:1.2).applyQuaternion(test.body.orientation));this.controls.update();};
    this.syncWorld();visibility();updateSkins();focus(true);
    this.frame=now=>{const elapsed=last===undefined?0:Math.min(.05,(now-last)/1000);last=now;test.advance(elapsed*(slow?.25:1));this.syncWorld();visibility();updateSkins();focus();};
    const stop=()=>{if(stopped)return;stopped=true;this.frame=undefined;this.stopDriving=undefined;test.dispose();for(const {skin} of skins)skin.debug.visible=false;road.removeFromParent();geometry.dispose();(road.material as THREE.Material).dispose();this.syncWorld();for(const [object,visible] of originals)object.visible=visible;for(const binding of skins)binding.update();this.grid.visible=true;};this.stopDriving=stop;
    return {dispose:stop,wheel:(index:number)=>{selected=Math.max(0,Math.min(3,index));focus(true);},pause:(value:boolean)=>{test.paused=value;last=undefined;},slowMotion:(value:boolean)=>{slow=value;},body:(value:boolean)=>{showBody=value;visibility();},bones:(value:boolean)=>{showBones=value;updateSkins();},speed:(kmh:number)=>{test.speed=THREE.MathUtils.clamp(kmh,0,40)/3.6;},bumps:(cm:number)=>{test.terrain.amplitude=THREE.MathUtils.clamp(cm,0,15)/100;rebuildRoad();},reset:()=>{test.reset();last=undefined;this.syncWorld();updateSkins();focus(true);},info:()=>`${['FL','FR','RL','RR'][selected]} · ${(test.speed*3.6).toFixed(0)} km/h · 120 Hz · travel ${test.suspension.wheels.map(w=>`${(w.length*100).toFixed(1)} cm${w.contact?'':' (air)'}`).join(' / ')} · ${skins.length} original skinned suspension parts`};
  }
  /** Same CFG/SCX physics construction used by the two-car stand. */
  private pairVehicle(root:EnginePart,terrain?:MapTerrain,collision?:MapCollision) {
    const positions=(part:EnginePart)=>{
      const group=this.proxies.get(part);if(!group)throw new Error(`No render proxy for ${part.definition.alias}`);
      const transform=modelMatrix(new THREE.Matrix4(),part.definition.config.renderPose&&poseMatrix(part.definition.config.renderPose));
      return group.children.filter((o):o is THREE.Mesh=>o instanceof THREE.Mesh).map(mesh=>{
        const attribute=mesh.geometry.getAttribute('position'),out:number[]=[];
        for(let i=0;i<attribute.count;i++)out.push(...new THREE.Vector3().fromBufferAttribute(attribute,i).applyMatrix4(transform).toArray());return out;
      });
    };
    for(const part of root.world.parts.values()){const group=this.proxies.get(part);if(group)restoreReferenceGeometry(group);}
    const hood=[...root.world.parts.values()].find(p=>p.parent===root&&(/(?:^|[\\/])hood(?:\.cfg|[_-])/i.test(p.definition.cfgPath)||/(?:^|[_-])hood(?:$|[_-])/i.test(p.definition.alias)))??root;
    const bounds=new THREE.Box3();for(const samples of positions(root))for(let i=0;i<samples.length;i+=3)bounds.expandByPoint(new THREE.Vector3().fromArray(samples,i));
    const car=new Vehicle3D(root,hood,positions(hood).flat(),bounds,terrain,collision,DRIVING_PHYSICS_HZ);
    const triangles:number[]=[],inverseRoot=root.matrix().invert();
    for(const part of root.world.parts.values()){
      if(part===hood&&hood!==root||!part.definition.model)continue;
      const type=part.parent?.definition.config.slots.find(s=>s.id===part.parentSlot)?.type;
      if(type===11)continue;
      if(type!==undefined&&type>=101&&type<=104){car.register(part,positions(part).flat(),[]);continue;}
      if(type!==undefined&&type>104&&type<200)continue;
      const physical=this.collisionMeshes.get(part)??[],collision=partContactTriangles(part.definition,physical,positions(part).flat());
      car.register(part,positions(part).flat(),collision);
      if(!part.definition.mechanics){const frame=inverseRoot.clone().multiply(part.matrix());for(let i=0;i<collision.length;i+=3)triangles.push(...new THREE.Vector3().fromArray(collision,i).applyMatrix4(frame).toArray());}
    }
    car.setBodyTriangles(triangles);
    return {car,positions};
  }
  /** An additional Java-controlled racer, without replacing the player's session/camera. */
  async bindJavaRaceCar(root:EnginePart,control:JavaRaceControl){
    const source=this.mapRoadSource,generation=this.generation;
    if(!source?.terrain||!source.collision)throw Error('Race opponent requires a loaded map and collision');
    const roads=control.parked?undefined:await loadMapRoads(source.assets,source.pack,source.groundId);
    if(!roads&&!control.parked)throw Error('Race opponent requires a road graph');
    if(generation!==this.generation||root.world.disposed)return {dispose(){}};
    this.javaRaces.get(root)?.dispose();
    const {car,positions}=this.pairVehicle(root,source.terrain,source.collision);
    const position=new THREE.Vector3().setFromMatrixPosition(root.matrix()),yaw=new THREE.Euler().setFromRotationMatrix(root.matrix(),'YXZ').y;
    let parkedSupportReady=false,supportFaces=source.terrain.faces;
    const place=(position:THREE.Vector3,yaw:number)=>{
      car.placeAt(position,yaw);
      if(!control.parked){car.settleSpawn();return;}
      // A Java reset can arrive after the static assembly was grounded. Sleeping
      // cars never integrate gravity, so resolve support before putting them to sleep.
      let correction=-Infinity;
      const frame=car.body.matrix();
      for(const wheel of car.suspension.wheels){
        if(wheel.part.parent!==root)continue;
        const center=wheel.center.clone().applyMatrix4(frame);
        const ground=source.terrain!.placementHeight(center.x,center.z,position.y);
        if(Number.isFinite(ground)&&ground>-999)correction=Math.max(correction,ground-center.y+wheel.radius);
      }
      parkedSupportReady=Number.isFinite(correction);
      if(parkedSupportReady&&Math.abs(correction)>.001)
        car.placeAt(position.clone().add(new THREE.Vector3(0,correction,0)),yaw);
    };
    car.disableObstacle();place(position,yaw);
    if(root.savedVehicleDamage)car.restoreDamage(root.savedVehicleDamage);
    if(control.parked){car.sleepWhenResting=true;car.sleepPhysics();}
    const routes=roads&&raceRoadRoutes(roads.network);
    const plan=(start:import('../formats/trc').RoadPoint,finish:import('../formats/trc').RoadPoint)=>{
      const forward=new THREE.Vector3(0,0,-1).applyQuaternion(car.body.orientation);
      const bodies=[...(this.trafficCars??[]).filter(other=>other.active).map(other=>other.vehicle.body),
        ...[...this.javaRaces.values()].filter(other=>other.car!==car).map(other=>other.car.body)];
      if(this.trafficPeer)bodies.push(this.trafficPeer.body);
      const occupied=bodies.filter(body=>{const delta=body.position.clone().sub(car.body.position);return delta.dot(forward)>0&&delta.lengthSq()<50*50;}).map(body=>body.position.toArray());
      return routes?.query(start,finish,occupied);
    };
    const driver=control.parked?undefined:new RaceDriver(control.route??plan,car.suspension.wheels.length?Math.max(...car.suspension.wheels.map(w=>w.originalHardpoint.z))-Math.min(...car.suspension.wheels.map(w=>w.originalHardpoint.z)):2.7,root.definition.config.maxSteer??.6,control.randomize?Math.random:undefined,control.target);
    let input:DrivingInput={throttle:0,steer:0,brake:true};
    car.controlInput=dt=>input=driver?raceVehicleInput(driver,car,control.command(),dt):{throttle:0,steer:0,brake:false};
    // Placement/settling changed the assembly after showWorld created its draw
    // matrices. PanelView captures those matrices as the lamps' attachment frame:
    // synchronize them now or its skin and flares retain different spawn poses.
    this.syncWorldVisuals(root.world);
    const views=[...car.soft.values()].map(state=>({part:state.part,view:new PanelView(this.proxies.get(state.part)!,state.panel,positions(state.part),modelMatrix(state.part.matrix(),partRenderPose(state.part)),state.part.matrix())}));
    const updateViews=()=>{for(const {part,view}of views)view.update(part.matrix(),!car.soft.get(part)!.activity.deforming);};
    updateViews();
    let last:number|undefined,disposed=false,wasSleeping=car.sleeping;
    let voice:TrafficVoice|undefined,fakeRpm=850;
    if(root.world.spriteOnlyLights&&!control.parked){
      // fake_racers use the same quiet spatial engine sample as ordinary traffic.
      this.trafficAudio??=new TrafficAudio();this.trafficAudio.activate();
      void this.trafficAudio.voice(source.assets).then(ready=>{
        if(disposed||root.world.disposed){ready.dispose();return;}voice=ready;
      }).catch(error=>console.warn('Fake racer engine sound could not be loaded',error));
    }
    let publishPending=false;
    const racer={car,pause:()=>{last=undefined;voice?.setActive(false);},publish:()=>{
      if(disposed||!publishPending)return;
      publishPending=false;
      root.local.copy(car.body.matrix());this.syncWorldVisuals(root.world);updateViews();
      control.motion(car.body.position,new THREE.Euler().setFromQuaternion(car.body.orientation,'YXZ').y,car.body.velocity);
    },update:(now:number)=>{
      if(disposed)return;if(root.world.disposed||!control.active()){racer.dispose();return;}
      if(document.hidden||(this.scriptTimeScale?.()??1)<=0){voice?.setActive(false);last=undefined;return;}
      // Missing streamed ground is not a successful placement. Retry once its
      // geometry changes, without polling four terrain rays on every idle frame.
      const retrySupport=control.parked&&car.sleeping&&!parkedSupportReady&&supportFaces!==source.terrain!.faces;
      supportFaces=source.terrain!.faces;
      const placement=control.placement?.()??(retrySupport?{position:car.body.position.clone(),yaw:new THREE.Euler().setFromQuaternion(car.body.orientation,'YXZ').y,velocity:new THREE.Vector3()}:undefined);
      if(placement){place(placement.position,placement.yaw);car.body.velocity.copy(placement.velocity);if(control.parked){if(placement.velocity.lengthSq()>.01)car.wakePhysics();else car.sleepPhysics();}root.local.copy(car.body.matrix());this.syncWorldVisuals(root.world);updateViews();control.motion(control.parked?new THREE.Vector3().setFromMatrixPosition(root.local):car.body.position,placement.yaw,car.body.velocity);last=undefined;}
      // Foreground frame time belongs to the fixed clock. Clamping it makes
      // opponents slower than the player as soon as rendering drops below 20 Hz.
      const dt=(last===undefined?0:Math.max(0,(now-last)/1000))*(this.scriptTimeScale?.()??1);last=now;
      // Native fake cars have no MechanicalSystem. A parked spectator car has
      // its engine off; waking its collision body does not start that engine.
      const running=car.suspension.mechanics?.running??!control.parked;
      if(voice){
        const speed=car.body.velocity.length(),gear=Math.max(1,Math.min(5,Math.floor(speed/9)+1));
        fakeRpm+=(850+speed*290/gear+Math.abs(input.throttle)*500-fakeRpm)*(1-Math.exp(-dt*5));
        voice.setActive(running);voice.update(car.body.position,fakeRpm,input.throttle);
      }
      const lightMask=drivingLightMask(root.world.lightMask,!control.parked&&!!input.brake,car.suspension.mechanics?.gear===-1,running,this.timeOfDay());
      if(lightMask!==root.world.lightMask){root.world.lightMask=lightMask;this.syncWorldVisuals(root.world);}
      if(car.sleeping&&wasSleeping)return;
      wasSleeping=car.sleeping;
      publishPending=true;
      if(!car.sleeping)this.vehiclePhysics.submit(car,dt,{throttle:0,steer:0,brake:false});
      // Rival recordings need their own frame/detail rows, not just 10-Hz engine samples.
      car.telemetry.recordPerformanceFrame(now,{},document.hidden);
      for(const key of ['suspension','contacts','panels','panelSolve','panelSurface','other'] as const)
        this.profiler.record(`Race physics ${key} CPU`,car.timings[key]);
    },dispose:()=>{if(disposed)return;disposed=true;voice?.dispose();this.javaRaces.delete(root);this.vehiclePhysics.forget(car);car.controlInput=undefined;for(const {view}of views)view.dispose();car.dispose();}};
    this.vehiclePhysics.register(car,control.impact);this.javaRaces.set(root,racer);return racer;
  }
  async cityImpactPlayground(roots:[EnginePart,EnginePart],assets:Assets,telemetry:(text:string)=>void){
    const source=this.mapRoadSource;
    if(!source?.terrain||!source.collision)throw Error('Load the city before starting the impact playground');
    const roads=await loadMapRoads(assets,source.pack,source.groundId);
    if(!roads)throw Error('City road graph is missing');
    const scenario=roadImpactScenario(roads.network),yaw=(v:THREE.Vector3)=>Math.atan2(-v.x,-v.z);
    const supported=(p:THREE.Vector3)=>new THREE.Vector3(p.x,source.terrain!.height(p.x,p.z,p.y+2)+.8,p.z);
    const start=supported(scenario.start),target=supported(scenario.target);
    let live=true,run=0,capturing=false,started=performance.now(),captureStart=0,captureSimulationStart=0,lastHud=-Infinity;
    let firstContact:{seconds:number;simulationSeconds:number;closingKmh:number}|undefined;
    const marker=new THREE.Mesh(new THREE.ConeGeometry(.7,2,12),new THREE.MeshBasicMaterial({color:0xffae35}));
    marker.position.copy(target).add(new THREE.Vector3(0,3,0));marker.rotation.z=Math.PI;this.model.add(marker);
    const playerSession=this.drive(roots[0],()=>{},true,{terrain:source.terrain,collision:source.collision,position:target,yaw:yaw(scenario.targetDirection)},assets);
    const player=playerSession.vehicle!;
    if(!player){playerSession();marker.removeFromParent();marker.geometry.dispose();marker.material.dispose();throw Error('Player physics could not be created');}
    player.controlInput=()=>({throttle:0,steer:0,brake:true,brakeAxis:1,clutch:true});
    roots[1].local.makeRotationY(yaw(scenario.direction)).setPosition(start);
    const cleanupPlayer=()=>{live=false;playerSession();marker.removeFromParent();marker.geometry.dispose();marker.material.dispose();};
    const binding=await this.bindJavaRaceCar(roots[1],{
      active:()=>live,command:()=>`AI_race ${scenario.goal.x},${scenario.goal.y},${scenario.goal.z} ${run}`,
      route:()=>scenario.route,
      impact:closing=>{firstContact??={seconds:(performance.now()-started)/1000,simulationSeconds:player.simulationTime,closingKmh:closing*3.6};},
      motion:()=>updateHud()
    }).catch(error=>{cleanupPlayer();throw error;});
    if(!('car' in binding)||!binding.car){binding.dispose();cleanupPlayer();throw Error('Race physics binding became stale');}
    const opponent=binding.car;
    const stopCapture=()=>{if(!capturing)return;capturing=false;player.telemetry.stop('playground');opponent.telemetry.stop('playground');};
    const reset=()=>{
      stopCapture();run++;firstContact=undefined;started=performance.now();lastHud=-Infinity;
      player.placeAt(target,yaw(scenario.targetDirection));player.settleSpawn();
      opponent.placeAt(start,yaw(scenario.direction));opponent.settleSpawn();
      this.controls.target.copy(player.body.position);this.camera.position.copy(player.body.position).add(new THREE.Vector3(12,7,12));this.controls.update();
    };
    const record=()=>{
      reset();captureStart=performance.now();captureSimulationStart=player.simulationTime;capturing=true;
      for(const [role,car]of [['player',player],['opponent',opponent]] as const)
        car.telemetry.start({playground:'city_ai_impact',role,road:scenario.road,approach_metres:scenario.approachMetres,spawn:JSON.stringify(scenario.start.toArray()),target:JSON.stringify(scenario.target.toArray())});
    };
    function updateHud(){
      const now=performance.now(),captured=player.simulationTime-captureSimulationStart;
      // Slow rendering must not end the recording before the collision happens.
      if(capturing&&(captured>=20||now-captureStart>=60000))stopCapture();
      if(now-lastHud<200)return;lastHud=now;
      const timing=(car:Vehicle3D)=>Object.entries(car.timings).filter(([key])=>['suspension','contacts','panels','other'].includes(key)).map(([key,value])=>`${key} ${value.toFixed(2)}`).join(' · ');
      telemetry([
        `City AI impact · road #${scenario.road} · ${scenario.approachMetres} m approach · 120 Hz`,
        `Spawn ${scenario.start.toArray().map(v=>v.toFixed(1)).join(', ')} · nearest suitable lane to (0, 0, 0)`,
        `Opponent ${(opponent.body.velocity.length()*3.6).toFixed(1)} km/h · player ${(player.body.velocity.length()*3.6).toFixed(1)} km/h`,
        `Opponent engine ${opponent.suspension.mechanics?.running?'on':'off'} · RPM ${opponent.suspension.mechanics?.rpm.toFixed(0)} · gear ${opponent.suspension.mechanics?.gear} · distance ${opponent.body.position.distanceTo(target).toFixed(1)} m`,
        `Player CPU ms: ${timing(player)} · debt ${(player.simulationPendingSeconds*1000).toFixed(1)} ms`,
        `Opponent CPU ms: ${timing(opponent)} · debt ${(opponent.simulationPendingSeconds*1000).toFixed(1)} ms`,
        firstContact?`First impact ${firstContact.simulationSeconds.toFixed(2)} s simulated / ${firstContact.seconds.toFixed(2)} s real · closing ${firstContact.closingKmh.toFixed(1)} km/h`:'Approaching the stationary player car',
        capturing?`Recording ${Math.min(20,captured).toFixed(1)} / 20 s simulated · ${((now-captureStart)/1000).toFixed(1)} s real (60 s limit)`:'Capture stopped · Start 20 s capture resets both cars',
      ].join('\n'));
    }
    reset();
    return {reset,record,stopCapture,player,opponent,
      report:()=>{stopCapture();return JSON.stringify({scenario:'city_ai_impact',road:scenario.road,start:scenario.start.toArray(),target:scenario.target.toArray(),approachMetres:scenario.approachMetres,aiGoal:scenario.goal.toArray(),firstContact,player:player.telemetry.text(),opponent:opponent.telemetry.text()},null,2);},
      dispose:()=>{if(!live)return;live=false;stopCapture();binding.dispose();player.controlInput=undefined;playerSession();marker.removeFromParent();marker.geometry.dispose();marker.material.dispose();}
    };
  }
  vehiclePair(roots:[EnginePart,EnginePart],scenario:VehiclePairScenario,telemetry:(text:string)=>void) {
    this.stopDriving?.();
    const built=roots.map(root=>this.pairVehicle(root)),pair=new VehiclePairTest(built[0].car,built[1].car,scenario);
    this.vehiclePhysics.register(built[0].car,(speed,time)=>pair.observePhysics(time??built[0].car.simulationTime,speed));this.vehiclePhysics.register(built[1].car);
    const barrier=scenario==='rear-chain'?new THREE.Mesh(new THREE.BoxGeometry(...pair.barrier.getSize(new THREE.Vector3()).toArray()),new THREE.MeshStandardMaterial({color:0xe7a44d,roughness:.8})):undefined;
    if(barrier){barrier.position.copy(pair.barrier.getCenter(new THREE.Vector3()));this.model.add(barrier);}
    const views:{view:PanelView;part:EnginePart;car:Vehicle3D}[]=[],soft=new Set<EnginePart>();
    for(const {car,positions} of built)for(const state of car.soft.values()){
      soft.add(state.part);views.push({view:new PanelView(this.proxies.get(state.part)!,state.panel,positions(state.part),modelMatrix(state.part.matrix(),partRenderPose(state.part)),state.part.matrix()),part:state.part,car});
    }
    this.ground.visible=true;this.grid.visible=false;this.driveGrid.visible=true;
    this.model.position.set(0,0,0);this.model.scale.setScalar(1);this.controls.enabled=true;
    this.controls.target.set(0,.8,scenario==='rear-chain'?14:0);this.camera.position.set(scenario==='rear-chain'?23:13,scenario==='rear-chain'?28:12,scenario==='rear-chain'?54:16);this.controls.update();
    let last:number|undefined,paused=false,slow=false,stopped=false,lastText=-Infinity;
    this.frame=now=>{
      const dt=last===undefined||document.hidden?0:Math.max(0,(now-last)/1000);last=document.hidden?undefined:now;
      if(!paused)for(const {car}of built)this.vehiclePhysics.submit(car,dt*(slow?.25:1),{throttle:0,steer:0,brake:false});pair.observePhysics(built[0].car.simulationTime);
      this.syncWorld(soft);
      for(const {view,part,car} of views)view.update(part.matrix(),!car.soft.get(part)!.activity.deforming);
      if(now-lastText>150){
        lastText=now;telemetry([
          scenario==='offset'?'Two cars · 50% overlap · 50 km/h each (100 km/h closing)':scenario==='side'?'Side impact · A: 50 km/h · B: stationary':'Chain impact · A: 50 km/h · B: 100 km/h · start together, 27.8 m gap',
          `Time ${pair.time.toFixed(2)} s · shared physics ${DRIVING_PHYSICS_HZ} Hz · contacts ${pair.contacts}${paused?' · PAUSED':''}${slow?' · ×0.25':''}`,
          `A ${(pair.a.velocity().length()*3.6).toFixed(1)} km/h · body ${(pair.a.osdDamageCondition*100).toFixed(0)}%`,
          `B ${(pair.b.velocity().length()*3.6).toFixed(1)} km/h · body ${(pair.b.osdDamageCondition*100).toFixed(0)}%`,
          pair.firstImpact?`First contact: ${(pair.firstImpact.closing*3.6).toFixed(1)} km/h closing`:'Approaching',
          ...(scenario==='rear-chain'?[pair.rearImpact?`Rear hit at ${pair.rearImpact.time.toFixed(2)} s · B ${(pair.rearImpact.speed*3.6).toFixed(1)} km/h`:pair.obstacleImpact?'A hit the barrier · B approaching':'Both cars approaching the barrier']:[]),
        ].join('\n'));
      }
    };
    const stop=()=>{if(stopped)return;stopped=true;this.frame=undefined;this.stopDriving=undefined;for(const {car}of built){this.vehiclePhysics.forget(car);car.dispose();}for(const {view} of views)view.dispose();if(barrier){barrier.removeFromParent();barrier.geometry.dispose();(barrier.material as THREE.Material).dispose();}this.driveGrid.visible=false;};
    this.stopDriving=stop;
    return Object.assign(stop,{reset:()=>{pair.reset();last=undefined;lastText=-Infinity;},pause:(value:boolean)=>{paused=value;last=undefined;},slowMotion:(value:boolean)=>{slow=value;},
      wireframe:(value:boolean)=>views.forEach(({view})=>view.wireframe(value)),chassisCrumple:(value:number)=>built.forEach(({car})=>car.setChassisCrumple(value)),pair});
  }
  drive(root: EnginePart, telemetry: (text: string) => void, withCrash = false, track?: { terrain: MapTerrain; collision: MapCollision; position: THREE.Vector3; yaw: number }, assets?: Assets, audioVolumes?: { getVolume(channel: number): number }, java?: { persist?(): void; active?(): boolean; blocked?():boolean; sample(): DrivingInput; timeOfDay?(): number; cameraMode(): number; cameraIndex?(): number; cameraDistance?(): number; mouseButton?(pressed: boolean): void; mouseMotion?(dx: number, dy: number): void; cameraLook?(): { x: number; y: number }; instruments?(speedKmh: number, rpm: number, gear: number, damageCondition?: number, engineCondition?: number, transmissionCondition?: number): void; motion?(position: THREE.Vector3, yaw: number, velocity: THREE.Vector3): void; placement?(): { position: THREE.Vector3; yaw: number } | undefined }) {
    this.stopDriving?.();
    const original = [...root.world.parts.values()].map(part => ({ part, local: part.local.clone() }));
    const keys = new Set<string>(), canvas = this.renderer.domElement;
    let crash: CarCrashDemo | undefined, obstacle: THREE.Mesh | undefined, ramp: THREE.Mesh | undefined;
    const panelViews: PanelView[] = [], softParts = new Set<EnginePart>();
    const panelParts = new Map<PanelView, EnginePart>();
    const vehicleBounds = new Map<EnginePart, THREE.Box3Helper>();
    const chassisBounds = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1,1,1)),new THREE.LineBasicMaterial({color:0x40ff80,depthTest:false}));
    chassisBounds.visible=false;chassisBounds.matrixAutoUpdate=false;chassisBounds.renderOrder=21;this.scene.add(chassisBounds);
    const chassisCenter=new THREE.Vector3(),chassisSize=new THREE.Vector3(),chassisLocal=new THREE.Matrix4();
    for (const part of root.world.parts.values()) {
      const proxy = this.proxies.get(part);
      if (!proxy || !part.definition.model) continue;
      const helper = new THREE.Box3Helper(new THREE.Box3(), part.definition.mechanics ? 0x77d8ff : 0xffcf70);
      helper.visible = false; helper.renderOrder = 20; this.scene.add(helper); vehicleBounds.set(part, helper);
    }
    for (const part of root.world.parts.values()) { const group=this.proxies.get(part); if(group)restoreReferenceGeometry(group); }
    const localPositions = (part: EnginePart) => {
      const group = this.proxies.get(part); if (!group) throw new Error(`No render proxy for ${part.definition.alias}`);
      const transform = modelMatrix(new THREE.Matrix4(), part.definition.config.renderPose && poseMatrix(part.definition.config.renderPose));
      return group.children.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh).map(mesh => {
        const attribute = mesh.geometry.getAttribute('position'), out: number[] = [];
        for (let i = 0; i < attribute.count; i++) out.push(...new THREE.Vector3().fromBufferAttribute(attribute, i).applyMatrix4(transform).toArray()); return out;
      });
    };
    if (withCrash) {
      const hood = [...root.world.parts.values()].find(p => p.parent === root
        && (/(?:^|[\\/])hood(?:\.cfg|[_-])/i.test(p.definition.cfgPath)
          || /(?:^|[_-])hood(?:$|[_-])/i.test(p.definition.alias))) ?? root;
      const samples = localPositions(hood), bounds = new THREE.Box3();
      for (const positions of localPositions(root)) for (let i = 0; i < positions.length; i += 3) bounds.expandByPoint(new THREE.Vector3().fromArray(positions, i));
      crash = new Vehicle3D(root, hood, samples.flat(), bounds, track?.terrain, track?.collision,DRIVING_PHYSICS_HZ);
      if(crash instanceof Vehicle3D)crash.suspension.helping=this.drivingHelping;
      if(crash instanceof Vehicle3D&&crash.suspension.mechanics)crash.suspension.mechanics.helping=this.drivingHelping;
      const triangles: number[] = [], inverseRoot = root.matrix().invert();
      for (const part of root.world.parts.values()) {
        if ((part === hood && hood !== root) || !part.definition.model) continue;
        const type = part.parent?.definition.config.slots.find(s => s.id === part.parentSlot)?.type;
        if (type === 11) continue;
        if (type !== undefined && type >= 101 && type <= 104) { (crash as Vehicle3D).register(part, localPositions(part).flat(), []); continue; }
        if (type !== undefined && type > 104 && type < 200) continue;
        const physical = this.collisionMeshes.get(part) ?? [], collision = partContactTriangles(part.definition,physical,localPositions(part).flat());
        (crash as Vehicle3D).register(part, localPositions(part).flat(), collision);
        if (!part.definition.mechanics) {
          const physicalFrame = inverseRoot.clone().multiply(part.matrix());
          for (let i = 0; i < collision.length; i += 3) triangles.push(...new THREE.Vector3().fromArray(collision, i).applyMatrix4(physicalFrame).toArray());
        }
      }
      crash.setBodyTriangles(triangles);
      if (track && crash instanceof Vehicle3D) { crash.disableObstacle(); crash.placeAt(track.position, track.yaw); crash.settleSpawn(); }
      if (crash instanceof Vehicle3D && root.savedVehicleDamage) crash.restoreDamage(root.savedVehicleDamage);
      for (const s of (crash as Vehicle3D).soft.values()) { softParts.add(s.part); const view = new PanelView(this.proxies.get(s.part)!, s.panel, localPositions(s.part),modelMatrix(s.part.matrix(),partRenderPose(s.part)),s.part.matrix()); panelViews.push(view); panelParts.set(view, s.part); }
      const rampGeometry = new THREE.BufferGeometry();
      rampGeometry.setAttribute('position', new THREE.Float32BufferAttribute([-1.8, 0, -4, 1.8, 0, -4, 1.8, 1.12, -8, -1.8, 0, -4, 1.8, 1.12, -8, -1.8, 1.12, -8], 3)); rampGeometry.computeVertexNormals();
      ramp = new THREE.Mesh(rampGeometry, new THREE.MeshStandardMaterial({ color: 0x668d9d, side: THREE.DoubleSide })); ramp.visible = false; if (!track) this.model.add(ramp);
      const box = crash.obstacle, size = new THREE.Vector3(...box.max).sub(new THREE.Vector3(...box.min));
      obstacle = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), new THREE.MeshStandardMaterial({ color: 0xe7a44d, roughness: 0.8 }));
      obstacle.position.copy(new THREE.Vector3(...box.min).add(new THREE.Vector3(...box.max)).multiplyScalar(0.5)); if (!track) this.model.add(obstacle);
    }
    if(crash instanceof Vehicle3D)this.vehiclePhysics.register(crash);
    this.trafficPeer=crash instanceof Vehicle3D?crash:undefined;
    const demo = crash?.driving ?? new DrivingDemo(root);
    this.renderRecorder=crash instanceof Vehicle3D?crash.telemetry:undefined;
    if(crash instanceof Vehicle3D)crash.telemetry.setViewSource(()=>{
      const capture=(camera:THREE.PerspectiveCamera):RouteCamera=>({position:camera.position.toArray(),rotation:camera.quaternion.toArray(),fov:camera.fov,near:camera.near,far:camera.far,unlimitedFar:camera===this.camera?this.normalCameraFar:undefined});
      return {primary:capture(this.camera),observer:this.inspection.enabled?capture(this.inspection.camera):undefined,focus:(this.mapStreamFocus??this.camera.position).toArray()};
    });
    // World objects follow the player, not the view. A cockpit or orbit camera
    // can be far enough from the car to make streaming appear stuck in one area.
    this.mapStreamFocus = demo.position;
    const tireEffects = crash instanceof Vehicle3D ? new TireEffects() : undefined;
    const sparks = crash instanceof Vehicle3D ? new CollisionSparks() : undefined;
    if (sparks) this.scene.add(sparks.group);
    let sparkVersion = -1;
    const vehicleAudio = crash instanceof Vehicle3D && assets ? new VehicleAudio(assets, crash, audioVolumes) : undefined;
    if (tireEffects) this.scene.add(tireEffects.group);
    let last: number | undefined, lastHud = -Infinity, stopped = false, timeScale = 1, paused = false;
    if (tireEffects && assets) void (async () => {
      const grassPath = 'particles/textures/skidmarks/sliding/grass.png';
      const looseGround = await this.texture(await assets.read(grassPath), grassPath);
      if (stopped) looseGround.dispose();
      else tireEffects.setLooseGroundTexture(looseGround);
    })().catch(() => { /* Procedural fallback remains available when particle assets are absent. */ });
    let frameMs = 1000 / 60, backlogTicks = 0;
    const reportTelemetry = telemetry;
    telemetry = text => reportTelemetry(text + (crash instanceof Vehicle3D ? `\nChassis ${Math.round(root.condition * 100)}% · supports ${crash.suspension.wheels.map((w, i) => Math.round(Math.min(w.mountCondition, crash.suspension.mechanics?.support(i) ?? 1) * 100)).join('/')}%${crash.suspension.mechanics ? `\nEngine ${crash.suspension.mechanics.running ? `${Math.round(crash.suspension.mechanics.power * 100)}%` : crash.suspension.mechanics.starting ? 'STARTER' : 'STALLED · throttle / I to start'} · ${Math.round(crash.suspension.mechanics.rpm)} rpm · gear ${crash.suspension.mechanics.gear < 0 ? 'R' : crash.suspension.mechanics.gear || 'N'} (${crash.suspension.mechanics.manual ? 'manual' : 'automatic'}) · boost ${crash.suspension.mechanics.boost.toFixed(2)} bar · slip ${Math.round(Math.max(...crash.suspension.wheels.map(w => Math.abs(w.slip))) * 100)}%` : ''}\n${Math.round(1000 / frameMs)} fps · active deformation: ${[...crash.soft.values()].filter(s => s.activity.deforming).length}/${crash.soft.size}${track && this.mapStream ? ` · nearby objects: ${this.mapStream.active}/${this.mapStream.total}` : ''}${backlogTicks ? ` · lag ${Math.round(backlogTicks * crash.clock.dt * 1000)} ms` : ''}` : ''));
    const relevant = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyN', 'KeyI', 'KeyB', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyR']);
    const down = (event: KeyboardEvent) => {
      if (java) return;
      if (!relevant.has(event.code)) return;
      event.preventDefault(); vehicleAudio?.activate(); keys.add(event.code);
      if (event.code === 'KeyR' && !event.repeat) { if (crash) crash.reset(); else demo.reset(); tireEffects?.reset(); sparks?.reset(); keys.clear(); }
    };
    const up = (event: KeyboardEvent) => { keys.delete(event.code); };
    let mousePointer: number | undefined, mouseX = 0, mouseY = 0, orbitYaw = 0, orbitPitch = 0, cameraZoom = 1;
    // Touch screens: two fingers on the canvas orbit the chase camera, a pinch zooms it.
    const fingers = new TwoFingerCamera();
    const releaseMouse = () => {
      if (mousePointer === undefined) return;
      const pointer = mousePointer; mousePointer = undefined;
      java?.mouseButton?.(false);
      if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    };
    const pointerDown = (event: PointerEvent) => {
      if (java && event.pointerType === 'touch') {
        fingers.down(event.pointerId, event.clientX, event.clientY);
        if (fingers.active) event.preventDefault();
        return;
      }
      if (!java || event.button !== 2) return;
      event.preventDefault();
      releaseMouse();
      mousePointer = event.pointerId; mouseX = event.clientX; mouseY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
      java.mouseButton?.(true);
    };
    const pointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') {
        const gesture = fingers.move(event.pointerId, event.clientX, event.clientY);
        if (!gesture) return;
        event.preventDefault();
        orbitYaw += gesture.yaw;
        orbitPitch = THREE.MathUtils.clamp(orbitPitch + gesture.pitch, -1.1, 1.1);
        cameraZoom = clampZoom(cameraZoom * gesture.zoom);
        return;
      }
      if (mousePointer !== event.pointerId) return;
      if (!(event.buttons & 2)) { releaseMouse(); return; }
      java?.mouseMotion?.(event.clientX - mouseX, event.clientY - mouseY);
      mouseX = event.clientX; mouseY = event.clientY;
    };
    const pointerUp = (event: PointerEvent) => { if (event.pointerType === 'touch') fingers.up(event.pointerId); if (mousePointer === event.pointerId) releaseMouse(); };
    const contextMenu = (event: MouseEvent) => { if (java) event.preventDefault(); };
    // The original follow camera zooms with the mouse wheel inside its `dist` range; the Java
    // cursor is not camera-controlled while driving, so the wheel scales the chase distance here,
    // like a pinch on touch screens.
    const wheel = (event: WheelEvent) => {
      if (!java || !event.deltaY) return;
      event.preventDefault();
      cameraZoom = clampZoom(cameraZoom * (event.deltaY > 0 ? 1.12 : 1 / 1.12));
    };
    const release = () => { keys.clear(); last = undefined; releaseMouse(); fingers.clear(); };
    const visibility = () => { release(); vehicleAudio?.suspend(document.hidden); };
    const focus = () => { vehicleAudio?.activate(); canvas.focus({ preventScroll: true }); };
    const touchAction = canvas.style.touchAction; if (java) canvas.style.touchAction = 'none';
    canvas.tabIndex = 0; canvas.setAttribute('aria-label', 'Vehicle controls'); canvas.addEventListener('keydown', down); canvas.addEventListener('blur', release); canvas.addEventListener('pointerdown', focus);
    canvas.addEventListener('pointerdown', pointerDown); canvas.addEventListener('pointermove', pointerMove);
    canvas.addEventListener('pointerup', pointerUp); canvas.addEventListener('pointercancel', pointerUp);
    canvas.addEventListener('lostpointercapture', pointerUp); canvas.addEventListener('contextmenu', contextMenu); canvas.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('keyup', up); window.addEventListener('blur', release); document.addEventListener('visibilitychange', visibility);
    this.ground.visible = !track; this.grid.visible = false; this.driveGrid.visible = !track;
    this.model.position.set(0, 0, 0); this.model.scale.setScalar(1); this.syncWorld(softParts);
    const followed = demo.position.clone();
    const followCamera = new FollowCamera();
    const inertialCamera = new InertialCamera();
    const pathChaseCamera = new PathChaseCamera();
    let lastInertialCamera = this.inertialCameraEnabled;
    let cameraWasInternal = false;
    let previousCameraMode: number | undefined;
    this.controls.target.copy(followed).add(new THREE.Vector3(0, 0.2, 0));
    this.camera.position.copy(this.controls.target).add(withCrash ? new THREE.Vector3(7, 4, -3) : new THREE.Vector3(5, 3, 7)); this.controls.update();
    if (java) this.controls.enabled = false;
    this.drivingTimeOfDay = java?.timeOfDay;
    this.frame = now => {
      // State changes happen between scene polls. Never read Track-only fields
      // or advance its old physics once Java has returned to a menu.
      if (java?.active && !java.active()) { stop(); return; }
      if (document.hidden || java?.blocked?.()) { last = undefined; return; }
      // Long wall-clock pauses pause this local demo; no catch-up burst after tab switching.
      const firstFrame = last === undefined;
      const elapsed = last === undefined ? 0 : Math.max(0, (now - last) / 1000);
      // Preserve foreground elapsed time; the fixed clock retains debt above its tick budget.
      const seconds = paused ? 0 : crash instanceof Vehicle3D ? elapsed : Math.min(elapsed, 0.1); last = now;
      if (elapsed > 0 && !paused) frameMs += (elapsed * 1000 - frameMs) * 0.1;
      // Java scripts reposition the player's car (e.g. City.startNightRace puts it on the start line).
      const placement = crash instanceof Vehicle3D ? java?.placement?.() : undefined;
      if (placement && crash instanceof Vehicle3D) { crash.placeAt(placement.position, placement.yaw); crash.settleSpawn(); }
      const javaInput=java?.sample();
      let input = this.playerTrafficDriver?.input ?? javaInput ?? keyboardDrivingInput(keys);
      if(javaInput?.transmissionLocked)input={...input,...javaInput};
      if (crash) { if (!paused) backlogTicks = this.profiler.measure('Player physics advance CPU',()=>crash instanceof Vehicle3D?this.vehiclePhysics.submit(crash,seconds*timeScale,input):crash!.advance(seconds*timeScale,input)).backlogTicks; this.profiler.measure('Vehicle render geometry CPU',()=>{ for (const view of panelViews) { const part = panelParts.get(view)!; view.update(part.matrix(), crash instanceof Vehicle3D && !crash.soft.get(part)!.activity.deforming); } }); if (crash instanceof Vehicle3D) { if (ramp) ramp.visible = crash.terrain.ramp; if (obstacle) obstacle.position.copy(new THREE.Vector3(...crash.obstacle.min).add(new THREE.Vector3(...crash.obstacle.max)).multiplyScalar(0.5)); tireEffects?.update(seconds * timeScale, crash.suspension.wheels, crash.velocity().length());
          // Each physics frame's contacts throw sparks once, however often the frame is drawn.
          if (sparks && crash.advanceVersion !== sparkVersion) { sparkVersion = crash.advanceVersion; sparks.emit(crash.sparkCues, paused ? 0 : seconds * timeScale); }
          const terrain = crash.terrain; sparks?.update(paused ? 0 : seconds * timeScale, (x, z, y) => terrain.height(x, z, y)); } } else demo.advance(seconds, input);
      if(this.playerTrafficDriver&&!javaInput?.transmissionLocked)input=this.playerTrafficDriver.input;
      if (crash instanceof Vehicle3D && !paused) {
        for (const name of ['suspension', 'contacts', 'panels', 'other'] as const)
          this.profiler.record(`Physics ${name}`, crash.timings[name]);
        for (const [key, title] of [['panelSolve', 'Panel solve + contacts'], ['panelSurface', 'Body collision mesh'], ['panelSleep', 'Panel sleep checks']] as const)
          this.profiler.record(title, crash.timings[key]);
        if(crash.telemetry.status.recording)for(const [key,title] of [['panelConstraints','XPBD constraints CPU'],['panelContacts','Panel contacts CPU'],['panelUpload','WASM input upload CPU'],['panelIntegration','Panel integration + finalize CPU'],['looseContacts','Loose body contacts CPU']] as const)this.profiler.record(title,crash.timings[key]);
        const backends = new Set([...crash.soft.values()].map(part => part.panel.backend === 'wasm' ? 'C++/WASM' : 'TypeScript'));
        const loose = [...crash.soft.values()].filter(part => !part.root && !part.part.parent);
        this.physicsWork = `Physics rate: ${crash.physicsFrequency} Hz · step ${(crash.physicsDt*1000).toFixed(3)} ms · ${crash.panelSolver==='ror'?'RoR beams / max 0.5 ms':'XPBD iterations '+XPBD_ITERATIONS}\nPhysics clock: ${crash.simulationTime.toFixed(3)} s / target ${crash.simulationTargetSeconds.toFixed(3)} s · pending ${(crash.simulationPendingSeconds*1000).toFixed(1)} ms · budget ${crash.maxPhysicsSteps} ticks\nPhysics ticks ${crash.timings.ticks} · active panel steps ${crash.timings.activePanels} · body refits ${crash.timings.surfaceUpdates}\nPhysics execution: ${this.vehiclePhysics.backend} · shared world ${this.vehiclePhysics.workMs.toFixed(1)} ms\nSoft-body solver: ${[...backends].join(' + ')} · sleeping debris ${loose.filter(part => part.activity.resting).length}/${loose.length}`;
      }
      const timeOfDay = this.timeOfDay();
      root.world.lightMask = drivingLightMask(root.world.lightMask, input.brake,
        crash instanceof Vehicle3D && crash.suspension.mechanics?.gear === -1,
        crash instanceof Vehicle3D && !!crash.suspension.mechanics?.running,
        timeOfDay);
      this.profiler.measure('Vehicle world sync CPU',()=>this.syncWorld(softParts));
      this.carryVehicleRenders();
      const carried = this.renderCarriers.get(root.world)?.matrix;
      if(chassisBounds.visible && crash instanceof Vehicle3D){
        crash.body.bounds.getCenter(chassisCenter);crash.body.bounds.getSize(chassisSize);
        chassisLocal.makeScale(chassisSize.x,chassisSize.y,chassisSize.z).setPosition(chassisCenter);
        chassisBounds.matrix.copy(crash.body.matrix()).multiply(chassisLocal);chassisBounds.updateMatrixWorld(true);
      }
      for (const [part, helper] of vehicleBounds) {
        if (!helper.visible) continue;
        const proxy = this.proxies.get(part);
        if (proxy) { partGeometryBounds(proxy, helper.box); helper.updateMatrixWorld(true); }
      }
      if (java) {
        if (lastInertialCamera !== this.inertialCameraEnabled) {
          followCamera.reset(); inertialCamera.reset(); lastInertialCamera = this.inertialCameraEnabled;
        }
        const mode = java.cameraMode(), yaw = crash instanceof Vehicle3D
          ? new THREE.Euler().setFromQuaternion(crash.body.orientation, 'YXZ').y : demo.yaw;
        if(mode!==previousCameraMode){followCamera.reset();inertialCamera.reset();pathChaseCamera.reset();previousCameraMode=mode;}
        const internalPose = mode === 5 ? root.definition.config.cameras[java.cameraIndex?.() ?? 0] : undefined;
        this.driverCameraChassis=internalPose?root:undefined;
        if (internalPose) {
          cameraWasInternal = true;
          followCamera.reset();
          inertialCamera.reset();
          const frame = root.matrix().multiply(poseMatrix(internalPose));
          if (carried) frame.premultiply(carried);
          frame.decompose(this.camera.position, this.camera.quaternion, new THREE.Vector3());
          this.controls.target.copy(this.camera.position).add(new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion));
          // CFG camera's optional value is a game-specific zoom parameter, not
          // a Three.js field-of-view in degrees. Keep the renderer's normal FOV.
          const fieldOfView = 42;
          if (this.camera.near !== 0.03 || this.camera.fov !== fieldOfView) {
            this.camera.near = 0.03;
            this.camera.fov = fieldOfView;
            this.camera.updateProjectionMatrix();
          }
        } else {
          if (this.camera.near !== 0.01 || this.camera.fov !== 42) {
            this.camera.near = 0.01;
            this.camera.fov = 42;
            this.camera.updateProjectionMatrix();
          }
          const distance = java.cameraDistance?.() ?? 7;
          const offset = mode === 4 ? new THREE.Vector3(0, 3, -11)
            : mode === 3 ? new THREE.Vector3(0, 3.5, 12)
            : new THREE.Vector3(0, 2.5, distance);
          const look = java.cameraLook?.();
          if (look && mode !== 5) {
            orbitYaw += look.x * 0.3;
            orbitPitch = THREE.MathUtils.clamp(orbitPitch - look.y * 0.3, -1.1, 1.1);
            const relative = offset.sub(new THREE.Vector3(0, 1.1, 0));
            const radius = relative.length() * cameraZoom;
            const elevation = THREE.MathUtils.clamp(Math.atan2(relative.y, Math.hypot(relative.x, relative.z)) + orbitPitch, -1.35, 1.35);
            const azimuth = Math.atan2(relative.x, relative.z) + orbitYaw;
            relative.set(radius * Math.cos(elevation) * Math.sin(azimuth), radius * Math.sin(elevation), radius * Math.cos(elevation) * Math.cos(azimuth));
            offset.add(new THREE.Vector3(0, 1.1, 0));
          }
          offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
          const target = demo.position.clone();
          if (carried) target.applyMatrix4(carried);
          target.y += 1.1;
          offset.y -= 1.1;
          if(mode===3)
            pathChaseCamera.update(this.camera.position,this.controls.target,target,offset,seconds,firstFrame||cameraWasInternal);
          else if (this.inertialCameraEnabled)
            inertialCamera.update(this.camera.position, this.controls.target, target, offset, seconds, 5, firstFrame || cameraWasInternal);
          else followCamera.update(this.camera.position, this.controls.target, target, offset, seconds, mode === 1 ? 5 : 9, firstFrame);
          // An orbit pitched down (more so zoomed out) would sink the camera under the road, where
          // the one-sided body vanishes and only the driver and pedals are left in view.
          const terrain = crash instanceof Vehicle3D ? crash.terrain : track?.terrain;
          if (terrain) {
            const floor = terrain.height(this.camera.position.x, this.camera.position.z, target.y) + 0.3;
            if (floor > -999 && this.camera.position.y < floor) this.camera.position.y = floor;
          }
          cameraWasInternal = false;
          this.camera.lookAt(this.controls.target);
        }
      } else {
        const delta = demo.position.clone().sub(followed); this.camera.position.add(delta); this.controls.target.add(delta);
      }
      followed.copy(demo.position);
      if(crash instanceof Vehicle3D)crash.telemetry.recordView();
      if (java) java.motion?.(demo.position, crash instanceof Vehicle3D
        ? new THREE.Euler().setFromQuaternion(crash.body.orientation, 'YXZ').y : demo.yaw,
      crash ? crash.velocity() : new THREE.Vector3());
      vehicleAudio?.update(this.camera, input.throttle, paused);
      if (java) java.instruments?.(Math.round(crash ? crash.velocity().length() * 3.6 : Math.abs(demo.speed) * 3.6),
        crash instanceof Vehicle3D ? crash.suspension.mechanics?.rpm ?? 0 : 0,
        crash instanceof Vehicle3D ? crash.suspension.mechanics?.gear ?? 0 : 0,
        crash instanceof Vehicle3D ? crash.osdDamageCondition : 1,
        crash instanceof Vehicle3D ? crash.suspension.mechanics?.block?.condition ?? 1 : 1,
        crash instanceof Vehicle3D ? transmissionCondition(crash.suspension.mechanics?.transmission) : 1);
      if (now - lastHud > 100) {
        const intact = crash?.panel.mounts.filter(m => !m.broken).length;
        const up = crash instanceof Vehicle3D ? new THREE.Vector3(0, 1, 0).applyQuaternion(crash.body.orientation).y : 1;
        telemetry(`${Math.round(crash ? crash.velocity().length() * 3.6 : Math.abs(demo.speed) * 3.6)} km/h${crash instanceof Vehicle3D ? ` · supported wheels ${crash.suspension.wheels.filter(w => w.contact).length}/4\nHood: ${crash.hood.parent ? 'attached' : 'detached'} · mounts ${intact}/${crash.panel.mounts.length} · stops ${crash.panel.supports.length}\nDented panels: ${[...crash.soft.values()].filter(s => s.panel.plasticBeams > 0).length} · detached parts: ${[...crash.soft.keys(), ...crash.rigid.keys()].filter(p => p !== root && !p.parent).length}\nChassis: ${up < -0.5 ? 'upside down' : up < 0.5 ? 'on its side' : crash.suspension.wheels.every(w => !w.contact) ? 'airborne' : 'on wheels'}` : crash ? ` · impact ${Math.round(crash.impactSpeed * 3.6)} km/h\nHood: ${crash.hood.parent ? 'attached' : 'separate part'}` : ` · ${demo.speed < -0.1 ? 'reverse' : 'forward'}`}`); lastHud = now;
      }
    };
    const stop = () => {
      if (stopped) return; stopped = true;
      if(this.driverCameraChassis===root)this.driverCameraChassis=undefined;
      java?.persist?.();
      if (this.mapStreamFocus === demo.position) this.mapStreamFocus = undefined;
      this.frame = undefined; this.stopDriving = undefined; this.drivingTimeOfDay = undefined;
      if(this.trafficPeer===crash){void this.setPlayerTrafficEnabled(false);this.trafficPeer=undefined;}
      if(crash instanceof Vehicle3D&&this.renderRecorder===crash.telemetry)this.renderRecorder=undefined;
      releaseMouse();
      canvas.removeEventListener('keydown', down); canvas.removeEventListener('blur', release); canvas.removeEventListener('pointerdown', focus);
      canvas.removeEventListener('pointerdown', pointerDown); canvas.removeEventListener('pointermove', pointerMove);
      canvas.removeEventListener('pointerup', pointerUp); canvas.removeEventListener('pointercancel', pointerUp);
      canvas.removeEventListener('lostpointercapture', pointerUp); canvas.removeEventListener('contextmenu', contextMenu); canvas.removeEventListener('wheel', wheel);
      window.removeEventListener('keyup', up); window.removeEventListener('blur', release); document.removeEventListener('visibilitychange', visibility);
      canvas.removeAttribute('tabindex'); canvas.removeAttribute('aria-label'); keys.clear(); fingers.clear(); canvas.style.touchAction = touchAction;
      if (java) this.controls.enabled = true;
      for (const [part, visible] of bodyPartVisibility) { const proxy = this.proxies.get(part); if (proxy) proxy.visible = visible; }
      root.world.lightMask &= ~7;
      panelViews.forEach(v => v.dispose()); tireEffects?.dispose(); sparks?.dispose(); vehicleAudio?.dispose(); if(crash instanceof Vehicle3D)this.vehiclePhysics.forget(crash);this.carryVehicleRenders();crash?.dispose();
      chassisBounds.removeFromParent();chassisBounds.geometry.dispose();chassisBounds.material.dispose();
      for (const helper of vehicleBounds.values()) { helper.removeFromParent(); helper.geometry.dispose(); (helper.material as THREE.Material).dispose(); }
      if (obstacle) { obstacle.removeFromParent(); obstacle.geometry.dispose(); (obstacle.material as THREE.Material).dispose(); }
      if (ramp) { ramp.removeFromParent(); ramp.geometry.dispose(); (ramp.material as THREE.Material).dispose(); }
      if (!track) for (const { part, local } of original) part.local.copy(local);
      this.ground.visible = false; this.grid.visible = !track; this.driveGrid.visible = false; this.syncWorld();
      if (track) { this.controls.target.copy(track.position); this.camera.position.copy(track.position).add(new THREE.Vector3(12, 7, 12)); this.controls.update(); }
      else this.fit();
    };
    this.stopDriving = stop; focus();
    const breakPart = (part?: EnginePart) => { if (crash instanceof Vehicle3D && part) { part.condition = 0; this.vehiclePhysics.submit(crash,crash.physicsDt, { throttle: 0, steer: 0, brake: false }); last = undefined; focus(); } };
    // In body-shell mode retain only mechanical parts and assemblies mounted in wheel slots.
    const bodyPartVisibility = new Map([...this.proxies].map(([part, proxy]) => [part, proxy.visible] as const));
    const skeletonParts = new Set<EnginePart>();
    for (const part of root.world.parts.values()) {
      const slotType = part.parent?.definition.config.slots.find(s => s.id === part.parentSlot)?.type;
      if (part.definition.mechanics || slotType !== undefined && slotType >= 101 && slotType < 200) skeletonParts.add(part);
    }
    const setBodyShellVisible = (visible: boolean) => {
      for (const part of bodyPartVisibility.keys()) {
        const proxy = this.proxies.get(part);
        if (proxy) proxy.visible = visible || skeletonParts.has(part);
      }
    };
    const teleport = (position: THREE.Vector3, yaw = 0) => {
      if (crash instanceof Vehicle3D) crash.placeAt(position, yaw);
      else { demo.position.copy(position); demo.yaw = yaw; demo.speed = 0; demo.sync(); }
      tireEffects?.reset(); keys.clear(); last = undefined; followed.copy(position);
      this.controls.target.copy(position).add(new THREE.Vector3(0, 1.1, 0));
      this.camera.position.copy(position).add(new THREE.Vector3(0, 3, 9).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw));
      this.camera.lookAt(this.controls.target); this.controls.update();
      java?.motion?.(position, yaw, new THREE.Vector3()); focus();
    };
    return Object.assign(stop, { vehicle: crash instanceof Vehicle3D ? crash : undefined, telemetry: crash instanceof Vehicle3D ? crash.telemetry : undefined, telemetryContext: () => ({ map_pack: this.mapPackPath ?? 'test_area', environment_map:this.environmentPath??'', graphics_settings: this.graphicsDebugLines().join(' | ') }), focusControls: focus, teleport, rear: () => { if (crash instanceof Vehicle3D) crash.rearCrash(); tireEffects?.reset(); keys.clear(); last = undefined; focus(); }, launch: (speed: number) => { crash?.reset(speed); tireEffects?.reset(); keys.clear(); last = undefined; focus(); }, chassisCrumple: (value: number) => { if (crash instanceof Vehicle3D) crash.setChassisCrumple(value); }, tireModel: (value: import('../engine/tire-model').TireModelSettings) => { if (crash instanceof Vehicle3D) crash.suspension.tireModel = structuredClone(value); }, engineTuning: (idle: number, redline: number) => { if (crash instanceof Vehicle3D) crash.suspension.mechanics?.setTuning(idle, redline); }, jump: () => { if (crash instanceof Vehicle3D) crash.jump(); tireEffects?.reset(); keys.clear(); last = undefined; focus(); }, roll: () => { if (crash instanceof Vehicle3D) crash.roll(); tireEffects?.reset(); keys.clear(); last = undefined; focus(); }, drop: () => { crash?.dropOnRoof(); tireEffects?.reset(); keys.clear(); last = undefined; focus(); }, breakEngine: () => breakPart(crash instanceof Vehicle3D ? crash.suspension.mechanics?.block : undefined), breakStrut: () => breakPart(crash instanceof Vehicle3D ? crash.suspension.mechanics?.corners[0].strut : undefined), wireframe: (value: boolean) => panelViews.forEach(v => v.wireframe(value)), vehicleFrames: (value: boolean) => { chassisBounds.visible=value;vehicleBounds.forEach(helper => { helper.visible = value; }); }, bodyVisible: setBodyShellVisible, diagnostics: () => ({ position: { x: demo.position.x, y: demo.position.y, z: demo.position.z }, speedKmh: Math.round(crash ? crash.velocity().length() * 3.6 : Math.abs(demo.speed) * 3.6), rpm: crash instanceof Vehicle3D ? Math.round(crash.suspension.mechanics?.rpm ?? 0) : 0, gear: crash instanceof Vehicle3D ? crash.suspension.mechanics?.gear ?? 0 : 0, boost: crash instanceof Vehicle3D ? crash.suspension.mechanics?.boost ?? 0 : 0, engineStarting: crash instanceof Vehicle3D ? crash.suspension.mechanics?.starting ?? false : false, engineRunning: crash instanceof Vehicle3D ? crash.suspension.mechanics?.running ?? false : false, enginePower: crash instanceof Vehicle3D ? crash.suspension.mechanics?.power ?? 0 : 0, wheelSlip: crash instanceof Vehicle3D ? Math.max(...crash.suspension.wheels.map(w => Math.abs(w.slip))) : 0, wheelContacts: crash instanceof Vehicle3D ? crash.suspension.wheels.filter(w => w.contact).length : 0, chassis: Math.round(root.condition * 100), engineBlock: Math.round((crash instanceof Vehicle3D ? crash.suspension.mechanics?.block?.condition ?? 1 : 1) * 100), transmission: Math.round((crash instanceof Vehicle3D ? transmissionCondition(crash.suspension.mechanics?.transmission) : 1) * 100), parts: [...root.world.parts.values()].map(part => ({ alias: part.definition.alias, id: part.definition.key.id, slot: part.parentSlot, wear: Math.round(part.condition * 100), mechanical: !!part.definition.mechanics })) }), slowMotion: (value: boolean) => { timeScale = value ? 0.25 : 1; }, pause: (value: boolean) => { if(paused!==value)last=undefined;paused = value; } });
  }
  /** Reuses the host renderer/physics with plain recorded inputs; no Java callbacks. */
  playRouteBenchmark(root:EnginePart,route:RouteBenchmark,map:{terrain:MapTerrain;collision:MapCollision},mode:RouteMode,
    progress:(message:string)=>void,complete:(report:string,looping?:boolean)=>void,loop:()=>boolean=()=>false){
    this.inspectionManualOverride=false;
    const playback=new RoutePlayback(route),first=playback.pose(0),focus=new THREE.Vector3();
    const reference=routeSourceSummary(route);
    this.routeReferenceLines=[mode==='render'?'Render route: physics OFF':mode==='physics'?'Physics along route: 100 ms state checkpoints (not a free driving replay)':'Free physics controls: stops if positional drift exceeds 2 m',
      ...(typeof route.metadata.environment_map==='string'?[]:['Legacy route: stock daytime environment substituted; original environment was not recorded.']),
      reference?`Original recording: ${reference.mean_fps.toFixed(1)} FPS · p95 ${reference.p95_ms.toFixed(1)} ms · ${reference.width} × ${reference.height}`:'Original frame timings unavailable in this recording; record again for a measured comparison.',
      ...(reference?[`Original average draws ${Math.round(reference.average_draws)} · triangles ${Math.round(reference.average_triangles)}`]:[])];
    let vehicle:Vehicle3D|undefined;
    const session=this.drive(root,()=>{},true,{...map,position:new THREE.Vector3().fromArray(first.position),yaw:0},undefined,undefined,
      {sample:()=>playback.input(vehicle?.simulationTime??0),cameraMode:()=>1});
    vehicle=session.vehicle;
    if(!vehicle){session();throw Error('Physical vehicle required');}
    const car=vehicle,liveFrame=this.frame!,originalFar=this.normalCameraFar,originalInspection=this.inspection.enabled;
    const originalParts=[...root.world.parts.values()];
    route.vehicle.parts.forEach((saved,i)=>{if(originalParts[i])originalParts[i].condition=saved.condition;});
    car.body.center.fromArray(route.vehicle.bodyCenter);car.body.setMass(route.vehicle.mass);
    if(typeof route.metadata.tire_settings==='string')car.suspension.tireModel=JSON.parse(route.metadata.tire_settings);
    if(car.suspension.mechanics){
      for(const [key,value] of [['idleRpm',route.metadata.idle_rpm],['redlineRpm',route.metadata.redline_rpm]] as const){
        if(!Number.isFinite(Number(value))||Number(value)<=0){session();throw Error('Invalid recorded engine RPM range');}
        car.suspension.mechanics[key]=Number(value);
      }
    }
    const applyPose=(pose:RoutePose)=>{
      car.body.setFrame(routeBodyMatrix(pose,car.body.center));car.body.velocity.fromArray(pose.velocity);
      car.body.setAngularVelocity(new THREE.Vector3().fromArray(pose.angularVelocity));root.local.copy(car.body.matrix());
      const m=car.suspension.mechanics!;m.rpm=pose.rpm;m.gear=pose.gear;m.running=pose.running;m.manual=pose.manual;m.temperature=pose.temperature;
      car.suspension.steer=pose.steer;
      car.suspension.wheels.forEach((wheel,i)=>{const w=pose.wheels[i];wheel.omega=w.omega;wheel.spin=w.spin;wheel.length=w.length;wheel.nativeSlip.longitudinal=w.slip;wheel.nativeSlip.angle=w.angle;});
      car.suspension.sync();car.driving.position.setFromMatrixPosition(root.local);
      car.driving.yaw=new THREE.Euler().setFromQuaternion(car.body.orientation,'YXZ').y;car.driving.speed=car.body.velocity.length();
      car.syncRecordedPose();
    };
    const applyView=(time:number,preserveObserver=false)=>{
      const view=playback.view(time),set=(camera:THREE.PerspectiveCamera,saved:RouteCamera)=>{
        camera.position.fromArray(saved.position);camera.quaternion.fromArray(saved.rotation);camera.fov=saved.fov;camera.near=saved.near;camera.far=saved.far;camera.updateProjectionMatrix();camera.updateMatrixWorld();
      };
      set(this.camera,view.primary);this.normalCameraFar=view.primary.unlimitedFar??view.primary.far;
      if(!preserveObserver&&!this.inspectionManualOverride){this.inspection.setEnabled(!!view.observer,focus);if(view.observer)set(this.inspection.camera,view.observer);this.inspection.replay=true;}
      this.controls.enabled=false;focus.fromArray(view.focus);this.mapStreamFocus=focus;
    };
    this.vehiclePhysics.forget(car);applyPose(first);session.pause(true);this.physicsWork=mode==='render'?'Physics paused (render route)':'';car.replayInput=time=>playback.input(time);
    let checkpoints=new RouteCheckpoints();
    if(mode==='physics')car.beforeReplayTick=time=>checkpoints.apply(time,car.body.position,playback,
      pose=>this.profiler.measure('Replay checkpoint CPU',()=>applyPose(pose)));
    const updateStatus=(message:string)=>{this.routeStatus=message;progress(message);};
    let warmup=0,time=0,last:number|undefined,lastUi=-Infinity,finished=false,stopped=false,reset=false,aborted=false,maxPending=0,lap=1,restart=false;
    const windowEvents:{at_s:number;kind:string}[]=[];
    const visibility=()=>{last=undefined;if(windowEvents.length<128)windowEvents.push({at_s:time,kind:document.hidden?'hidden':'visible'});};
    const focusEvent=()=>{if(windowEvents.length<128)windowEvents.push({at_s:time,kind:document.hasFocus()?'focus':'blur'});};
    document.addEventListener('visibilitychange',visibility);window.addEventListener('focus',focusEvent);window.addEventListener('blur',focusEvent);
    const intervals:number[]=[],draws:number[]=[],triangles:number[]=[],occlusionDraws:number[]=[],occlusionTriangles:number[]=[];let driftSquared=0,maxDrift=0,driftSamples=0;
    this.frame=now=>{
      if(document.hidden){last=undefined;return;}
      if(restart){
        restart=false;lap++;time=0;finished=false;last=undefined;lastUi=-Infinity;
        intervals.length=draws.length=triangles.length=occlusionDraws.length=occlusionTriangles.length=windowEvents.length=0;
        driftSquared=maxDrift=driftSamples=maxPending=0;checkpoints=new RouteCheckpoints();
        if(mode!=='render'){car.reset();route.vehicle.parts.forEach((saved,i)=>{originalParts[i].condition=saved.condition;});car.body.center.fromArray(route.vehicle.bodyCenter);car.body.setMass(route.vehicle.mass);}
        this.vehiclePhysics.forget(car);applyPose(first);session.pause(true);liveFrame(now);applyView(0);reset=true;
        updateStatus(`Loop ${lap} · ${mode} · 0.0 / ${playback.duration.toFixed(1)} s`);return;
      }
      const elapsed=last===undefined?0:Math.max(0,(now-last)/1000);last=now;
      if(warmup<3){warmup+=elapsed;applyPose(first);liveFrame(now);applyView(0);reset=warmup>=3;if(now-lastUi>250){lastUi=now;updateStatus(`Warming up · ${Math.min(3,warmup).toFixed(1)} / 3 s`);}return;}
      if(finished){session.pause(true);liveFrame(now);applyView(time,true);return;}
      if(elapsed>0)intervals.push(elapsed*1000);
      if(mode==='render'){time=Math.min(playback.duration,time+elapsed);applyPose(playback.pose(time));}
      liveFrame(now);
      if(mode!=='render'){
        maxPending=Math.max(maxPending,car.simulationPendingSeconds);
        time=Math.min(playback.duration,car.simulationTime);
        const drift=car.body.position.distanceTo(new THREE.Vector3().fromArray(playback.pose(time).position));
        driftSquared+=drift*drift;maxDrift=Math.max(maxDrift,drift);driftSamples++;
        if(mode==='free-physics'&&drift>2){aborted=true;finished=true;session.pause(true);}
      }
      applyView(time);
      if(now-lastUi>250){lastUi=now;updateStatus(`${loop()||lap>1?`Loop ${lap} · `:''}${mode} · ${time.toFixed(1)} / ${playback.duration.toFixed(1)} s`);}
      if(time>=playback.duration){finished=true;session.pause(true);}
    };
    this.afterFrame=()=>{
      if(reset){reset=false;this.profiler.resetMeasurements();last=undefined;session.pause(mode==='render');return;}
      if(warmup<3||!intervals.length||stopped)return;
      draws.push(this.renderer.info.render.calls);triangles.push(this.renderer.info.render.triangles);occlusionDraws.push(this.gpuOcclusion.extraDraws);occlusionTriangles.push(this.gpuOcclusion.extraTriangles);
      if(!finished)return;
      const looping=loop()&&!aborted;
      if(!looping)this.afterFrame=undefined;
      const sorted=[...intervals].sort((a,b)=>a-b),percentile=(p:number)=>sorted[Math.max(0,Math.ceil(sorted.length*p)-1)];
      const mean=(values:number[])=>values.reduce((sum,v)=>sum+v,0)/values.length;
      complete(JSON.stringify({format:'slrr-route-result',version:1,mode,map:route.metadata.map_pack,duration_s:playback.duration,
        warmup_s:lap===1?3:0,lap,looping,observer_override:this.inspectionManualOverride,source_render:reference,java_game_loop:false,physics:mode!=='render',status:aborted?'aborted_reference_drift':'finished',played_s:time,
        checkpoints:mode==='physics'?{interval_s:.1,count:checkpoints.count,rms_correction_m:checkpoints.rmsCorrection,max_correction_m:checkpoints.maxCorrection}:undefined,
        frames:intervals.length,mean_fps:1000/mean(intervals),frame_ms:{mean:mean(intervals),p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),max:sorted.at(-1)},
        physics_timing:mode!=='render'?{wall_s:intervals.reduce((sum,v)=>sum+v,0)/1000,simulated_s:car.simulationTime,target_s:car.simulationTargetSeconds,
          pending_s:car.simulationPendingSeconds,max_pending_s:maxPending,fixed_dt_s:car.physicsDt,max_steps_per_frame:car.maxPhysicsSteps}:undefined,
        average_draws:mean(draws),average_triangles:mean(triangles),average_occlusion_draws:mean(occlusionDraws),average_total_draws:mean(draws)+mean(occlusionDraws),average_total_triangles:mean(triangles)+mean(occlusionTriangles),physics_drift_m:mode!=='render'?{rms:Math.sqrt(driftSquared/driftSamples),max:maxDrift}:undefined,
        frame_intervals_ms:intervals,window_events:windowEvents,gpu_occlusion:this.gpuOcclusion.stats(),render_profile:{gpu_hiz_occlusion:this.gpuOcclusion.enabled,shared_materials:this.sharedMapMaterials,early_main_culling:this.earlyMapCulling,tight_frustum:this.tightMapFrustum,unified_building_materials:this.mapUnifiedBuildingMaterials,global_facade_batches:this.mapGlobalFacadeBatching,precached_object_cells:this.precachedObjectCells,object_cell_size_m:this.objectCellSize,hide_trees:this.hideMapTrees,hidden_object_categories:[...this.hiddenMapCategories].sort()},timing_summary:this.profiler.summary(),graphics:[...this.profiler.lines(),...this.graphicsDebugLines()],limitations:route.limitations},null,2),looping);
      if(looping){restart=true;updateStatus(`Loop ${lap} complete · ${Math.round(1000/mean(intervals))} FPS · restarting`);return;}
      updateStatus(aborted?`Stopped at ${time.toFixed(1)} s: drift ${maxDrift.toFixed(2)} m exceeds 2 m. This is not a completed route benchmark.`:`Finished · ${Math.round(1000/mean(intervals))} FPS · p95 ${percentile(.95).toFixed(1)} ms`);
    };
    const stop=()=>{if(stopped)return;stopped=true;this.afterFrame=undefined;car.replayInput=undefined;car.beforeReplayTick=undefined;
      document.removeEventListener('visibilitychange',visibility);window.removeEventListener('focus',focusEvent);window.removeEventListener('blur',focusEvent);
      this.inspectionManualOverride=false;this.inspection.replay=false;this.inspection.setEnabled(originalInspection,focus);this.normalCameraFar=originalFar;
      if(this.mapStreamFocus===focus)this.mapStreamFocus=undefined;session();};
    this.stopDriving=stop;
    return Object.assign(stop,{seek:(seconds:number)=>{
      if(stopped||!Number.isFinite(seconds))return;
      time=Math.max(0,Math.min(playback.duration,seconds));finished=true;session.pause(true);this.afterFrame=undefined;
      applyPose(playback.pose(time));applyView(time);this.physicsWork='Preview: physics paused';
      updateStatus(`Preview ${time.toFixed(1)} / ${playback.duration.toFixed(1)} s (not a timed benchmark)`);
    }});
  }
  private disposeGroup(group: THREE.Group): void {
    // Generated level views share vertex buffers; restore the owned geometry before disposing it.
    this.vehicleLod?.untrackWithin(group);
    group.traverse(object => {
      object.userData.disposeVehicleLight?.();
      if (object instanceof Lensflare) return;
      if (object instanceof THREE.Sprite) { object.material.map?.dispose(); object.material.dispose(); return; }
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      materials.forEach(material => { material.map?.dispose(); material.userData.detailTexture?.dispose(); material.userData.reflectionTexture?.dispose(); material.userData.bakedLightmapTexture?.dispose(); disposePaintLayer(material); material.dispose(); });
    });
    group.clear();
  }
  private configureSkyMaterial(material: THREE.Material): THREE.MeshBasicMaterial {
    const fogColor = new THREE.Color(this.mapFog.color);
    const fogEnabled = { value: this.mapFogEnabled ? 1 : 0 };
    this.skyFogUniforms.add({ color: fogColor, enabled: fogEnabled });
    const sky=skyMaterial(material,fogColor,fogEnabled);
    material.dispose();
    return sky;
  }
  /** `selfIllumination`: v4 self-illumination slots become emissive maps (lit windows of night variants only). */
  private async append(model: ScxModel, assets: Assets, textures: string[], target: THREE.Group, generation: number, mapSurface = false, wanted = () => true, paintColor?: number, paint?: PartPaint, dynamicCaster = false, side: THREE.Side = THREE.DoubleSide, selfIllumination = false): Promise<string[]> {
    const boundTextures = partPaintTextures(textures, paint);
    const warnings = [...model.warnings];
    if (!model.meshes.length) return warnings;
    const mapTextures = this.mapTextures;
    const vehicleTextures = this.vehicleTextures;
    const read=mapSurface?assetReadBatch(assets):(path:string)=>assets.read(path);
    // Render mods may replace any texture by its original path (docs/render-mods.md).
    const decode = (bytes: Uint8Array, path: string) => renderMods.textureFor(path) ?? this.texture(bytes, path);
    const loadTexture = (bytes: Uint8Array, path: string) => mapSurface
      ? mapTextures.acquire(normalizePath(path), () => decode(bytes, path))
      : vehicleTextures.acquire(assets, path, () => decode(bytes, path));
    for (const part of model.meshes) {
      if (!wanted()) break;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(part.normals, 3));
      if (part.colors) geometry.setAttribute('slrrColor', new THREE.BufferAttribute(part.colors, 3, true));
      const primaryChannel = part.textureMap?.channel ?? part.textureChannel ?? 0;
      const uv = primaryChannel === 1 ? part.uv2 : primaryChannel === 2 ? part.uv3 : part.uv;
      geometry.setAttribute('uv', new THREE.BufferAttribute(uv ?? part.uv, 2));
      if (!uv) warnings.push(`SCX ${part.name}: UV channel ${primaryChannel} missing; using UV1`);
      geometry.setIndex(new THREE.BufferAttribute(part.indices, 1));
      if (!part.normals.some(n => n !== 0)) geometry.computeVertexNormals();
      const color = part.diffuse.slice(0, 3).map(n => Math.max(0, Math.min(1, n)));
      const opacity = Math.max(0, Math.min(1, part.diffuse[3] ?? 1));
      const material = new THREE.MeshStandardMaterial({ color: new THREE.Color(color[0], color[1], color[2]), roughness: 0.65, metalness: 0.12, side, opacity, transparent: opacity < 1, depthWrite: opacity === 1 });
      this.lighting.configureMaterial(material, !!part.colors, !!part.paintMask || scxUsesVertexPaintMask(model.version, part.materialFlags),
        part.paintMask ? paintColor === undefined ? material.color.clone() : new THREE.Color(paintColor & 0xffffff) : undefined);
      if(mapSurface)this.mapDistanceCutoff.configure(material);
      const mesh = new THREE.Mesh(geometry, material); mesh.name = part.name; target.add(mesh);
      mesh.castShadow = dynamicCaster && opacity === 1; mesh.receiveShadow = true;
      const diffuseIndex = diffuseTextureIndex(part.textureIndex,boundTextures);
      const file = boundTextures[diffuseIndex];
      if (paint && textures.findIndex(path => normalizePath(path) === normalizePath(paint.from)) === diffuseIndex)
        { material.userData.paintDefault = paint.from; material.userData.vehicleReflective = true; material.roughness = 0.24;
          if (material instanceof THREE.MeshStandardMaterial) configurePaintLayer(material, geometry); }
      if(paint?.color!==undefined&&material.userData.paintDefault){
        material.map=solidPartPaint(paint.color);material.color.set(0xffffff);material.needsUpdate=true;
      }else if (file) {
        try {
          const selected = await stockContainerTexture(part, file, await read(file), assets);
          const texture = await loadTexture(selected.bytes, selected.path);
          if (generation !== this.generation) { texture.dispose(); return warnings; }
          if (part.textureMap) {
            texture.repeat.set(part.textureMap.scaleU, part.textureMap.scaleV);
            texture.offset.set(part.textureMap.offsetU, part.textureMap.offsetV);
          }
          const alphaKey = selected.path.toLowerCase();
          let alpha = this.alphaModes.get(alphaKey);
          if (!alpha) { alpha = textureAlphaMode(selected.bytes, selected.path, texture.image); this.alphaModes.set(alphaKey, alpha); }
          texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
          material.map = texture; material.color.set(0xffffff); material.needsUpdate = true;
          material.userData.slrrTexturePath = normalizePath(selected.path);
          const alphaEnabled = !part.paintMask && scxDiffuseUsesAlpha(model.version, part.materialFlags);
          if (alphaEnabled && alpha === 'cutout') { material.alphaTest = scxAlphaTestReference(model.version,part.materialFlags,part.alphaReference); material.transparent = opacity < 1; material.depthWrite = opacity === 1; }
          // Stock map textures such as cross.dds and falak*.dds carry an unused
          // or reflection alpha channel. Keep fully opaque map materials solid;
          // foliage cutouts above and explicit material opacity still apply.
          else if (alphaEnabled && alpha === 'blend' && (!mapSurface || opacity < 1)) { material.transparent = true; material.depthWrite = false; }
        } catch (e) { warnings.push(`Texture ${file}: ${e}`); }
      }
      // Daytime objects also author this slot (walls, pubs), with meanings that are not plain emission there.
      const glowIndex = selfIllumination && model.version !== 3 ? part.selfIllumIndex : undefined;
      const glowFile = glowIndex === undefined || glowIndex === 0xffff ? undefined : textures[glowIndex];
      // Night signs carry no glow slot: their lit artwork is the diffuse texture itself.
      if (selfIllumination && !glowFile && material.map && !model.meshes.some(m => m.selfIllumIndex !== undefined && m.selfIllumIndex !== 0xffff)) {
        material.emissiveMap = material.map; material.emissive.set(0xffffff); material.needsUpdate = true;
      }
      if (glowFile) {
        try {
          const texture = await loadTexture(await read(glowFile), glowFile);
          if (generation !== this.generation) { texture.dispose(); return warnings; }
          const glow = part.selfIllumMap, channel = glow?.channel ?? 0;
          if (channel !== primaryChannel) {
            const source = channel === 1 ? part.uv2 : channel === 2 ? part.uv3 : part.uv;
            if (source) { geometry.setAttribute('uv1', new THREE.BufferAttribute(source, 2)); texture.channel = 1; }
          }
          if (glow) { texture.repeat.set(glow.scaleU, glow.scaleV); texture.offset.set(glow.offsetU, glow.offsetV); }
          texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
          material.emissiveMap = texture; material.emissive.set(0xffffff); material.needsUpdate = true;
        } catch (e) { warnings.push(`Self-illumination ${glowFile}: ${e}`); }
      }
      let secondLayer: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | undefined;
      const layerFile = part.layer2Index === 0xffff ? undefined : textures[part.layer2Index ?? -1];
      if (layerFile) {
        try {
          const bytes = await read(layerFile), texture = await loadTexture(bytes, layerFile);
          if (generation !== this.generation) { texture.dispose(); return warnings; }
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
          const alpha = textureAlphaMode(bytes, layerFile, texture.image);
          const layerUv = part.layer2Channel === 1 ? part.uv2 : part.layer2Channel === 2 ? part.uv3 : part.uv;
          if (!layerUv) throw new Error(`SCX ${part.name}: layer2 UV channel ${part.layer2Channel} missing`);
          if (!file) {
            geometry.setAttribute('uv', new THREE.BufferAttribute(layerUv, 2));
            material.map = texture; material.color.set(0xffffff); material.needsUpdate = true;
            if (alpha === 'cutout') material.alphaTest = scxAlphaTestReference(model.version,part.materialFlags,part.alphaReference);
            else if (alpha === 'blend') { material.transparent = true; material.depthWrite = false; }
          } else if (alpha !== 'opaque') {
            const layerGeometry = geometry.clone();
            layerGeometry.setAttribute('uv', new THREE.BufferAttribute(layerUv, 2));
            const layerMaterial = new THREE.MeshStandardMaterial({ map: texture, color: 0xffffff,
              roughness: 0.85, metalness: 0, side, transparent: true,
              depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
            const layer = new THREE.Mesh(layerGeometry, layerMaterial);
            secondLayer = layer;
            this.lighting.configureMaterial(layerMaterial, !!part.colors);
            if(mapSurface)this.mapDistanceCutoff.configure(layerMaterial);
            if(mapSurface)this.mapBackfaces.configure(layerMaterial,layerGeometry);
            layer.receiveShadow = true;
            layer.name = `${part.name} / layer2`;
            layer.renderOrder = 1;
            target.add(layer);
          } else texture.dispose(); // Opaque mix modes need the original material rule, not a covering pass.
        } catch (e) { warnings.push(`Texture layer ${layerFile}: ${e}`); }
      }
      mesh.castShadow = dynamicCaster && !material.transparent;
      if(mapSurface)mesh.userData.staticMapCaster=!material.transparent;
      if(mapSurface)this.mapBackfaces.configure(material,geometry);
      const garageBake=part.lightmapIndex===undefined?stockGarageLightmap(part,textures,model.version):undefined;
      const bakedFile = textures[part.lightmapIndex ?? garageBake?.index ?? -1];
      if (bakedFile) {
        try {
          const uv = garageBake?.uv??bakedLightmapUvs(part);
          if (!uv) throw new Error(`UV channel ${part.lightmapMap?.channel ?? 1} missing`);
          const texture = await loadTexture(await read(bakedFile), bakedFile);
          if (generation !== this.generation) { texture.dispose(); return warnings; }
          configureBakedLightmap(material, geometry, uv, texture, this.bakedLightmaps);
          // A transparent second diffuse pass belongs to the same surface.
          if (secondLayer) configureBakedLightmap(secondLayer.material, secondLayer.geometry, uv, texture, this.bakedLightmaps);
        } catch (error) { warnings.push(`Baked lightmap ${bakedFile}: ${String(error)}`); }
      }
      if(mapSurface&&!material.userData.bakedLightmapTexture){
        this.staticMapShadows.configure(material);
        if(secondLayer)this.staticMapShadows.configure(secondLayer.material);
      }else if(!mapSurface&&!material.userData.bakedLightmapTexture){
        // Vehicles receive building, tree and bridge shadows from the same cache (map objects cast no dynamic shadows).
        // Script-placed props with a baked garage lightmap already carry their shadows. The garage script also
        // places the room props that the room map draws, so both copies are coplanar: shading them differently
        // turns the depth tie between them into flickering stripes.
        if(material instanceof THREE.MeshStandardMaterial)this.staticMapShadows.configure(material);
        if(secondLayer?.material instanceof THREE.MeshStandardMaterial)this.staticMapShadows.configure(secondLayer.material);
      }
      if (!mapSurface) {
        const loadLayer = async (path?: string, map?: ScxMesh['textureMap']) => {
          if (!path) return;
          const texture = await vehicleTextures.acquire(assets, path,
            async () => this.texture(await assets.read(path), path));
          if (generation !== this.generation) { texture.dispose(); return; }
          texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
          if (map) { texture.repeat.set(map.scaleU, map.scaleV); texture.offset.set(map.offsetU, map.offsetV); }
          return texture;
        };
        let detail: THREE.Texture | undefined, reflection: THREE.Texture | undefined;
        try {
          if (part.mixIndex !== undefined && part.mixIndex !== part.textureIndex) {
            detail = await loadLayer(boundTextures[part.mixIndex], part.mixMap);
            const channel = part.mixMap?.channel ?? 0;
            const uv = channel === 1 ? part.uv2 : channel === 2 ? part.uv3 : part.uv;
            if (detail && uv) {
              const values = new Float32Array(uv.length);
              for (let i = 0; i < uv.length; i++) values[i] = uv[i] * (i % 2 ? part.mixMap?.scaleV ?? 1 : part.mixMap?.scaleU ?? 1)
                + (i % 2 ? part.mixMap?.offsetV ?? 0 : part.mixMap?.offsetU ?? 0);
              geometry.setAttribute('slrrDetailUv', new THREE.BufferAttribute(values, 2));
            } else { detail?.dispose(); detail = undefined; }
          }
          if (part.reflectionMap && part.reflectionMap.channel !== 0xfffffffe) {
            const channel = part.reflectionMap.channel;
            const uv = channel === 1 ? part.uv2 : channel === 2 ? part.uv3 : part.uv;
            if (uv) geometry.setAttribute('slrrReflectionUv', new THREE.BufferAttribute(uv, 2));
          }
          reflection = await loadLayer(boundTextures[part.reflectionIndex ?? -1]);
          if (detail || part.reflectionIndex !== undefined || material.userData.paintDefault)
            configureVehicleMaterial(material, part, this.reflectionUniforms, detail, reflection);
        } catch (error) { detail?.dispose(); reflection?.dispose(); warnings.push(`SCX material layers ${part.name}: ${String(error)}`); }
      }
      if (generation !== this.generation) return warnings;
      try { renderMods.patch(mesh, mapSurface ? 'map' : 'object'); }
      catch (error) { warnings.push(`Render mod on ${part.name}: ${String(error)}`); }
    }
    return warnings;
  }
  private fit() {
    this.model.position.set(0, 0, 0); this.model.scale.setScalar(1);
    const bounds = new THREE.Box3().setFromObject(this.model), center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3()), extent = Math.max(size.x, size.y, size.z, 0.001);
    // Fit asset to inspection space. This is not a claim about the game's metre scale.
    this.model.scale.setScalar(5 / extent); this.model.position.copy(center.multiplyScalar(-5 / extent));
    this.controls.target.set(0, 0, 0); this.camera.position.set(6, 3.5, 6); this.controls.update();
  }
  private async texture(bytes: Uint8Array, path: string): Promise<THREE.Texture> {
    if (/\.ptx$/i.test(path)){const texture=await ptxTexture(bytes);texture.name=path;return texture;}
    const buffer = bytes.slice().buffer;
    const url = URL.createObjectURL(new Blob([buffer]));
    try {
      const texture = /\.dds$/i.test(path) ? await new DDSLoader().loadAsync(url)
        : /\.tga$/i.test(path) ? await new TGALoader().loadAsync(url) : await new THREE.TextureLoader().loadAsync(url);
      texture.flipY = false;texture.name=path; return texture;
    }
    finally { URL.revokeObjectURL(url); }
  }
}
