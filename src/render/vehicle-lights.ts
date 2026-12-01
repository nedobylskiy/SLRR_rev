import { Mesh, MeshStandardMaterial, type Object3D } from 'three';

/** Stock Baiern's rear CITY/INDICATOR SCX overlays cover the opposite-colour lens sections. */
export function cfgLampRenderFlags(path:string,flags=0){
  const match=/^cars\/racers\/baiern_data\/meshes\/([lr])_taillights_(city|indicator)\.scx$/i.exec(path.replaceAll('\\','/'));
  if(!match)return flags;
  if(match[2].toLowerCase()==='city'&&flags===4)return match[1].toLowerCase()==='l'?16:32;
  if(match[2].toLowerCase()==='indicator'&&(flags===16||flags===32))return 4;
  return flags;
}

/** CFG render channels are activation conditions, not always-visible extra meshes. */
export function isNightTime(timeSeconds: number): boolean {
  const hour = ((timeSeconds / 3600) % 24 + 24) % 24;
  return hour < 6 || hour >= 18;
}

export function drivingLightMask(previous: number, brake: boolean, reverse: boolean, running: boolean, timeSeconds: number): number {
  return (previous & ~7) | (brake ? 1 : 0) | (reverse ? 2 : 0) | (running && isNightTime(timeSeconds) ? 4 : 0);
}

export function cfgRenderVisible(flags = 0, active = 0): boolean {
  const channels = flags & 0x1ff;
  return channels === 0 || (channels & active) !== 0;
}


type LinkedPart = { readonly parent?: LinkedPart };

/** The assembly that carries the car's wiring: the largest connected part tree of a world. */
export function poweredAssembly<T extends LinkedPart>(parts: Iterable<T>): LinkedPart | undefined {
  const sizes = new Map<LinkedPart, number>();
  let best: LinkedPart | undefined, most = 0;
  for (const part of parts) {
    let root: LinkedPart = part; while (root.parent) root = root.parent;
    const size = (sizes.get(root) ?? 0) + 1; sizes.set(root, size);
    if (size > most) { most = size; best = root; }
  }
  return best;
}

/** Light channels a part's lamps see: none once the part has been knocked off the powered assembly. */
export function partLightMask(part: LinkedPart, powered: LinkedPart | undefined, active: number): number {
  let root: LinkedPart = part; while (root.parent) root = root.parent;
  return root === powered ? active : 0;
}

export function applyCfgRenderChannels(group: { children: { userData: Record<string, any>; visible: boolean }[] }, active: number): void {
  for (const child of group.children) if (child.userData.lightFlags !== undefined)
    child.visible = cfgRenderVisible(child.userData.lightFlags, active);
}

/** Activated lamp lens overlays emit their texture instead of depending on scene illumination. */
export function configureCfgLampEmission(group: Object3D, flags = 0): void {
  if (!(flags & 0x1ff)) return;
  group.traverse(object => {
    if (!(object instanceof Mesh)) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!(material instanceof MeshStandardMaterial)) continue;
      material.emissive.setRGB(1, 1, 1);
      material.emissiveMap = material.map;
      material.emissiveIntensity = 1.4;
      material.needsUpdate = true;
    }
  });
}
