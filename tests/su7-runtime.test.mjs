import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { representationAssets, selectRepresentation } from '../su7/src/model-selection.js';
import { createShowcaseEnvironments, prepareEnvironmentGeometry } from '../su7/src/showcase-environments.js';
import { VehicleState, VehicleLights, paintMaterials, applyPaint, applyInterior } from '../su7/src/vehicle-controls.js';
import { VehicleAudio } from '../su7/src/vehicle-audio.js';

globalThis.location = new URL('https://hanbuss.github.io/porsche-911-rsr-workshop/su7/');

function assets() {
  const root = new THREE.Group();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  wall.name = 'STUDIO_WALL';
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial());
  floor.name = 'STUDIO_FLOOR';
  const fixture = new THREE.Mesh(new THREE.PlaneGeometry(),
    new THREE.MeshStandardMaterial({ emissive: '#ffffff', emissiveIntensity: 4 }));
  fixture.name = 'STUDIO_SOFTBOX';
  root.add(wall, floor, fixture);
  return { root, reflection: { texture: new THREE.Texture(), dispose() { this.texture.dispose(); } } };
}

function setup(assetLoader = async () => assets()) {
  const scene = new THREE.Scene(), renderer = { shadowMap: {}, toneMappingExposure: 1 };
  const ambient = new THREE.HemisphereLight(), key = new THREE.DirectionalLight(), fill = new THREE.DirectionalLight();
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial());
  scene.add(surface);
  const environment = createShowcaseEnvironments({ scene, renderer, ambient, key, fill, assetLoader });
  return { scene, renderer, ambient, key, fill, surface, environment };
}

test('SU7 assets stay under their own directory in dev and deployed URLs', () => {
  const chosen = { id: 'default', asset: 'model.glb', manifest: 'model.manifest.json' };
  for (const page of ['http://localhost:4180/su7/',
    'https://hanbuss.github.io/porsche-911-rsr-workshop/su7/',
    'https://hanbuss.github.io/porsche-911-rsr-workshop/su7/index.html?model=default']) {
    const resolved = representationAssets(chosen, new URL('./assets/', page), page);
    assert.equal(new URL(resolved.asset).pathname, new URL('./assets/model.glb', page).pathname);
    assert.equal(new URL(resolved.manifest).pathname, new URL('./assets/model.manifest.json', page).pathname);
  }
  assert.throws(() => selectRepresentation({ models: [{ ...chosen, asset: '../outside.glb' }] }), /相对路径/);
  assert.throws(() => selectRepresentation({ models: [] }), /至少一个/);
});

test('environment preparation preserves geometry and appropriate floor/glass shadows', () => {
  const { root } = assets();
  const wall = root.children[0], floor = root.children[1], geometry = wall.geometry;
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshPhysicalMaterial({ transmission: .8 }));
  glass.name = 'CORRIDOR_GLASS';
  root.add(glass);
  const prepared = prepareEnvironmentGeometry(root);
  assert.equal(wall.geometry, geometry);
  assert.equal(wall.castShadow, true);
  assert.equal(wall.receiveShadow, true);
  assert.equal(floor.castShadow, false);
  assert.equal(floor.receiveShadow, true);
  assert.equal(glass.castShadow, false);
  assert.equal(prepared.fixtures.size, 1);
});

test('scene lighting toggles real fixtures while preserving ambient reflection and exposure', async () => {
  const { environment, renderer, scene, ambient, key, fill, surface } = setup();
  environment.apply('studio', surface);
  const record = await environment.preload('studio');
  assert.equal(surface.visible, false);
  const before = [renderer.toneMappingExposure, ambient.intensity, scene.environmentIntensity, scene.environment];
  environment.setLightingEnabled(false);
  assert.equal(record.lights.visible, false);
  assert.equal(record.root.children[2].material.emissiveIntensity, 0);
  assert.equal(key.intensity, 0);
  assert.equal(fill.intensity, 0);
  assert.deepEqual([renderer.toneMappingExposure, ambient.intensity, scene.environmentIntensity, scene.environment], before);
  environment.setLightingEnabled(true);
  assert.equal(record.root.children[2].material.emissiveIntensity, 4);
  assert.ok(fill.intensity > 0);
  environment.setSceneryVisible(false, true);
  assert.equal(surface.visible, true);
  assert.equal(record.root.visible, false);
  environment.setSceneryVisible(true, true);
  assert.equal(surface.visible, false);
  assert.equal(record.root.visible, true);
});

test('out-of-order scenes retain selection and duplicate loads share a promise', async () => {
  const pending = new Map();
  const { environment, scene } = setup(id => new Promise(resolve => pending.set(id, resolve)));
  const studio = environment.preload('studio');
  assert.equal(environment.preload('studio'), studio);
  environment.apply('showroom');
  const showroom = environment.preload('showroom');
  await Promise.resolve();
  pending.get('showroom')(assets());
  await showroom;
  pending.get('studio')(assets());
  await studio;
  assert.equal(environment.snapshot().displayed, 'showroom');
  assert.equal(environment.snapshot().ready, true);
  assert.equal(scene.children.filter(child => child.name.startsWith('environment-')).length, 1);
});

test('failed scene loads support retry and cache eviction disposes stale scenes', async () => {
  let calls = 0;
  const { environment } = setup(async () => {
    if (!calls++) throw Error('missing GLB');
    return assets();
  });
  assert.equal(await environment.preload('studio'), null);
  assert.equal(environment.snapshot().loading, false);
  assert.equal(environment.snapshot().error, 'missing GLB');
  environment.apply('studio');
  const studio = await environment.preload('studio');
  assert.equal(environment.snapshot().error, null);
  let disposed = 0;
  studio.root.children[0].geometry.addEventListener('dispose', () => disposed++);
  environment.apply('showroom');
  await environment.preload('showroom');
  environment.apply('outdoor');
  await environment.preload('outdoor');
  assert.equal(disposed, 1);
  assert.equal(studio.root.parent, null);
  assert.equal(environment.snapshot().displayed, 'outdoor');
  assert.equal(environment.apply('invalid'), false);
  assert.equal(await environment.preload(null), null);
});

test('vehicle interlocks and invalid controls preserve valid output state', () => {
  const state = new VehicleState();
  assert.equal(state.set('rearFog', true), false);
  state.set('headlights', 'high');
  assert.equal(state.outputs().high, 1);
  assert.equal(state.outputs().low, 1);
  state.set('indicator', 'left');
  state.set('hazards', true);
  assert.equal(state.outputs(.1).left, 1);
  assert.equal(state.outputs(.1).right, 1);
  assert.equal(state.set('speed', NaN), false);
  assert.equal(state.set('headlights', 'invalid'), false);
  state.setAvailable(false);
  assert.ok(Object.values(state.outputs(.1)).every(value => value === 0));
  assert.equal(state.set('headlights', 'low'), false);
  state.setAvailable(true);
  assert.equal(state.snapshot().headlights, 'off');
});

test('headlights preserve real SpotLight aim through transformed part parents', () => {
  const parts = new Map();
  for (const role of ['low', 'high']) {
    const node = new THREE.Mesh(new THREE.BoxGeometry(.08, .08, .08), new THREE.MeshStandardMaterial());
    const anchor = new THREE.Group();
    anchor.position.set(-2.1, .65, role === 'low' ? .8 : -.8);
    anchor.rotation.set(.2, -.4, .15);
    anchor.scale.set(.7, 1.2, .9);
    anchor.add(node);
    parts.set(`${role}-optic`, { node, anchor });
  }
  const lights = new VehicleLights(parts, { low: ['low-optic'], high: ['high-optic'] });
  const state = new VehicleState();
  for (const [mode, values] of Object.entries({ off: [0, 0], low: [1200, 0], high: [1200, 2200] })) {
    state.set('headlights', mode);
    lights.update(state.outputs());
    assert.deepEqual(lights.spots.map(record => record.light.intensity), values);
    for (const { role, light } of lights.spots) {
      const actual = light.target.getWorldPosition(new THREE.Vector3())
        .sub(light.getWorldPosition(new THREE.Vector3())).normalize();
      const expected = new THREE.Vector3(role === 'low' ? -5 : -10, role === 'low' ? -.65 : -.30, 0).normalize();
      assert.ok(actual.distanceTo(expected) < 1e-10);
      assert.equal(light.castShadow, true);
      assert.equal(light.visible, light.intensity > 0);
    }
  }
  lights.dispose();
  for (const { anchor } of parts.values()) assert.equal(anchor.children.length, 1);
});

test('sequential indicators retain source geometry and emissive shader progression', () => {
  const node = new THREE.Mesh(new THREE.BoxGeometry(.02, .02, .3), new THREE.MeshStandardMaterial());
  const anchor = new THREE.Group();
  anchor.position.z = .8;
  anchor.add(node);
  const geometry = node.geometry;
  const lights = new VehicleLights(new Map([['indicator', { node, anchor }]]), { sequenceLeft: ['indicator'] });
  const shader = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <emissivemap_fragment>' };
  node.material.onBeforeCompile(shader);
  lights.update({ left: 1 }, .075);
  assert.equal(shader.uniforms.su7SequencePrefix.value, .25);
  lights.update({ left: 1 }, .15);
  assert.equal(shader.uniforms.su7SequencePrefix.value, .5);
  lights.update({ left: 0 }, .5);
  assert.equal(shader.uniforms.su7SequencePrefix.value, 0);
  assert.equal(node.material.emissiveIntensity, 0);
  assert.equal(node.geometry, geometry);
  lights.dispose();
});

test('paint and interior selection preserve maps and restore original upholstery', () => {
  const paint = new THREE.MeshPhysicalMaterial();
  paint.name = 'V3 海湾蓝 · 首代外观拟合';
  const map = new THREE.Texture();
  paint.normalMap = map;
  paint.roughnessMap = map;
  paint.metalnessMap = map;
  const found = paintMaterials(new Map([['body', { node: new THREE.Mesh(new THREE.BoxGeometry(), paint) }]]));
  assert.equal(found.length, 1);
  assert.equal(applyPaint(found, { linear: [.02, .14, .26], metalness: .15, roughness: .3 }), true);
  assert.equal(paint.normalMap, map);
  assert.equal(paint.roughnessMap, map);
  assert.equal(paint.metalnessMap, null);
  const seat = new THREE.MeshStandardMaterial();
  seat.color.setRGB(.7, .6, .5);
  const original = seat.color.toArray();
  applyInterior([seat], { linear: [.18, .022, .018] });
  assert.notDeepEqual(seat.color.toArray(), original);
  applyInterior([seat], { original: true });
  assert.deepEqual(seat.color.toArray(), original);
  assert.equal(applyPaint(found, { linear: [NaN, 0, 0] }), false);
});

test('published default interior restores the original material after a colour change', () => {
  const options = JSON.parse(readFileSync(new URL('../public/su7/assets/vehicle-options.json', import.meta.url), 'utf8'));
  const initial = options.interiors.find(option => option.id === options.defaultInteriorId);
  assert.equal(initial.original, true);
  const seat = new THREE.MeshStandardMaterial({ color: '#c4c4bc' });
  const source = seat.color.toArray();
  applyInterior([seat], options.interiors.find(option => option.id !== initial.id));
  assert.notDeepEqual(seat.color.toArray(), source);
  applyInterior([seat], initial);
  assert.deepEqual(seat.color.toArray(), source);
  assert.equal(options.geometryModel, '2024 Xiaomi SU7 Max');
});

function audioContext(resume = Promise.resolve()) {
  const connections = [];
  const parameter = () => ({ value: 0, cancelScheduledValues() {}, setTargetAtTime() {} });
  const context = {
    state: 'running', currentTime: 0, destination: { name: 'output' }, resume: () => resume, close() {},
    createGain() {
      return { gain: parameter(), connect(target) { connections.push(target); }, disconnect() {} };
    },
    createOscillator() {
      return { frequency: parameter(), connect() {}, disconnect() {}, start() {}, stop() { this.onended?.(); } };
    },
  };
  return { context, connections };
}

test('audio stays gesture gated, connects directly and disables voices safely', async () => {
  const { context, connections } = audioContext();
  let created = 0;
  const audio = new VehicleAudio({ contextFactory: () => { created++; return context; } });
  audio.setState({ horn: true });
  audio.update(0);
  assert.equal(created, 0);
  await audio.enable();
  assert.equal(connections[0], context.destination);
  audio.setState({ horn: true, avas: true });
  audio.update(1);
  assert.deepEqual([...audio.voices.keys()].sort(), ['avas', 'horn']);
  audio.disable();
  assert.equal(audio.enabled, false);
  assert.equal(audio.voices.size, 0);
  audio.dispose();
});

test('an awaited audio enable cannot reenable sound after an intervening disable', async () => {
  let resume;
  const wait = new Promise(resolve => { resume = resolve; });
  const { context } = audioContext(wait);
  const audio = new VehicleAudio({ contextFactory: () => context });
  const pending = audio.enable();
  audio.disable();
  resume();
  assert.equal(await pending, false);
  assert.equal(audio.enabled, false);
  audio.dispose();
});
