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
