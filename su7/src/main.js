import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ModelMotion } from './model-motion.js';
import { applySourceMorph } from './source-morph.js';
import { selectRepresentation, representationAssets, representationLink } from './model-selection.js';
import { createVehicleControls } from './vehicle-controls.js';
import {clippingForDepthRange,depthRange} from './studio-rendering.js';
import { ENVIRONMENTS, createShowcaseEnvironments } from './showcase-environments.js';
import './style.css';

const $ = id => document.getElementById(id);
const host = $('canvas-host');
const scene = new THREE.Scene();
scene.background = new THREE.Color('#eae9e3');
scene.fog = new THREE.Fog(scene.background, 20, 30);
const camera = new THREE.PerspectiveCamera(34, 1, .001, 100);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.domElement.setAttribute('aria-label', '可旋转、缩放和选择部件的三维模型');
renderer.domElement.tabIndex = 0;
host.append(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = .075;
controls.maxPolarAngle = Math.PI * .82;
controls.autoRotateSpeed = .45;
const ambient=new THREE.HemisphereLight(0xf4f7fa, 0x747574, .12);
scene.add(ambient);
const key = new THREE.DirectionalLight(0xfaf8f5, .8);
key.castShadow = true;
key.shadow.mapSize.set(4096, 4096);
key.shadow.bias = -.0004;
key.shadow.normalBias = .008;
key.shadow.radius = 4;
scene.add(key, key.target);
const fill = new THREE.DirectionalLight(0xe5eef8, .15);
scene.add(fill);
const environments = createShowcaseEnvironments({renderer,scene,ambient,key,fill,requestRender:()=>{
  updateEnvironmentStatus();
  if(ready) fitShadowCamera();
  requestRender();
}});
const environmentReady = environments.preload('studio');
const model = new THREE.Group();
scene.add(model);
const selectionBox = new THREE.Box3Helper(new THREE.Box3(), 0xbc562f);
selectionBox.visible = false;
selectionBox.material.transparent = true;
selectionBox.material.opacity = .6;
selectionBox.material.depthTest = false;
selectionBox.renderOrder = 8;
scene.add(selectionBox);
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const parts = new Map();
const groupVisibility = new Map();
let displayMode = 'all';
const currentModelBounds = new THREE.Box3();
const orbitOffset = new THREE.Vector3(), goalOffset = new THREE.Vector3();
const orbitRotation = new THREE.Quaternion(), orbitStep = new THREE.Quaternion();
let manifest, motion, ready = false, floor, initialBounds, selectedId = null;
let viewName = 'hero', framing = null, followStage = false, frameClock = 0;
let width = 1, height = 1, modelRadius = 1, lastTime = performance.now(), uiClock = 0;
let needsRender = true, frameRequest = 0;
let boundsDirty = true;
const boundsCache = new THREE.Box3();
const framingPoints = [];
function requestRender() {
  needsRender = true;
  if (!frameRequest && !document.hidden) frameRequest = requestAnimationFrame(renderFrame);
}
let vehicle=null,vehicleOptions=null,panelTab='colors',environment='studio',inspection=null;
let inspectionRoots=null;
const serviceAutoOpened=new Map();
const serviceInspections = {
  'inspect-battery-lid': {group:'battery',view:'serviceTop'},
  'inspect-battery-lower': {group:'battery',view:'underbody',requires:['battery-bottom']},
  'battery-bottom': {group:'battery',view:'underbody'},
  'inspect-rear-motor': {group:'powertrain',view:'serviceMotor',
    roots:['rear-drive-motor','rear-drive-motor-cover-0','rear-drive-rotor','rear-drive-stator']},
  'inspect-inverter-lid': {group:'powertrain',view:'serviceTop',
    roots:['rear-drive-inverter','rear-drive-inverter-lid','rear-drive-inverter-control-board']},
  'inspect-inverter-board': {group:'powertrain',view:'serviceTop',requires:['inspect-inverter-lid'],
    roots:['rear-drive-inverter','rear-drive-inverter-lid','rear-drive-inverter-control-board']},
  'inspect-boost-pdu': {group:'powertrain',view:'serviceTop',roots:['boost-pdu','boost-pdu-lid']},
};
const viewDirections = {
  hero: new THREE.Vector3(-1.4, .47, 1.65).normalize(),
  frunk: new THREE.Vector3(-1.3, 1.12, .64).normalize(),
  trunk: new THREE.Vector3(1.3, .75, .8).normalize(),
  front: new THREE.Vector3(-1, .08, 0).normalize(),
  side: new THREE.Vector3(0, .08, 1).normalize(),
  rear: new THREE.Vector3(1, .1, -.03).normalize(),
  cabin: new THREE.Vector3(-.65, 1.15, -1).normalize(),
  underbody: new THREE.Vector3(-.8, -.85, -1.25).normalize(),
  serviceTop: new THREE.Vector3(-.9, 1.5, 1.1).normalize(),
  serviceMotor: new THREE.Vector3(.35, .45, 1.5).normalize(),
};

function isObjectVisible(object) {
  for (let current = object; current; current = current.parent)
    if (!current.visible) return false;
  return true;
}
function visibleBounds() {
  if (boundsDirty) {
    model.updateMatrixWorld(true);
    boundsCache.makeEmpty();
    framingPoints.length = 0;
    const transformed = new THREE.Box3();
    model.traverse(object => {
      if (!object.isMesh || !isObjectVisible(object)) return;
      if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
      boundsCache.union(transformed.copy(object.geometry.boundingBox).applyMatrix4(object.matrixWorld));
      const box = object.geometry.boundingBox;
      for (const x of [box.min.x,box.max.x]) for (const y of [box.min.y,box.max.y]) for (const z of [box.min.z,box.max.z])
        framingPoints.push(new THREE.Vector3(x,y,z).applyMatrix4(object.matrixWorld));
    });
    boundsDirty = false;
  }
  return boundsCache.clone();
}
function resize() {
  width = Math.max(1, host.clientWidth); height = Math.max(1, host.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height; camera.updateProjectionMatrix();
  requestRender();
  if (ready) fitModel(false);
}
new ResizeObserver(resize).observe(host);
controls.addEventListener('start', () => { framing = null; followStage = false; requestRender(); });
controls.addEventListener('change', requestRender);
function fitModel(instant = false) {
  camera.fov=34;
  camera.updateProjectionMatrix();
  model.updateMatrixWorld(true);
  const box = visibleBounds();
  if (box.isEmpty()) return;
  const storageView = viewName === 'frunk' || viewName === 'trunk';
  const points = storageView ? framingPoints.filter(p => viewName === 'frunk' ? p.x < -.65 : p.x > .85) : framingPoints;
  if (storageView && points.length) box.setFromPoints(points);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  // Small service assemblies need a closer orbit limit than the whole car.
  // Otherwise OrbitControls clamps the camera before the framing goal and
  // the camera remains permanently in the "framing" state.
  controls.minDistance=inspectionRoots?Math.max(.025,Math.min(modelRadius*.08,sphere.radius*.5)):modelRadius*.08;
  const vertical = THREE.MathUtils.degToRad(camera.fov) / 2;
  const horizontal = Math.atan(Math.tan(vertical) * camera.aspect);
  const target = sphere.center.clone();
  const direction = viewDirections[viewName];
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0), direction).normalize();
  const up = new THREE.Vector3().crossVectors(direction, right).normalize();
  let distance = 0;
  for (const point of points) {
        const relative = point.clone().sub(target);
        distance = Math.max(distance, relative.dot(direction) +
          Math.max(Math.abs(relative.dot(right))/Math.tan(horizontal),
            Math.abs(relative.dot(up))/Math.tan(vertical)));
      }
  distance = Math.max(distance * 1.10, sphere.radius * 1.45);
  const room=environmentCameraBounds();
  if(room){
    let clearance=Infinity;
    for(const axis of ['x','y','z']) {
      if(Math.abs(direction[axis])>1e-6)
        clearance=Math.min(clearance,((direction[axis]>0?room.max[axis]:room.min[axis])-target[axis])/direction[axis]);
    }
    if(clearance>0&&distance>clearance){
      camera.fov=Math.min(110,THREE.MathUtils.radToDeg(2*Math.atan(Math.tan(vertical)*distance/clearance)));
      camera.updateProjectionMatrix();
      distance=clearance;
    }
  }
  framing = { target, position: target.clone().addScaledVector(viewDirections[viewName], distance) };
  requestRender();
  if (instant) {
    camera.position.copy(framing.position); controls.target.copy(framing.target);
    controls.update(); framing = null;
  }
}
function setView(name) {
  if (!ready || !viewDirections[name]) return false;
  viewName = name; fitModel(false);
  for (const button of document.querySelectorAll('[data-view]')) {
    const active = button.dataset.view === name;
    button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
  }
  return true;
}
function setStage(stage) {
  if (!ready || !motion.setStage(Number(stage))) return false;
  serviceAutoOpened.clear();
  // A full teardown request should show every part, even after a service
  // button isolated a small internal assembly.
  if(inspection || inspectionRoots)setDisplayMode('all');
  vehicle?.setAvailable(Number(stage)===0 && motion.isSettled);
  followStage = true; controls.autoRotate = false; $('autorotate').checked = false;
  updateUI(); requestRender(); return true;
}
function beginAssembly(seconds = manifest?.presentation?.assemblySeconds ?? 8) {
  if (!ready || !motion.beginAssembly(seconds)) return false;
  vehicle?.setAvailable(false);
  followStage = true; controls.autoRotate = false; $('autorotate').checked = false;
  selectPart(null); updateUI(); requestRender(); return true;
}
function toggleAction(id) {
  if (!ready || !motion.toggleAction(id)) return false;
  const service=serviceInspections[id];
  const opening=motion.actions.get(id).enabled;
  if(service){
    if(opening){
      const autoOpened=[];
      for(const required of service.requires||[]){
        if(motion.actions.has(required) && !motion.actions.get(required).enabled){
          motion.toggleAction(required);autoOpened.push(required);
        }
      }
      serviceAutoOpened.set(id,autoOpened);
    }else{
      for(const required of serviceAutoOpened.get(id)||[]){
        if(motion.actions.get(required)?.enabled)motion.toggleAction(required);
      }
      serviceAutoOpened.delete(id);
      for(const [dependent,definition] of Object.entries(serviceInspections)){
        if(definition.requires?.includes(id) && motion.actions.get(dependent)?.enabled){
          motion.toggleAction(dependent);serviceAutoOpened.delete(dependent);
        }
      }
    }
    setPanelTab('assembly');
    if(environment==='showroom')setEnvironment('studio');
    inspectGroup(service.group,{roots:service.roots,view:service.view});
    if(opening)selectPart(motion.actions.get(id).definition.partIds[0]);
  }else if(inspection || inspectionRoots){
    setDisplayMode('all');
  }
  // Opening a large panel changes the silhouette. Include its travel in
  // framing so the action remains visible with narrow camera aspects.
  followStage = true;
  updateUI(); requestRender(); return true;
}

function selectPart(id) {
  selectedId = id && parts.has(id) ? id : null;
  const part = parts.get(selectedId);
  const inferredAttachments = part ? [...parts.values()].filter(item =>
    item.meta.id !== selectedId && item.meta.geometryBasis === 'inferred' &&
    physicalOwner(item.meta.id) === selectedId) : [];
  selectionBox.visible = !!part;
  $('selection-title').textContent = part?.meta.name || part?.meta.id || '选择一个部件';
  $('selection-info').textContent = part
    ? [part.meta.group || '独立部件',part.meta.id,
       part.meta.geometryBasis==='inferred' ? '推定结构' :
       part.meta.geometryBasis==='unknown' ? '结构待确认' :
       part.meta.geometryBasis==='measured' ? '实测尺寸' :
       part.meta.geometryBasis==='source-cad' ? '源 CAD' :
       part.meta.geometryBasis==='observed' ? '资料可见' : '',
       part.meta.geometryNotes || '',
       inferredAttachments.length ? `含 ${inferredAttachments.length} 个推定附件：${[...new Set(inferredAttachments.map(item=>item.meta.name))].slice(0,3).join('、')}` : ''].filter(Boolean).join(' · ')
    : '点击模型，查看名称、所属总成和证据等级。';
  if (part) selectionBox.box.setFromObject(part.anchor);
  requestRender();
}
const interiorGroups = new Set(['interior','powertrain','battery','suspension','brakes','chassis']);
const underbodyGroups = new Set(['chassis','battery','powertrain','suspension','brakes','wheels']);
function setPanelTab(name) {
  if(!['colors','vehicle','assembly','evidence'].includes(name))return false;
  panelTab=name;
  $('vehicle-controls').hidden=!['colors','vehicle'].includes(name);
  for(const node of document.querySelectorAll('[data-panel]'))node.hidden=node.dataset.panel!==name;
  for(const node of document.querySelectorAll('[data-panels]'))node.hidden=!node.dataset.panels.split(' ').includes(name);
  for(const node of document.querySelectorAll('[data-panel-tab]')) {
    const active=node.dataset.panelTab===name;
    node.classList.toggle('active',active);node.setAttribute('aria-pressed',String(active));
  }
  return true;
}
function updateEnvironmentStatus() {
  const state = environments.snapshot();
  const label = $('environment-label');
  const loading = state.loading && !state.ready;
  document.body.dataset.environment = state.displayed || state.id;
  label.classList.toggle('visually-hidden', !loading && !state.error);
  label.textContent = state.error ? `${state.error}，请再次点击背景按钮重试。`
    : loading ? `正在加载${state.label}…` : state.label;
}
function setEnvironment(name) {
  if (name === 'night') name = 'showroom';
  if (!ENVIRONMENTS[name]) return false;
  environment = name;
  environments.apply(name,floor);
  updateEnvironmentStatus();
  for (const node of document.querySelectorAll('button[data-environment]')) {
    const active = node.dataset.environment === name;
    node.classList.toggle('active',active); node.setAttribute('aria-pressed',String(active));
  }
  if (ready) fitShadowCamera();
  requestRender();
  return true;
}
function setSceneLighting(enabled) {
  const value = environments.setLightingEnabled(enabled);
  $('scene-lighting').setAttribute('aria-pressed',String(value));
  $('scene-lighting').textContent = value ? '场景照明 · 开' : '场景照明 · 关';
  renderer.shadowMap.needsUpdate = true;
  requestRender();
  return value;
}
function setPanelOpen(open) {
  document.body.classList.toggle('panel-collapsed', !open);
  $('panel-toggle').setAttribute('aria-expanded',String(open));
  $(open ? 'panel-close' : 'panel-toggle').focus({preventScroll:true});
  if (open && matchMedia('(max-width:800px)').matches)
    $('control-panel').scrollIntoView({behavior:'smooth',block:'start'});
}
function inspectGroup(group,{roots=null,view=null}={}) {
  if(!ready)return false;
  const groups=group==='suspension'?['suspension','brakes','wheels','chassis']:
    group==='powertrain'?['powertrain']:group==='battery'?['battery']:['interior'];
  displayMode='all';inspection=group;inspectionRoots=roots?new Set(roots):null;
  for(const key of groupVisibility.keys())groupVisibility.set(key,groups.includes(key));
  for(const node of $('group-filters').querySelectorAll('button')){
    const active=groups.includes(node.dataset.group);
    node.classList.toggle('active',active);node.setAttribute('aria-pressed',String(active));
  }
  applyVisibility();
  for(const node of document.querySelectorAll('[data-inspect]')){
    const active=node.dataset.inspect===group;
    node.classList.toggle('active',active);node.setAttribute('aria-pressed',String(active));
  }
  viewName=view||(group==='interior'?'cabin':'hero');fitModel(false);
  if(floor)floor.visible=group!=='battery'&&viewName!=='underbody';
  return true;
}
function groupLabel(group) {
  return ({
    body:'车身', glass:'玻璃', doors:'车门', wheels:'车轮', brakes:'制动',
    chassis:'底盘', battery:'电池包', powertrain:'电驱', suspension:'悬架',
    interior:'座舱', lighting:'灯具', trim:'饰件',
  })[group] || group || '未分类';
}
function matchesDisplay(meta) {
  if(inspectionRoots && !inspectionRoots.has(physicalOwner(meta.id)))return false;
  if (displayMode === 'all') return true;
  const g = meta.group || '';
  return (displayMode === 'interior' ? interiorGroups : underbodyGroups).has(g);
}
function applyVisibility() {
  boundsDirty = true;
  for (const part of parts.values()) {
    const group = part.meta.group || '未分类';
    part.node.visible = groupVisibility.get(group) !== false && matchesDisplay(part.meta);
  }
  if (selectedId && !parts.get(selectedId)?.node.visible) selectPart(null);
  if (floor) floor.visible = displayMode !== 'underbody' && inspection!=='battery' && viewName!=='underbody';
  renderer.shadowMap.needsUpdate = true;
  if(ready)fitShadowCamera();
  requestRender();
}
function buildGroupFilters() {
  const root = $('group-filters');
  root.replaceChildren();
  const groups = [...new Set([...parts.values()].map(({meta}) => meta.group || '未分类'))]
    .sort((a,b) => groupLabel(a).localeCompare(groupLabel(b), 'zh-CN'));
  for (const group of groups) {
    groupVisibility.set(group, true);
    const button = document.createElement('button');
    button.type = 'button'; button.dataset.group = group; button.classList.add('active');
    button.textContent = groupLabel(group);
    button.setAttribute('aria-pressed', 'true');
    button.addEventListener('click', () => {
      inspection=null;inspectionRoots=null;
      groupVisibility.set(group, groupVisibility.get(group) === false);
      const on = groupVisibility.get(group) !== false;
      button.classList.toggle('active', on); button.setAttribute('aria-pressed', String(on));
      applyVisibility();
    });
    root.append(button);
  }
}
function setDisplayMode(mode) {
  if (!ready || !['all','interior','underbody'].includes(mode)) return false;
  displayMode = mode;
  inspection=null;inspectionRoots=null;
  for(const node of document.querySelectorAll('[data-inspect]')){
    node.classList.remove('active');node.setAttribute('aria-pressed','false');
  }
  for (const group of groupVisibility.keys()) groupVisibility.set(group, true);
  for (const button of $('group-filters').querySelectorAll('button')) {
    button.classList.add('active'); button.setAttribute('aria-pressed', 'true');
  }
  for (const button of document.querySelectorAll('[data-display-mode]')) {
    const active = button.dataset.displayMode === mode;
    button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
  }
  applyVisibility();
  if (mode === 'interior') setView('cabin');
  else if (mode === 'underbody') setView('underbody');
  else setView('hero');
  return true;
}
function physicalOwner(id) {
  let meta = parts.get(id)?.meta;
  while (meta?.ownerId) meta = parts.get(meta.ownerId)?.meta;
  return meta?.id || null;
}
let press = null;
renderer.domElement.addEventListener('pointerdown', event => {
  press = { x: event.clientX, y: event.clientY };
});
renderer.domElement.addEventListener('pointerup', event => {
  if (!ready || !press || Math.hypot(event.clientX-press.x, event.clientY-press.y) > 6) return;
  press = null;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.set((event.clientX-rect.left)/rect.width*2-1, -(event.clientY-rect.top)/rect.height*2+1);
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObject(model, true).find(item => isObjectVisible(item.object));
  let object = hit?.object;
  while (object && !object.userData.workshopId) object = object.parent;
  const hitId=object?.userData.workshopId;
  if(hitId?.startsWith('trunk-lid-inner-close-button')&&motion.isSettled&&motion.stage===0&&
    motion.snapshot().actions['open-trunk']?.enabled){
    toggleAction('open-trunk');
    return;
  }
  selectPart(physicalOwner(object?.userData.workshopId));
});
renderer.domElement.addEventListener('pointercancel', () => { press = null; });
for (const button of document.querySelectorAll('[data-stage]'))
  button.addEventListener('click', () => setStage(Number(button.dataset.stage)));
for (const button of document.querySelectorAll('[data-view]'))
  button.addEventListener('click', () => setView(button.dataset.view));
for (const button of document.querySelectorAll('[data-display-mode]'))
  button.addEventListener('click', () => setDisplayMode(button.dataset.displayMode));
for(const button of document.querySelectorAll('[data-panel-tab]'))
  button.addEventListener('click',()=>setPanelTab(button.dataset.panelTab));
for(const button of document.querySelectorAll('button[data-environment]'))
  button.addEventListener('click',()=>setEnvironment(button.dataset.environment));
for(const button of document.querySelectorAll('[data-inspect]'))
  button.addEventListener('click',()=>inspectGroup(button.dataset.inspect));
$('panel-toggle').addEventListener('click',()=>setPanelOpen(document.body.classList.contains('panel-collapsed')));
$('panel-close').addEventListener('click',()=>setPanelOpen(false));
$('scene-lighting').addEventListener('click',()=>setSceneLighting(!environments.snapshot().lightingEnabled));
for (const button of document.querySelectorAll('[data-quick-action]')) {
  button.addEventListener('click',()=>{
    if (toggleAction(button.dataset.quickAction)) {
      const opened = motion.actions.get(button.dataset.quickAction).enabled;
      setView(opened ? (button.dataset.quickAction==='open-bonnet'?'frunk':'trunk') : 'hero');
    }
  });
}
$('assemble').addEventListener('click', () => beginAssembly());
$('reset-view').addEventListener('click', () => { if (ready) {setDisplayMode('all');setView('hero');} });
$('autorotate').addEventListener('change', event => {
  framing = null; followStage = false; controls.autoRotate = event.target.checked; requestRender();
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') selectPart(null);
  if (event.key === 'Home' && ready && !/INPUT|TEXTAREA|SELECT/.test(event.target.tagName)) {
    event.preventDefault(); fitModel(false);
  }
});

function updateUI() {
  if (!ready) return;
  const state = motion.snapshot();
  vehicle?.setAvailable(motion.isSettled && motion.stage===0);
  for (const button of document.querySelectorAll('[data-stage]')) {
    const active = Number(button.dataset.stage) === state.targetStage;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active)); button.disabled = state.assembling;
  }
  $('assemble').disabled = !motion.isSettled || motion.stage !== 2;
  $('assemble').textContent = state.assembling ? '正在逐件组装…' : '自动组装';
  $('progress-bar').style.width = `${state.progress*100}%`;
  $('assembly-status').textContent = state.assembling
    ? `已归位 ${state.installed} / ${state.total} 件 · ${Math.round(state.progress*100)}%`
    : state.busy ? '正在平滑调整部件位置…'
    : state.progress === 1 ? `组装完成，${state.total} 件已全部归位。`
    : motion.stage === 2 ? `${state.total} 件已展开，点击自动组装查看复原过程。`
    : motion.stage === 1 ? '各总成已展开，可继续查看独立部件。'
    : '切换到全部分件后，可逐件自动回装。';
  for (const button of document.querySelectorAll('[data-action], [data-quick-action]')) {
    const active = state.actions[button.dataset.action || button.dataset.quickAction]?.enabled || false;
    button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
    button.disabled = !motion.isSettled || motion.stage !== 0;
  }
}
function makeStudio() {
  const center = initialBounds.getCenter(new THREE.Vector3());
  modelRadius = Math.max(.001, initialBounds.getBoundingSphere(new THREE.Sphere()).radius);
  const floorY = initialBounds.min.y - .0015;
  floor = new THREE.Mesh(new THREE.PlaneGeometry(modelRadius*600, modelRadius*600),
    new THREE.MeshStandardMaterial({color:'#eae9e3',roughness:.92,metalness:0}));
  floor.rotation.x = -Math.PI/2; floor.position.set(center.x, floorY, center.z);
  floor.receiveShadow = true; scene.add(floor);
  key.position.copy(center).add(new THREE.Vector3(-3,5,4).multiplyScalar(modelRadius));
  key.target.position.copy(center);
  fill.position.copy(center).add(new THREE.Vector3(3,2,-3).multiplyScalar(modelRadius));
  environments.apply(environment,floor);
  fitShadowCamera();
  renderer.shadowMap.needsUpdate = true;
  currentModelBounds.copy(initialBounds);
  controls.minDistance = modelRadius*.08; controls.maxDistance = modelRadius*60;
}
function fitShadowCamera() {
  if(!floor)return;
  const box=visibleBounds();
  if(box.isEmpty())return;
  const center=box.getCenter(new THREE.Vector3());
  const extent=box.getSize(new THREE.Vector3()).length();
  const direction=key.userData.lightDirection || new THREE.Vector3(-3,5,4).normalize();
  key.target.position.copy(center);
  key.position.copy(center).addScaledVector(direction,Math.max(10,extent*2));
  key.updateMatrixWorld(true);key.target.updateMatrixWorld(true);
  const shadowCamera=key.shadow.camera;
  shadowCamera.position.copy(key.position);shadowCamera.lookAt(center);shadowCamera.updateMatrixWorld(true);
  const projected=new THREE.Box3(),point=new THREE.Vector3();
  for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
    point.set(x,y,z);
    projected.expandByPoint(point.clone().applyMatrix4(shadowCamera.matrixWorldInverse));
    // Include the actual cast-shadow footprint on the lowered exploded floor.
    const drop=(y-floor.position.y)/direction.y;
    point.addScaledVector(direction,-drop);
    projected.expandByPoint(point.applyMatrix4(shadowCamera.matrixWorldInverse));
  }
  const margin=Math.max(.12,extent*.025);
  Object.assign(shadowCamera,{
    left:projected.min.x-margin,right:projected.max.x+margin,
    bottom:projected.min.y-margin,top:projected.max.y+margin,
    near:Math.max(.1,-projected.max.z-margin),far:-projected.min.z+margin,
  });
  shadowCamera.updateProjectionMatrix();renderer.shadowMap.needsUpdate=true;
}
function updateCameraClipping() {
  if(!ready)return;
  const box=visibleBounds();
  if(box.isEmpty())return;
  const range=depthRange(box,camera),clip=clippingForDepthRange(range.min,range.max,modelRadius);
  if (displayMode==='all' && !inspection && motion?.stage===0) {
    clip.near = Math.min(.06,clip.near);
    clip.far = Math.max(environment==='outdoor'?300:130,clip.far);
    scene.fog.near = environment==='outdoor'?65:85;
    scene.fog.far = environment==='outdoor'?200:180;
  } else {
    scene.fog.near=range.max+Math.max(.25,modelRadius*.2);scene.fog.far=clip.far*.96;
  }
  if(camera.near!==clip.near||camera.far!==clip.far){
    camera.near=clip.near;camera.far=clip.far;camera.updateProjectionMatrix();
  }
}
function environmentCameraBounds() {
  if (displayMode!=='all' || inspection || motion?.stage!==0) return null;
  const outdoor = environment==='outdoor';
  const side = outdoor?90:environment==='studio'?8.25:5.2;
  const low = new THREE.Vector3(outdoor?-90:environment==='studio'?-9.7:-25.5, .24, -side);
  const high = new THREE.Vector3(outdoor?90:environment==='studio'?9.1:25.5,outdoor?45:5.75,side);
  return new THREE.Box3(low,high);
}
function constrainEnvironmentCamera() {
  if(!ready)return;
  const room=environmentCameraBounds();
  if(!room)return;
  const before = camera.position.clone();
  camera.position.clamp(room.min,room.max);
  // Keep pan targets inside the same inhabitable room so repeated zoom and
  // orbit cannot pull the camera through a window or room boundary.
  controls.target.clamp(room.min,room.max);
  if (!before.equals(camera.position)) {
    camera.lookAt(controls.target);
    needsRender=true;
  }
}
function renderFrame(now) {
  frameRequest=0;
  const dt = Math.min(.05,Math.max(.001,(now-lastTime)/1000)); lastTime = now;
  if (ready) {
    if(vehicle?.update(dt))requestRender();
    if (motion.update(dt)) {
      for (const id of motion.rootIds) {
        const anchor = parts.get(id).anchor, pose = motion.pose(id);
        anchor.position.fromArray(pose.position); anchor.quaternion.fromArray(pose.quaternion);
        anchor.scale.fromArray(pose.scale);
      }
      for (const part of parts.values()) applySourceMorph(part,motion);
      model.updateMatrixWorld(true);
      boundsDirty = true;
      // Imported models need not sit at y=0. Follow the moving geometry,
      // including board layouts and arbitrary hinge poses.
      currentModelBounds.copy(visibleBounds());
      if (floor) floor.position.y = currentModelBounds.min.y - .0015;
      fitShadowCamera();
      if (selectedId) selectionBox.box.setFromObject(parts.get(selectedId).anchor);
      renderer.shadowMap.needsUpdate = true;
      requestRender();
    }
    frameClock += dt;
    if (followStage && frameClock > .1) {
      fitModel(false); frameClock = 0;
      const actionStillMoving = [...motion.actions.values()].some(state =>
        !(state.enabled && state.definition.type === 'spin') &&
        Math.abs(state.angle-(state.enabled ? (state.definition.angleRadians ?? 1.1) : 0)) > 1e-4);
      if (motion.isSettled && !actionStillMoving) followStage = false;
    }
    if (framing) {
      requestRender();
      const amount = 1-Math.exp(-5*dt);
      // Orbit around the target instead of a straight line through the model
      // when switching from the rear to a front view.
      orbitOffset.copy(camera.position).sub(controls.target);
      goalOffset.copy(framing.position).sub(framing.target);
      const distance = THREE.MathUtils.lerp(orbitOffset.length(), goalOffset.length(), amount);
      orbitRotation.setFromUnitVectors(orbitOffset.normalize(), goalOffset.normalize());
      orbitStep.identity().slerp(orbitRotation, amount);
      orbitOffset.applyQuaternion(orbitStep).multiplyScalar(distance);
      controls.target.lerp(framing.target, amount);
      camera.position.copy(controls.target).add(orbitOffset);
      if (camera.position.distanceTo(framing.position) < modelRadius*.001 &&
          controls.target.distanceTo(framing.target) < modelRadius*.001) framing = null;
    }
    uiClock += dt;
    if (uiClock > .1) { updateUI(); uiClock = 0; }
  }
  const controlsChanged = controls.update(dt);
  constrainEnvironmentCamera();
  if (controlsChanged || needsRender) {
    updateCameraClipping();
    environments.setSceneryVisible(displayMode==='all' && !inspection && motion?.stage===0,
      displayMode!=='underbody' && inspection!=='battery' && viewName!=='underbody');
    renderer.render(scene, camera);
    needsRender = false;
  }
  if (ready && (motion.isAnimating || framing || followStage || controls.autoRotate || vehicle?.isAnimating())) requestRender();
}

document.addEventListener('visibilitychange', () => {
  lastTime=performance.now();
  if(document.hidden){cancelAnimationFrame(frameRequest);frameRequest=0;}else requestRender();
});
resize();
requestRender();

async function loadModel() {
  const assetRoot = new URL('./assets/', location.href);
  const optionsResponse=await fetch(`${assetRoot}vehicle-options.json`);
  if(!optionsResponse.ok)throw new Error('车辆配色与功能资料加载失败');
  vehicleOptions=await optionsResponse.json();
  const configResponse = await fetch(`${assetRoot}representations.json`);
  if (!configResponse.ok) throw new Error(`表现形式配置加载失败 (${configResponse.status})`);
  const representationConfig = await configResponse.json();
  const representation = selectRepresentation(representationConfig, location.search);
  const assets = representationAssets(representation, assetRoot, location.href);
  const nav = $('representations');
  for (const item of representationConfig.models) {
    const link = document.createElement('a');
    link.href = representationLink(item.id, location.href);
    link.textContent = item.label || item.id;
    link.dataset.model = item.id;
    if (item.id === representation.id) link.setAttribute('aria-current', 'page');
    nav.append(link);
  }
  $('representations-section').hidden = representationConfig.models.length < 2;
  const manifestResponse = await fetch(assets.manifest);
  if (!manifestResponse.ok) throw new Error(`模型清单加载失败 (${manifestResponse.status})`);
  manifest = await manifestResponse.json();
  if (manifest.version !== 1 || manifest.units !== 'metres' || manifest.coordinateSystem !== 'three-y-up')
    throw new Error('模型清单需要 version 1、米制与 three-y-up 坐标。');
  motion = new ModelMotion(manifest);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(assets.asset, event => {
    $('loading').textContent = event.total
      ? `正在加载模型… ${Math.round(event.loaded/event.total*100)}%` : '正在加载模型与表面材质…';
  });
  gltf.scene.updateMatrixWorld(true);
  const exportedNodes = new Map();
  gltf.scene.traverse(node => {
    if (node.userData.web_id !== undefined) {
      const id = String(node.userData.web_id);
      if (exportedNodes.has(id)) throw new Error(`GLB 存在重复部件 ID：${id}`);
      exportedNodes.set(id, node);
    }
  });
  for (const meta of manifest.parts) {
    const node = exportedNodes.get(meta.id) || gltf.scene.getObjectByName(meta.nodeName);
    if (!node) throw new Error(`GLB 缺少清单部件：${meta.id}`);
    const anchor = new THREE.Group();
    anchor.name = meta.id; anchor.userData.workshopId = meta.id;
    anchor.position.fromArray(meta.assembled.position);
    anchor.quaternion.fromArray(meta.assembled.quaternion);
    anchor.scale.fromArray(meta.assembled.scale);
    model.add(anchor); anchor.updateWorldMatrix(true, false);
    // attach preserves the exact GLB world frame, including export rounding.
    // Resetting the node transform here would silently lose imported offsets.
    anchor.attach(node);
    node.traverse(mesh => {
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mesh.castShadow = !materials.some(m => m.transmission > 0 || m.transparent);
      mesh.receiveShadow = true;
      for (const material of materials) {
        material.envMapIntensity = .85;
        // Retain source maps, colour and optics. Only opaque-transmission glass
        // is depth written; alpha decals retain their exported alpha workflow.
        if (material.transmission > .5 && material.opacity === 1 && !material.alphaMap) {
          material.transparent = false; material.depthWrite = true;
        }
        if(meta.id==='light-005'||meta.id==='light-006')material.emissiveIntensity=0;
      }
    });
    parts.set(meta.id, { meta, anchor, node });
    applySourceMorph(parts.get(meta.id),motion);
  }
  model.updateMatrixWorld(true);
  for (const part of parts.values()) {
    if (part.meta.ownerId) parts.get(part.meta.ownerId).anchor.attach(part.anchor);
  }
  model.updateMatrixWorld(true);
  initialBounds = new THREE.Box3().setFromObject(model);
  if (initialBounds.isEmpty()) throw new Error('模型没有可见几何。');
  await environmentReady;
  makeStudio();
  $('part-count').textContent = [
    representation.id !== 'default' ? representation.label || representation.id : null,
    `${motion.rootIds.length} 件独立部件`,
  ].filter(Boolean).join(' · ');
  for (const action of manifest.actions || []) {
    const button = document.createElement('button');
    button.type = 'button'; button.dataset.action = action.id;
    button.textContent = action.label || action.id;
    if(serviceInspections[action.id]){
      button.dataset.serviceGroup=serviceInspections[action.id].group;
      button.title='自动隔离并聚焦对应总成，再展示拆盖动作';
    }
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => toggleAction(action.id));
    $('actions').append(button);
  }
  $('actions-section').hidden = !motion.actions.size;
  buildGroupFilters();
  const lampConfig=await fetch(`${assetRoot}vehicle-lighting.json`).then(r=>{
    if(!r.ok)throw new Error('灯光映射加载失败');
    return r.json();
  });
  vehicle=createVehicleControls({
    container:$('vehicle-controls'),parts,paintOptions:vehicleOptions,
    initialPaintId:vehicleOptions.defaultPaintId,lightingSlots:lampConfig.slots,
    interiorOptions:vehicleOptions.interiors||[],
    interiorMaterialNames:['interior4.001'],
    onChange:()=>{renderer.shadowMap.needsUpdate=true;requestRender();},
  });
  for(const node of $('vehicle-controls').children){
    node.dataset.panel=node.classList.contains('vehicle-operation')?'vehicle':'colors';
  }
  const cabinTools=document.createElement('div');
  cabinTools.className='vehicle-buttons';
  for(const [label,fn] of [['查看座舱',()=>inspectGroup('interior')],['返回整车',()=>setDisplayMode('all')]]){
    const button=document.createElement('button');button.type='button';button.textContent=label;
    button.addEventListener('click',fn);cabinTools.append(button);
  }
  $('vehicle-controls').querySelector('.vehicle-interiors')?.append(cabinTools);
  setPanelTab(panelTab);
  for(const source of vehicleOptions.sources||[]){
    if(!/^https?:\/\//i.test(source.url||''))continue;
    const link=document.createElement('a');
    link.href=source.url;link.textContent=source.title||source.label||source.id;
    link.target='_blank';link.rel='noopener noreferrer';
    $('evidence-links').append(link);
  }
  $('evidence-summary').textContent = manifest.provenance?.description ||
    '外形按官方尺寸与公开多视图资料建立；无法从资料确认的内件会保留“推定”标记。';
  const credit = manifest.credit || {};
  $('credit').textContent = [credit.text,credit.license].filter(Boolean).join(' · ');
  if (typeof credit.url === 'string' && /^https?:\/\//i.test(credit.url)) {
    const link = document.createElement('a');
    link.href = credit.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.textContent = ' 来源'; $('credit').append(link);
  }
  ready = true; boundsDirty=true; fitModel(true); updateUI(); $('loading').hidden = true; requestRender();
}
loadModel().catch(error => {
  console.error(error);
  $('loading').textContent = `模型加载失败：${error.message}`;
});
