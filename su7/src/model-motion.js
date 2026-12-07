// Pure pose math: renderer and DOM are deliberately outside this module.
const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n));
const smooth = t => (t = clamp(t), t * t * (3 - 2 * t));
const mul = (a, b) => [
  a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],
  a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
  a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],
  a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2],
];
const inverse = q => [-q[0], -q[1], -q[2], q[3]];
const normalize = q => { const n = Math.hypot(...q); return q.map(v => v / n); };
const rotate = (v, q) => mul(mul(q, [...v, 0]), inverse(q)).slice(0, 3);

export function interpolatePose(a, b, t) {
  t = clamp(t);
  let qa = normalize(a.quaternion), qb = normalize(b.quaternion);
  let dot = qa.reduce((sum, v, i) => sum + v * qb[i], 0);
  if (dot < 0) { qb = qb.map(v => -v); dot = -dot; }
  let quaternion;
  if (dot > .9995) quaternion = normalize(qa.map((v, i) => v + (qb[i] - v) * t));
  else {
    const theta = Math.acos(clamp(dot, -1, 1)), divisor = Math.sin(theta);
    quaternion = qa.map((v, i) =>
      (v * Math.sin((1-t)*theta) + qb[i]*Math.sin(t*theta)) / divisor);
  }
  return {
    position: a.position.map((v, i) => v + (b.position[i] - v) * t),
    quaternion,
    scale: a.scale.map((v, i) => v + (b.scale[i] - v) * t),
  };
}

export function rotatePose(pose, pivot, axis, angle) {
  const length = Math.hypot(...axis);
  if (!(length > 0)) throw new Error('Action axis cannot be zero.');
  const q = [...axis.map(v => v / length * Math.sin(angle / 2)), Math.cos(angle / 2)];
  return {
    position: rotate(pose.position.map((v, i) => v - pivot[i]), q).map((v, i) => v + pivot[i]),
    quaternion: normalize(mul(q, pose.quaternion)),
    scale: [...pose.scale],
  };
}

export function attachedPose(rest, ownerRest, ownerNow) {
  const localPosition = rotate(rest.position.map((v, i) => v - ownerRest.position[i]),
    inverse(normalize(ownerRest.quaternion))).map((v, i) => v / ownerRest.scale[i]);
  return {
    position: rotate(localPosition.map((v, i) => v * ownerNow.scale[i]),
      normalize(ownerNow.quaternion)).map((v, i) => v + ownerNow.position[i]),
    quaternion: normalize(mul(mul(ownerNow.quaternion, inverse(ownerRest.quaternion)), rest.quaternion)),
    scale: rest.scale.map((v, i) => v * ownerNow.scale[i] / ownerRest.scale[i]),
  };
}

function validatePose(p, label) {
  for (const [key, size] of [['position',3], ['quaternion',4], ['scale',3]]) {
    if (!Array.isArray(p?.[key]) || p[key].length !== size || !p[key].every(Number.isFinite))
      throw new Error(`${label}: invalid ${key}`);
  }
  if (Math.hypot(...p.quaternion) < .000001 || p.scale.some(v => Math.abs(v) < 1e-9))
    throw new Error(`${label}: quaternion or scale is zero`);
}

export class ModelMotion {
  constructor(manifest) {
    if (!Array.isArray(manifest.parts) || !manifest.parts.length) throw new Error('Manifest has no parts.');
    this.parts = new Map();
    for (const part of manifest.parts) {
      if (!part.id || this.parts.has(part.id)) throw new Error(`Duplicate/missing part id: ${part.id}`);
      for (const key of ['assembled','exploded','board']) validatePose(part[key], `${part.id}.${key}`);
      this.parts.set(part.id, part);
    }
    for (const part of this.parts.values()) {
      const seen = new Set([part.id]);
      let owner = part.ownerId;
      while (owner) {
        if (!this.parts.has(owner) || seen.has(owner)) throw new Error(`Invalid owner chain: ${part.id}`);
        seen.add(owner); owner = this.parts.get(owner).ownerId;
      }
    }
    this.rootIds = [...this.parts.values()].filter(p => !p.ownerId).map(p => p.id);
    if (manifest.assemblyOrder !== undefined) {
      const order=manifest.assemblyOrder;
      if (!Array.isArray(order) || order.length!==this.rootIds.length ||
          new Set(order).size!==order.length || order.some(id=>!this.rootIds.includes(id)))
        throw new Error('assemblyOrder must name each physical root exactly once.');
      this.rootIds=[...order];
    }
    // A deployable part can sit on a moving carrier while remaining an
    // independent piece in exploded layouts (e.g. spoiler on trunk lid).
    for (const part of this.parts.values()) {
      if (!part.carrierId) continue;
      if (part.ownerId || !this.rootIds.includes(part.carrierId))
        throw new Error(`Carrier must connect physical roots: ${part.id}`);
      const seen=new Set([part.id]);
      let carrier=part.carrierId;
      while(carrier) {
        if(seen.has(carrier))throw new Error(`Invalid carrier chain: ${part.id}`);
        seen.add(carrier);carrier=this.parts.get(carrier)?.carrierId;
      }
    }
    this.actions = new Map();
    for (const action of manifest.actions || []) {
      if (!action.id || this.actions.has(action.id) || !['hinge','spin','pose'].includes(action.type))
        throw new Error(`Invalid action: ${action.id}`);
      if (!Array.isArray(action.partIds) || !action.partIds.length ||
          action.partIds.some(id => !this.rootIds.includes(id))) throw new Error(`Action must name roots: ${action.id}`);
      if (!Array.isArray(action.pivot) || action.pivot.length !== 3 ||
          !action.pivot.every(Number.isFinite) || !Array.isArray(action.axis) ||
          action.axis.length !== 3 || !action.axis.every(Number.isFinite) ||
          Math.hypot(...action.axis) < .000001) throw new Error(`Invalid pivot/axis: ${action.id}`);
      if (action.type === 'pose') {
        validatePose(action.endpointPose, `${action.id}.endpointPose`);
        if (action.partIds.length !== 1) throw new Error(`Pose action must name one root: ${action.id}`);
      }
      this.actions.set(action.id, { definition: action, angle: 0, enabled: false });
    }
    this.stage = 0; this.targetStage = 0; this.pendingStage = null;
    this.assembly = null; this.lastProgress = 0;
  }

  get isSettled() { return !this.assembly && this.pendingStage === null && this.stage === this.targetStage; }
  get actionsClosed() { return [...this.actions.values()].every(a => !a.enabled && Math.abs(a.angle) < 1e-5); }
  get isAnimating() {
    return !this.isSettled || [...this.actions.values()].some(state =>
      state.enabled && state.definition.type === 'spin' ||
      state.angle !== (state.enabled ? (Number.isFinite(state.definition.angleRadians)
        ? state.definition.angleRadians : 1.1) : 0));
  }

  setStage(stage) {
    if (this.assembly || ![0,1,2].includes(stage)) return false;
    for (const state of this.actions.values()) {
      state.enabled = false;
      state.angle = Math.atan2(Math.sin(state.angle), Math.cos(state.angle));
    }
    this.pendingStage = stage; this.lastProgress = 0;
    if (this.actionsClosed) { this.targetStage = stage; this.pendingStage = null; }
    return true;
  }

  toggleAction(id) {
    const action = this.actions.get(id);
    if (!action || !this.isSettled || this.stage !== 0) return false;
    action.enabled = !action.enabled;
    if (!action.enabled) action.angle = Math.atan2(Math.sin(action.angle), Math.cos(action.angle));
    return true;
  }

  beginAssembly(seconds = 8) {
    if (!this.isSettled || this.stage !== 2 || !this.actionsClosed) return false;
    const duration = clamp(Number(seconds) || 8, 1, 60);
    this.assembly = { elapsed: 0, duration, pieceSeconds: this.rootIds.length === 1 ? duration : Math.min(.65, duration),
      origins: new Map(this.rootIds.map(id => [id, this.pose(id)])) };
    this.lastProgress = 0;
    return true;
  }

  amountFor(index) {
    if (!this.assembly) return 1;
    const { elapsed, duration, pieceSeconds } = this.assembly;
    const start = this.rootIds.length > 1 ? index / (this.rootIds.length - 1) * (duration - pieceSeconds) : 0;
    return clamp((elapsed - start) / pieceSeconds);
  }

  update(dt) {
    dt = Number.isFinite(Number(dt)) ? Math.max(0, Number(dt)) : 0;
    if (!dt || !this.isAnimating) return false;
    const gain = 1 - Math.exp(-9 * dt);
    for (const state of this.actions.values()) {
      const action = state.definition;
      if (state.enabled && action.type === 'spin') {
        state.angle = (state.angle + (Number.isFinite(action.speed) ? action.speed : 1) * dt) % (Math.PI*2);
      } else {
        const target = state.enabled ? (Number.isFinite(action.angleRadians) ? action.angleRadians : 1.1) : 0;
        state.angle += (target - state.angle) * gain;
        if (Math.abs(target - state.angle) < 1e-5) state.angle = target;
      }
    }
    if (this.pendingStage !== null && this.actionsClosed) {
      this.targetStage = this.pendingStage; this.pendingStage = null;
    }
    if (this.assembly) {
      this.assembly.elapsed = Math.min(this.assembly.duration, this.assembly.elapsed + dt);
      this.lastProgress = this.assembly.elapsed / this.assembly.duration;
      if (this.lastProgress === 1) {
        this.assembly = null; this.stage = this.targetStage = 0; this.pendingStage = null;
      }
    } else {
      this.stage += (this.targetStage - this.stage) * (1 - Math.exp(-5.5 * dt));
      if (Math.abs(this.targetStage - this.stage) < 1e-4) this.stage = this.targetStage;
    }
    return true;
  }

  pose(id) {
    const part = this.parts.get(id);
    if (!part) throw new Error(`Unknown part: ${id}`);
    if (part.ownerId) return attachedPose(part.assembled,
      this.parts.get(part.ownerId).assembled, this.pose(part.ownerId));
    if (this.assembly) {
      return interpolatePose(this.assembly.origins.get(id), part.assembled,
        smooth(this.amountFor(this.rootIds.indexOf(id))));
    }
    let pose = this.stage <= 1
      ? interpolatePose(part.assembled, part.exploded, smooth(this.stage))
      : interpolatePose(part.exploded, part.board, smooth(this.stage - 1));
    for (const state of this.actions.values()) {
      if (state.angle && state.definition.partIds.includes(id)) {
        pose = state.definition.type === 'pose'
          ? interpolatePose(pose, state.definition.endpointPose, smooth(state.angle))
          : rotatePose(pose, state.definition.pivot, state.definition.axis, state.angle);
      }
    }
    if (this.stage === 0 && part.carrierId) {
      const carrier=this.parts.get(part.carrierId);
      pose=attachedPose(pose,carrier.assembled,this.pose(carrier.id));
    }
    return pose;
  }

  snapshot() {
    return {
      stage: this.stage, targetStage: this.pendingStage ?? this.targetStage,
      busy: !this.isSettled, assembling: !!this.assembly,
      progress: this.lastProgress,
      installed: this.assembly ? this.rootIds.filter((_, i) => this.amountFor(i) === 1).length
        : this.stage === 0 ? this.rootIds.length : 0,
      total: this.rootIds.length,
      actions: Object.fromEntries([...this.actions].map(([id, state]) =>
        [id, { enabled: state.enabled, angle: state.angle, type: state.definition.type }])),
    };
  }
}
