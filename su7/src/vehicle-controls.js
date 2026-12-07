import * as THREE from 'three';
import { VehicleAudio } from './vehicle-audio.js';

const HEADLIGHTS = new Set(['off', 'position', 'low', 'high']);
const INDICATORS = new Set(['off', 'left', 'right']);
const BOOLEAN_CONTROLS = new Set(['hazards', 'brake', 'reverse', 'rearFog', 'horn', 'avas', 'parking']);
const initialState = () => ({
  headlights: 'off', indicator: 'off', hazards: false, brake: false,
  reverse: false, rearFog: false, horn: false, avas: false, parking: false,
  speed: 8, parkingDistance: 1.2,
});

// Pure function state: the same outputs drive mesh emission, audio and tests.
export class VehicleState {
  constructor() {
    this.available = true;
    this.value = initialState();
  }
  set(name, value) {
    if (!this.available) return false;
    if (name === 'headlights') {
      if (!HEADLIGHTS.has(value)) return false;
      this.value.headlights = value;
      if (!['low', 'high'].includes(value)) this.value.rearFog = false;
    } else if (name === 'indicator') {
      if (!INDICATORS.has(value)) return false;
      this.value.indicator = value;
    } else if (BOOLEAN_CONTROLS.has(name)) {
      if (typeof value !== 'boolean') return false;
      if (name === 'rearFog' && value && !['low', 'high'].includes(this.value.headlights)) return false;
      this.value[name] = value;
    } else if (name === 'speed' || name === 'parkingDistance') {
      if (!Number.isFinite(value)) return false;
      this.value[name] = name === 'speed' ? Math.max(0, Math.min(20, value))
        : Math.max(.15, Math.min(2, value));
    } else return false;
    return true;
  }
  reset() { this.value = initialState(); }
  setAvailable(available) {
    const next = !!available;
    if (this.available && !next) this.reset();
    this.available = next;
  }
  snapshot() { return { available: this.available, ...this.value }; }
  outputs(seconds = 0) {
    const s = this.available ? this.value : initialState();
    const position = s.headlights !== 'off';
    const low = s.headlights === 'low' || s.headlights === 'high';
    const pulse = (Math.max(0, seconds) % .84) < .42;
    return {
      positionFront: position ? 1 : 0,
      tail: position ? .45 : 0,
      low: low ? 1 : 0,
      high: s.headlights === 'high' ? 1 : 0,
      left: pulse && (s.hazards || s.indicator === 'left') ? 1 : 0,
      right: pulse && (s.hazards || s.indicator === 'right') ? 1 : 0,
      brake: s.brake ? 1 : 0,
      reverse: s.reverse ? 1 : 0,
      rearFog: s.rearFog && low ? 1 : 0,
    };
  }
}

const SLOT_STYLE = {
  positionFront: { color: 0xe9f4ff, intensity: 2.4 },
  tail: { color: 0xff1720, intensity: 2.5 },
  low: { color: 0xeaf3ff, intensity: 4.5 },
  high: { color: 0xf0f6ff, intensity: 6 },
  left: { color: 0xff7900, intensity: 4 },
  right: { color: 0xff7900, intensity: 4 },
  brake: { color: 0xff0711, intensity: 5 },
  reverse: { color: 0xeef5ff, intensity: 3.8 },
  rearFog: { color: 0xff0711, intensity: 5.5 },
};

// Project the unchanged local vertices onto assembled vehicle width (world Z).
// This works for baked GLB meshes and rotated/scaled parent hierarchies alike.
export function sequenceProjection(mesh, fallbackSide = 'left', sharedWorldRange = null) {
  mesh.updateWorldMatrix(true, false);
  const points = mesh.geometry.attributes.position;
  const matrix = mesh.matrixWorld.elements;
  let minWorldZ = Infinity, maxWorldZ = -Infinity;
  for (let i = 0; i < points.count; i++) {
    const z = points.getX(i) * matrix[2] + points.getY(i) * matrix[6] +
      points.getZ(i) * matrix[10] + matrix[14];
    minWorldZ = Math.min(minWorldZ, z); maxWorldZ = Math.max(maxWorldZ, z);
  }
  if(sharedWorldRange){
    minWorldZ=sharedWorldRange.min;maxWorldZ=sharedWorldRange.max;
  }
  const centerZ = (minWorldZ + maxWorldZ) / 2;
  const side = Math.abs(centerZ) > .00001 ? (centerZ > 0 ? 'left' : 'right') : fallbackSide;
  const sign = side === 'left' ? 1 : -1;
  const axis = new THREE.Vector3(matrix[2], matrix[6], matrix[10]).multiplyScalar(sign);
  let min = Infinity, max = -Infinity;
  const position = new THREE.Vector3();
  for (let i = 0; i < points.count; i++) {
    const coordinate = position.fromBufferAttribute(points, i).dot(axis);
    min = Math.min(min, coordinate); max = Math.max(max, coordinate);
  }
  if(sharedWorldRange){
    // Split lamp segments keep one vehicle-width sweep. Subtract the node's
    // world translation because the shader projects local vertex positions.
    const a=sign*(sharedWorldRange.min-matrix[14]);
    const b=sign*(sharedWorldRange.max-matrix[14]);
    min=Math.min(a,b);max=Math.max(a,b);
  }
  return { axis, min, max, span: Math.max(1e-7, max - min), side, centerWorldZ: centerZ };
}

function sequenceMaterial(material, projection) {
  const uniforms = {
    su7SequenceAxis: { value: projection.axis },
    su7SequenceRange: { value: new THREE.Vector2(projection.min, 1 / projection.span) },
    su7SequencePrefix: { value: 0 },
    su7SequenceEnabled: { value: 0 },
  };
  const previousCompile = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    previousCompile.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `uniform vec3 su7SequenceAxis;
uniform vec2 su7SequenceRange;
varying float vSu7SequenceCoordinate;
` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
      `#include <begin_vertex>
vSu7SequenceCoordinate = (dot(position, su7SequenceAxis) - su7SequenceRange.x) * su7SequenceRange.y;`);
    shader.fragmentShader = `uniform float su7SequencePrefix;
uniform float su7SequenceEnabled;
varying float vSu7SequenceCoordinate;
` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
float su7SequenceMask = su7SequencePrefix <= 0.0 ? 0.0 :
  (su7SequencePrefix >= 0.999 ? 1.0 :
  1.0 - smoothstep(su7SequencePrefix - 0.012, su7SequencePrefix + 0.012, vSu7SequenceCoordinate));
totalEmissiveRadiance *= mix(1.0, su7SequenceMask, su7SequenceEnabled);`);
  };
  material.customProgramCacheKey = () => `${previousKey}|su7-sequence-width-v1`;
  material.needsUpdate = true;
  return uniforms;
}

export class VehicleLights {
  constructor(parts, slots = {}) {
    this.targets = [];
    this.spots = [];
    this.last = '';
    this.sequencePhase = 0;
    const targetByMesh = new Map();
    for (const [slotName, ids] of Object.entries(slots)) {
      const sequenceRole = { sequenceLeft: 'left', sequenceRight: 'right' }[slotName];
      const role = sequenceRole || slotName;
      if (!SLOT_STYLE[role] || !Array.isArray(ids)) continue;
      let sharedWorldRange=null;
      if(sequenceRole){
        const sequenceBox=new THREE.Box3();
        for(const id of ids){
          const source=parts.get(id);
          if(source){source.anchor.updateWorldMatrix(true,true);sequenceBox.expandByObject(source.node);}
        }
        if(!sequenceBox.isEmpty())sharedWorldRange={min:sequenceBox.min.z,max:sequenceBox.max.z};
      }
      for (const id of ids) {
        const part = parts.get(id);
        if (!part) continue;
        part.node.traverse(mesh => {
          if (!mesh.isMesh) return;
          let record = targetByMesh.get(mesh);
          if (!record) {
            const original = mesh.material;
            const materials = (Array.isArray(original) ? original : [original]).map(m => m.clone());
            mesh.material = Array.isArray(original) ? materials : materials[0];
            record = { mesh, original, materials, roles: [] };
            this.targets.push(record); targetByMesh.set(mesh, record);
          }
          if (!record.roles.includes(role)) record.roles.push(role);
          if (sequenceRole && !record.sequence) {
            const projection = sequenceProjection(mesh, sequenceRole, sharedWorldRange);
            record.sequence = { role, prefix: 0,
              uniforms: record.materials.map(material => sequenceMaterial(material, projection)) };
          }
        });
        if ((role === 'low' || role === 'high') && (id.endsWith('-optic') || !ids.some(item=>item.endsWith('-optic'))))
          this.addSpot(part, role);
      }
    }
  }
  addSpot(part, role) {
    part.anchor.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(part.node);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const target = center.clone().add(new THREE.Vector3(role === 'low' ? -5 : -10, role === 'low' ? -.65 : -.30, 0));
    const light = new THREE.SpotLight(0xf4f7ff, 0, role === 'low' ? 25 : 35, role === 'low' ? .43 : .25, .65, 2);
    light.name = `demo-${role}-${part.meta?.id || part.anchor.name}`;
    light.visible = false;
    light.castShadow = true;
    light.shadow.mapSize.set(512, 512);
    light.shadow.camera.near = .02;
    light.shadow.camera.far = light.distance;
    light.shadow.bias = -.00005;
    light.shadow.normalBias = .005;
    light.position.copy(part.anchor.worldToLocal(center));
    light.target.position.copy(part.anchor.worldToLocal(target));
    part.anchor.add(light, light.target);
    this.spots.push({ role, light, parent: part.anchor });
  }
  update(outputs, seconds = 0) {
    this.sequencePhase = Math.max(0, seconds) % .84;
    let sequenceChanged = false;
    for (const target of this.targets) {
      const sequence = target.sequence;
      if (!sequence) continue;
      const active = (outputs[sequence.role] || 0) > 0;
      const prefix = active ? Math.min(1, this.sequencePhase / .30) : 0;
      if (prefix !== sequence.prefix) sequenceChanged = true;
      sequence.prefix = prefix;
      for (const uniforms of sequence.uniforms) {
        uniforms.su7SequencePrefix.value = prefix;
        uniforms.su7SequenceEnabled.value = active ? 1 : 0;
      }
    }
    const signature = JSON.stringify(outputs);
    if (signature === this.last) return sequenceChanged;
    this.last = signature;
    for (const target of this.targets) {
      const role = target.roles.reduce((best, next) =>
        (outputs[next] || 0) * SLOT_STYLE[next].intensity >
        (outputs[best] || 0) * SLOT_STYLE[best].intensity ? next : best, target.roles[0]);
      const level = outputs[role] || 0;
      for (const material of target.materials) {
        if (!material.emissive) continue;
        material.emissive.setHex(SLOT_STYLE[role].color);
        material.emissiveIntensity = level * SLOT_STYLE[role].intensity;
        material.toneMapped = true;
      }
    }
    for (const { role, light } of this.spots) {
      light.intensity = (outputs[role] || 0) * (role === 'low' ? 1200 : 2200);
      light.visible = light.intensity > 0;
    }
    return true;
  }
  dispose() {
    for (const { mesh, original, materials } of this.targets) {
      mesh.material = original;
      materials.forEach(material => material.dispose());
    }
    for (const { light, parent } of this.spots) {
      parent.remove(light, light.target); light.dispose();
    }
  }
}

export function paintMaterials(parts) {
  const found = new Set();
  for (const { node } of parts.values()) node.traverse(mesh => {
    if (!mesh.isMesh) return;
    for (const material of (Array.isArray(mesh.material) ? mesh.material : [mesh.material])) {
      if (/V3.*(海湾蓝|参考亮蓝)|SU7 Gulf Blue lacquer|Gulf blue metallic/.test(material.name))
        found.add(material);
    }
  });
  return [...found];
}

export function namedMaterials(parts, names = []) {
  const wanted = new Set(names);
  const found = new Set();
  for (const { node } of parts.values()) node.traverse(mesh => {
    if (!mesh.isMesh) return;
    for (const material of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]))
      if (wanted.has(material.name)) found.add(material);
  });
  return [...found];
}

export function applyInterior(materials, option) {
  for (const material of materials)
    material.userData.originalUpholsteryColor ||= material.color.toArray();
  if (option?.original) {
    for (const material of materials)
      material.color.fromArray(material.userData.originalUpholsteryColor);
    return materials.length > 0;
  }
  const linear = option?.colorLinear || option?.linear;
  if (!Array.isArray(linear) || linear.length !== 3 ||
      !linear.every(value => Number.isFinite(value) && value >= 0 && value <= 1)) return false;
  for (const material of materials)
    material.color.setRGB(...linear.map((value, i) =>
      value * material.userData.originalUpholsteryColor[i]), THREE.LinearSRGBColorSpace);
  return materials.length > 0;
}

export function applyPaint(materials, option) {
  const linear = option?.colorLinear || option?.linear;
  if (!Array.isArray(linear) || linear.length !== 3 ||
      !linear.every(value => Number.isFinite(value) && value >= 0 && value <= 1)) return false;
  for (const material of materials) {
    material.color.setRGB(...linear, THREE.LinearSRGBColorSpace);
    // Retain the source micro-normal and roughness maps for every colour.
    if (Number.isFinite(option.metalness)) {
      material.metalness = option.metalness;
      // The source packed B channel is zero (dielectric binder), so it cannot
      // be retained as a multiplier for an appearance-fit metallic variant.
      if (material.metalnessMap) {
        material.metalnessMap = null;
        material.needsUpdate = true;
      }
    }
    if (Number.isFinite(option.roughness)) {
      // The source map G is centred on .26, exported with a factor of one.
      // Preserve its spatial microvariation instead of multiplying .26 twice.
      material.roughness = option.roughness / (material.roughnessMap ? .26 : 1);
    }
    if ('clearcoat' in material && Number.isFinite(option.clearcoat)) material.clearcoat = option.clearcoat;
    if ('clearcoatRoughness' in material && Number.isFinite(option.clearcoatRoughness))
      material.clearcoatRoughness = option.clearcoatRoughness;
  }
  return materials.length > 0;
}

function element(tag, text, attributes = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

export function createVehicleControls({
  container, parts, paintOptions = [], lightingSlots = {}, onChange = () => {},
  audio = new VehicleAudio(), initialPaintId = null,
  interiorOptions = [], interiorMaterialNames = [],
} = {}) {
  if (!container || !parts) throw new Error('Vehicle controls require a container and loaded parts.');
  const state = new VehicleState();
  const lights = new VehicleLights(parts, lightingSlots);
  const paints = paintMaterials(parts);
  const upholstery = namedMaterials(parts, interiorMaterialNames);
  const list = Array.isArray(paintOptions) ? paintOptions : (paintOptions.groups || []).flatMap(group =>
    (group.colors || []).map(color => ({ ...color, group: group.id, groupLabel: group.label,
      notes: color.notes || group.description })));
  const options = new Map(list.map(option => [option.id, option]));
  const interiorList = Array.isArray(interiorOptions) ? interiorOptions : interiorOptions.colors || [];
  const interiors = new Map(interiorList.map(option => [option.id, option]));
  const listeners = [];
  const controls = [];
  let elapsed = 0, disposed = false;
  const buttonState = [];
  const listen = (node, event, fn, options) => {
    node.addEventListener(event, fn, options);
    listeners.push(() => node.removeEventListener(event, fn, options));
  };
  const colorSection = element('section', '', { class: 'vehicle-colors' });
  colorSection.append(element('p', '车身配色', { class: 'section-label' }));
  const colorName = element('p', '海湾蓝', { class: 'vehicle-color-name' });
  const colorNote = element('p', '同一首代 Max 几何，仅切换漆面外观。', { class: 'small' });
  const colorButtons = new Map();
  const groups = new Map();
  for (const option of list) {
    const group = option.groupLabel || option.group || '配色';
    if (!groups.has(group)) {
      const groupNode = element('div', '', { class: 'paint-group' });
      groupNode.append(element('p', group, { class: 'small' }));
      const swatches = element('div', '', { class: 'paint-swatches', role: 'group', 'aria-label': group });
      groupNode.append(swatches); colorSection.append(groupNode); groups.set(group, swatches);
    }
    const button = element('button', '', {
      type: 'button', class: 'paint-swatch', 'aria-label': option.name,
      'aria-pressed': 'false', title: `${option.name}${option.year ? ` · ${option.year}` : ''}`,
      'data-paint': option.id,
    });
    button.style.setProperty('--swatch', option.swatch || '#617e88');
    button.append(element('span', '', { class: 'swatch-chip', 'aria-hidden': 'true' }),
      element('span', option.name));
    listen(button, 'click', () => selectPaint(option.id));
    colorButtons.set(option.id, button); groups.get(group).append(button);
  }
  colorSection.append(colorName, colorNote); container.append(colorSection);

  const interiorButtons = new Map();
  const interiorName = element('p', '银河灰内饰', { class: 'vehicle-color-name' });
  if (interiorList.length) {
    const interiorSection = element('section', '', { class: 'vehicle-interiors' });
    interiorSection.append(element('p', '座舱配色', { class: 'section-label' }));
    const swatches = element('div', '', { class: 'paint-swatches', role: 'group', 'aria-label': '座舱皮面配色' });
    for (const option of interiorList) {
      const node = element('button', '', {
        type: 'button', class: 'paint-swatch', 'aria-label': option.name,
        'aria-pressed': 'false', title: option.name, 'data-interior': option.id,
      });
      node.style.setProperty('--swatch', option.swatch || '#8d847c');
      node.append(element('span', '', { class: 'swatch-chip', 'aria-hidden': 'true' }),
        element('span', option.name));
      node.disabled = !upholstery.length;
      listen(node, 'click', () => selectInterior(option.id));
      swatches.append(node); interiorButtons.set(option.id, node);
    }
    interiorSection.append(swatches, interiorName, element('p',
      '同一座舱皮面外观配色；保留纹理、缝线和法线。', { class: 'small' }));
    container.append(interiorSection);
  }

  const operation = element('section', '', { class: 'vehicle-operation' });
  operation.append(element('p', '灯光与声音', { class: 'section-label' }));
  const unavailable = element('p', '完整回装后可使用车辆交互。', { class: 'small', role: 'status' });
  unavailable.hidden = true;
  operation.append(unavailable);
  function button(label, name, value, { hold = false } = {}) {
    const node = element('button', label, { type: 'button', 'data-vehicle': name, 'aria-pressed': 'false' });
    controls.push(node);
    buttonState.push({ node, active: s => s[name] === value });
    if (hold) {
      const press = event => {
        if (event.button !== undefined && event.button !== 0 || !state.available) return;
        event.preventDefault();
        if (event.pointerId !== undefined) {
          node.setPointerCapture?.(event.pointerId);
        }
        set(name, true);
      };
      const release = () => {
        state.set(name, false);
        sync();
      };
      listen(node, 'pointerdown', press);
      listen(node, 'pointerup', release);
      listen(node, 'pointercancel', release);
      listen(node, 'lostpointercapture', release);
      listen(node, 'keydown', event => {
        if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) press(event);
      });
      listen(node, 'keyup', event => {
        if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); release(); }
      });
      listen(node, 'blur', release);
    } else listen(node, 'click', () => {
      const s = state.snapshot();
      set(name, typeof value === 'boolean' ? !s[name]
        : name === 'indicator' && s[name] === value ? 'off' : value);
    });
    return node;
  }
  const headRow = element('div', '', { class: 'vehicle-buttons', role: 'group', 'aria-label': '前灯模式' });
  for (const [value, label] of [['off','关闭'],['position','示宽灯'],['low','近光灯'],['high','远光灯']])
    headRow.append(button(label, 'headlights', value));
  operation.append(headRow);
  const lampRow = element('div', '', { class: 'vehicle-buttons', role: 'group', 'aria-label': '信号灯' });
  lampRow.append(button('左转向', 'indicator', 'left'), button('右转向', 'indicator', 'right'),
    button('双闪', 'hazards', true), button('制动灯 · 按住', 'brake', true, { hold: true }));
  if (lightingSlots.reverse?.length) lampRow.append(button('倒车灯', 'reverse', true));
  if (lightingSlots.rearFog?.length) lampRow.append(button('后雾灯', 'rearFog', true));
  operation.append(lampRow);

  const audioRow = element('div', '', { class: 'vehicle-buttons', role: 'group', 'aria-label': '合成声音试听' });
  const enableAudio = element('button', '开启声音', { type: 'button', 'data-vehicle': 'audio', 'aria-pressed': 'false' });
  controls.push(enableAudio);
  listen(enableAudio, 'click', async () => {
    if (audio.enabled) audio.disable();
    else await audio.enable();
    if (!state.available || disposed) audio.disable();
    sync();
  });
  audioRow.append(enableAudio, button('喇叭 · 按住', 'horn', true, { hold: true }),
    button('低速行人提示音', 'avas', true), button('泊车蜂鸣', 'parking', true));
  operation.append(audioRow);
  const speed = element('input', '', {
    type: 'range', min: '0', max: '20', step: '1', value: '8',
    'aria-label': '提示音演示速度，公里每小时', 'data-vehicle': 'speed',
  });
  const speedText = element('output', '8 km/h');
  const speedLabel = element('label', '提示音演示速度 ', { class: 'vehicle-slider' });
  speedLabel.append(speed, speedText); operation.append(speedLabel); controls.push(speed);
  listen(speed, 'input', () => set('speed', Number(speed.value)));
  const distance = element('input', '', {
    type: 'range', min: '.15', max: '2', step: '.05', value: '1.2',
    'aria-label': '模拟泊车距离，米', 'data-vehicle': 'parkingDistance',
  });
  const distanceText = element('output', '1.20 m');
  const distanceLabel = element('label', '模拟泊车距离 ', { class: 'vehicle-slider' });
  distanceLabel.append(distance, distanceText); operation.append(distanceLabel); controls.push(distance);
  listen(distance, 'input', () => set('parkingDistance', Number(distance.value)));
  const soundStatus = element('p', '声音未开启', { class: 'small', role: 'status', 'data-audio-status': '' });
  operation.append(soundStatus, element('p',
    '声音为本地合成演示，并非原厂录音。速度与距离仅控制提示音；车辆不在道路上行驶。', { class: 'small' }));
  container.append(operation);

  function sync() {
    const s = state.snapshot();
    for (const { node, active } of buttonState) {
      const enabled = active(s);
      node.classList.toggle('active', enabled);
      node.setAttribute('aria-pressed', String(enabled));
    }
    for (const node of controls) node.disabled = !s.available;
    const fog = controls.find(node => node.dataset.vehicle === 'rearFog');
    if (fog) fog.disabled = !s.available || !['low', 'high'].includes(s.headlights);
    unavailable.hidden = s.available;
    enableAudio.textContent = audio.enabled ? '关闭声音' : '开启声音';
    enableAudio.setAttribute('aria-pressed', String(audio.enabled));
    enableAudio.classList.toggle('active', audio.enabled);
    soundStatus.textContent = audio.enabled ? '声音已开启 · 按住喇叭或选择提示音试听' : audio.status;
    speed.value = s.speed; distance.value = s.parkingDistance;
    speedText.textContent = `${s.speed} km/h`; distanceText.textContent = `${s.parkingDistance.toFixed(2)} m`;
    audio.setState({ horn: s.horn, avas: s.avas, reverse: s.reverse && s.avas,
      parking: s.parking, speed: s.speed, parkingDistance: s.parkingDistance });
    lights.update(state.outputs(elapsed), elapsed);
    audio.update(elapsed);
    onChange();
  }
  function set(name, value) {
    if (['reverse', 'rearFog'].includes(name) && !lightingSlots[name]?.length) return false;
    const changed = state.set(name, value);
    if (changed) sync();
    return changed;
  }
  function selectPaint(id) {
    const option = options.get(id);
    if (!option || !applyPaint(paints, option)) return false;
    colorName.textContent = `${option.name}${option.year ? ` · ${option.year}` : ''}`;
    colorNote.textContent = option.notes || '按官方外观资料拟合，非厂家光谱色值。';
    for (const [key, node] of colorButtons) {
      const selected = key === id;
      node.classList.toggle('active', selected); node.setAttribute('aria-pressed', String(selected));
    }
    onChange(); return true;
  }
  function selectInterior(id) {
    const option = interiors.get(id);
    if (!option || !applyInterior(upholstery, option)) return false;
    interiorName.textContent = option.name;
    for (const [key, node] of interiorButtons) {
      const selected = key === id;
      node.classList.toggle('active', selected); node.setAttribute('aria-pressed', String(selected));
    }
    onChange(); return true;
  }
  function reset({ disableAudio = true } = {}) {
    state.reset();
    if (disableAudio) audio.disable(); else audio.stopAll();
    sync();
  }
  const blur = () => reset();
  const visibility = () => { if (document.hidden) reset(); };
  listen(window, 'blur', blur);
  listen(document, 'visibilitychange', visibility);
  // Canvas keyboard shortcuts do not steal arrows/space from UI controls.
  listen(window, 'keydown', event => {
    if (/INPUT|SELECT|TEXTAREA|BUTTON|A/.test(event.target?.tagName) || event.repeat || event.altKey ||
        event.ctrlKey || event.metaKey || event.target?.isContentEditable) return;
    if (event.code === 'KeyH') { event.preventDefault(); set('horn', true); }
    if (event.code === 'KeyB') { event.preventDefault(); set('brake', true); }
  });
  listen(window, 'keyup', event => {
    if (event.code === 'KeyH') set('horn', false);
    if (event.code === 'KeyB') set('brake', false);
  });
  const initial = options.get(initialPaintId) || list.find(option => option.name.includes('海湾蓝'));
  if (initial) {
    colorName.textContent = `${initial.name}${initial.year ? ` · ${initial.year}` : ''}`;
    colorNote.textContent = initial.notes || '保留海湾蓝材质。';
    colorButtons.get(initial.id)?.classList.add('active');
    colorButtons.get(initial.id)?.setAttribute('aria-pressed', 'true');
  }
  const originalInterior = interiorList.find(option => option.original);
  if (originalInterior) {
    interiorName.textContent = originalInterior.name;
    interiorButtons.get(originalInterior.id)?.classList.add('active');
    interiorButtons.get(originalInterior.id)?.setAttribute('aria-pressed', 'true');
  }
  sync();
  return {
    set, selectPaint, selectInterior, reset,
    setAvailable(available) {
      const changed = state.available !== !!available;
      state.setAvailable(available);
      if (!available && changed) audio.disable();
      if (changed) sync();
    },
    isAnimating() {
      const s=state.value;
      return state.available && (s.hazards || s.indicator!=='off' || (audio.enabled && (s.avas || s.parking || s.horn)));
    },
    update(dt) {
      if (disposed) return false;
      elapsed += Math.min(.1, Math.max(0, dt));
      const changed = lights.update(state.outputs(elapsed), elapsed);
      audio.update(elapsed);
      return changed;
    },
    dispose() {
      disposed = true;
      listeners.forEach(remove => remove());
      audio.dispose(); lights.dispose(); container.replaceChildren();
    },
  };
}
