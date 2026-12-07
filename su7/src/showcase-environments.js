import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';

RectAreaLightUniformsLib.init();
const rad = THREE.MathUtils.degToRad;
export const ENVIRONMENTS = Object.freeze({
  studio: { label: '纯净摄影棚', background: '#c9c6bf', exposure: 1.04, intensity: .60, yaw: -79,
    bounds: [[-12, 0, -9], [12, 6.4, 9]], ambient: .075, key: 0, fill: .055,
    sky: '#edf2f6', keyColor: '#fff5e5', direction: [-.3, 1, .5] },
  showroom: { label: '玻璃连廊展厅', background: '#a8b9c9', exposure: .99, intensity: .62, yaw: 91,
    bounds: [[-27, 0, -7.2], [27, 6.5, 7.2]], ambient: .09, key: 0, fill: .07,
    sky: '#d9e9ff', keyColor: '#eef5ff', direction: [-.3, 1, -.7] },
  outdoor: { label: '旷野 · 日光公路', background: '#9db5c6', exposure: 1.02, intensity: .82, yaw: 34,
    bounds: [[-100, 0, -100], [100, 100, 100]], ambient: .20, key: 1.4, fill: .12,
    sky: '#dbeaff', keyColor: '#fff0d4', direction: [-.4, 1, .6] },
});

// Geometry and source materials come from Blender. Runtime changes only
// rendering properties and lights; the HDR is reflection data, never a backdrop.
export function prepareEnvironmentGeometry(root, reflection = null, yaw = 0) {
  const fixtures = new Map();
  root.updateWorldMatrix(true, true);
  root.traverse(object => {
    if (!object.isMesh) return;
    const floor = /FLOOR|GROUND|ROAD|TERRAIN/i.test(object.name);
    const glass = /GLASS|GLAZING/i.test(object.name);
    object.receiveShadow = !glass;
    object.castShadow = !floor && !glass;
    const array = Array.isArray(object.material);
    const materials = (array ? object.material : [object.material]).map(source => {
      let material = source;
      if (!source.isMeshStandardMaterial) {
        material = new THREE.MeshStandardMaterial({ name: source.name, color: source.color,
          map: source.map, transparent: source.transparent, opacity: source.opacity,
          side: source.side, roughness: .65, metalness: 0 });
      }
      material.toneMapped = true;
      // Scene IBL overrides envMapIntensity unless the material has its own map.
      if (reflection) { material.envMap = reflection; material.envMapRotation.set(0, rad(yaw), 0); }
      material.envMapIntensity = .04;
      if (/DIFFUSER/i.test(object.name) && !material.emissive?.getHex()) {
        material.emissive.set('#fff4e0'); material.emissiveIntensity = .7;
      }
      if (material.emissive?.getHex() && !fixtures.has(material))
        fixtures.set(material, material.emissiveIntensity);
      return material;
    });
    object.material = array ? materials : materials[0];
  });
  return { fixtures };
}

export function createEnvironmentLights(id) {
  const group = new THREE.Group();
  group.name = `${id}-scene-lights`;
  const area = (name, position, target, size, intensity, color = '#fff5e8') => {
    const light = new THREE.RectAreaLight(color, intensity, ...size);
    light.name = name; light.position.fromArray(position); light.lookAt(...target);
    group.add(light);
  };
  const spot = (position, target, intensity, angle) => {
    const light = new THREE.SpotLight('#fff5e8', intensity, 32, angle, .7, 2);
    light.name = `${id}-ceiling-shadow`;
    light.position.fromArray(position); light.target.position.fromArray(target);
    light.castShadow = true; light.shadow.mapSize.set(1024, 1024);
    light.shadow.bias = -.00015; light.shadow.normalBias = .018;
    light.shadow.camera.near = .2; light.shadow.camera.far = 32;
    group.add(light, light.target);
  };
  if (id === 'studio') {
    area('studio-main-softbox', [-1, 5.05, 1], [-1, .5, 1], [3.92, 2.02], 6);
    area('studio-rim-softbox', [2, 4.55, -4], [2, .7, -4], [2.62, 1.32], 5, '#e4efff');
    area('studio-window-light', [0, 3.1, -8.7], [0, 1.5, 0], [16, 3.1], 2.6, '#dceaff');
    spot([-1, 5.04, 1], [0, 0, 0], 100, 1.12);
  } else if (id === 'showroom') {
    area('corridor-left-window', [0, 3.7, -6.7], [0, 1, 0], [20, 4.1], 2.7, '#dbeaff');
    area('corridor-right-window', [0, 3.7, 6.7], [0, 1, 0], [20, 4.1], 2.2, '#f0f4ff');
    for (const z of [-2.5, 2.5]) area(`corridor-ceiling-${z}`, [0, 6.24, z], [0, 0, z], [50.8, .085], 20);
    spot([0, 6.23, -2.5], [0, 0, 0], 90, 1.1);
  }
  return group;
}

function disposeRecord(record) {
  record.root?.removeFromParent();
  record.lights?.removeFromParent();
  record.lights?.traverse(object => object.shadow?.map?.dispose());
  const geometries = new Set(), materials = new Set(), textures = new Set();
  record.root?.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of object.material ? [object.material].flat() : []) materials.add(material);
    object.shadow?.map?.dispose();
  });
  for (const material of materials) {
    for (const value of Object.values(material))
      if (value?.isTexture && value !== record.reflection?.texture) textures.add(value);
    material.dispose();
  }
  for (const geometry of geometries) geometry.dispose();
  for (const texture of textures) texture.dispose();
  record.reflection?.dispose();
}

export function createShowcaseEnvironments({ renderer, scene, ambient, key, fill,
  requestRender = () => {}, assetLoader }) {
  const base = new URL('./environments/', location.href);
  const cache = new Map(), requests = new Map();
  let selected = 'studio', displayed = null, visible = true, floor = null;
  let floorWasVisible = true, lightingEnabled = true, error = null;

  function syncVisibility() {
    if (displayed) displayed.root.visible = visible;
    if (floor && displayed) floor.visible = visible ? false : floorWasVisible;
  }

  function syncLights() {
    if (!displayed) return;
    const preset = ENVIRONMENTS[displayed.id];
    displayed.lights.visible = lightingEnabled;
    for (const [material, intensity] of displayed.fixtures)
      material.emissiveIntensity = lightingEnabled ? intensity : 0;
    key.intensity = lightingEnabled ? (visible ? preset.key : .8) : 0;
    key.castShadow = !visible || displayed.id === 'outdoor';
    fill.intensity = lightingEnabled ? preset.fill : 0;
    renderer.shadowMap.needsUpdate = true;
  }

  function show(record) {
    if (displayed && displayed !== record) {
      displayed.root.removeFromParent(); displayed.lights.removeFromParent();
    }
    displayed = record; error = null;
    const preset = ENVIRONMENTS[record.id];
    scene.add(record.root, record.lights);
    scene.background = new THREE.Color(preset.background);
    if (scene.fog) scene.fog.color.copy(scene.background);
    scene.environment = record.reflection.texture;
    scene.environmentRotation.set(0, rad(preset.yaw), 0);
    scene.environmentIntensity = preset.intensity;
    renderer.toneMappingExposure = preset.exposure;
    ambient.color.set(preset.sky); ambient.groundColor.set(preset.background); ambient.intensity = preset.ambient;
    key.color.set(preset.keyColor);
    key.userData.lightDirection = new THREE.Vector3(...preset.direction).normalize();
    fill.color.set(preset.sky);
    syncLights(); syncVisibility(); requestRender();
  }

  function releaseOldMaps() {
    for (const [id, record] of cache) {
      if (cache.size <= 2) break;
      if (record === displayed || id === selected) continue;
      disposeRecord(record); cache.delete(id);
    }
  }

  async function readAssets(id) {
    const [geometry, lighting] = await Promise.allSettled([
      new GLTFLoader().loadAsync(`${base}${id}.glb`),
      new HDRLoader().loadAsync(`${base}${id}-light.hdr`),
    ]);
    if (geometry.status === 'rejected' || lighting.status === 'rejected') {
      if (geometry.status === 'fulfilled') disposeRecord({ root: geometry.value.scene });
      if (lighting.status === 'fulfilled') lighting.value.dispose();
      throw new Error(`三维场景资源加载失败 · ${ENVIRONMENTS[id].label}`);
    }
    const root = geometry.value.scene, hdr = lighting.value;
    const generator = new THREE.PMREMGenerator(renderer);
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    try {
      return { root, reflection: generator.fromEquirectangular(hdr) };
    } catch (reason) {
      disposeRecord({ root }); throw reason;
    } finally {
      generator.dispose(); hdr.dispose();
    }
  }

  function preload(id) {
    if (!Object.hasOwn(ENVIRONMENTS, id)) return Promise.resolve(null);
    if (cache.has(id)) return Promise.resolve(cache.get(id));
    if (!requests.has(id)) {
      const task = Promise.resolve().then(() => (assetLoader || readAssets)(id)).then(assets => {
        const record = { id, ...assets,
          ...prepareEnvironmentGeometry(assets.root, assets.reflection.texture, ENVIRONMENTS[id].yaw),
          lights: createEnvironmentLights(id) };
        record.root.name = `environment-${id}`;
        cache.set(id, record);
        if (id === selected) show(record);
        releaseOldMaps(); return record;
      }).catch(reason => {
        if (id === selected) error = reason.message || String(reason);
        return null;
      }).finally(() => { requests.delete(id); requestRender(); });
      requests.set(id, task);
    }
    return requests.get(id);
  }

  function apply(id, surface) {
    if (!Object.hasOwn(ENVIRONMENTS, id)) return false;
    if (surface && surface !== floor) {
      if (floor) floor.visible = floorWasVisible;
      floor = surface; floorWasVisible = surface.visible;
    }
    selected = id; error = null;
    const record = cache.get(id);
    if (record) show(record);
    else preload(id);
    syncVisibility(); return true;
  }

  return {
    apply, preload,
    setSceneryVisible(value, fallbackFloorVisible) {
      const next = Boolean(value);
      if (typeof fallbackFloorVisible === 'boolean') floorWasVisible = fallbackFloorVisible;
      if (next === visible) { if (floor && displayed) floor.visible = next ? false : floorWasVisible; return; }
      visible = next; syncVisibility(); syncLights(); requestRender();
    },
    setLightingEnabled(value) {
      lightingEnabled = Boolean(value); syncLights(); requestRender(); return lightingEnabled;
    },
    snapshot: () => ({ id: selected, displayed: displayed?.id || null, label: ENVIRONMENTS[selected].label,
      ready: displayed?.id === selected, loading: requests.has(selected), error, lightingEnabled }),
  };
}
