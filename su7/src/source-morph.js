// Only maps a declared motion interval to morph targets authored in Blender.
function assertFiniteProgress(actionId, progress) {
  if (!Number.isFinite(progress))
    throw new Error(`Invalid source morph progress: ${actionId}`);
}

export function sourceMorphWeight(definition, progress) {
  assertFiniteProgress(definition.actionId, progress);
  const t=Math.max(0,Math.min(1,(progress-definition.start)/(definition.end-definition.start)));
  return t*t*(3-2*t);
}

export function sourceMorphWeights(definition,progress) {
  assertFiniteProgress(definition.actionId, progress);
  const names=definition.targets||[];
  const marks=definition.keyframes;
  if(!Array.isArray(marks))return null;
  if(marks.length!==names.length||marks.length<2||marks[0]!==0||marks.at(-1)!==1||
    marks.some((value,index)=>!Number.isFinite(value)||value<0||value>1||
      index>0&&value<=marks[index-1]))
    throw new Error(`Invalid source morph keyframes: ${definition.actionId}`);
  const value=Math.max(0,Math.min(1,progress));
  const weights=names.map(()=>0);
  if(value<=marks[0])return weights;
  else if(value>=marks.at(-1))weights[weights.length-1]=1;
  else {
    const next=marks.findIndex(mark=>mark>=value);
    const start=marks[next-1],span=marks[next]-start;
    const mix=(value-start)/span;
    weights[next-1]=1-mix;weights[next]=mix;
  }
  return weights;
}

export function applySourceMorph(part, motion) {
  const definition=part.meta.sourceMorph;
  if (!definition) return;
  if(!Array.isArray(definition.targets)||!definition.targets.length)
    throw new Error(`Missing source morph targets: ${part.meta.id}`);
  const state=motion.actions.get(definition.actionId);
  const limit=state?.definition.angleRadians??1;
  const raw=state?Math.max(0,Math.min(1,state.angle/limit)):0;
  // ModelMotion applies this easing to pose endpoints. The Blender interval
  // is defined against that actual geometric progress, not UI elapsed angle.
  const progress=state?.definition.type==='pose'?raw*raw*(3-2*raw):raw;
  const targets=sourceMorphWeights(definition,progress);
  part.node.traverse(mesh=>{
    if (!mesh.isMesh) return;
    for (let target=0;target<definition.targets.length;target++) {
      const name=definition.targets[target];
      const index=mesh.morphTargetDictionary?.[name];
      if (index===undefined) throw new Error(`Missing Blender shape key ${part.meta.id}: ${name}`);
      mesh.morphTargetInfluences[index]=targets?targets[target]:sourceMorphWeight(definition,progress);
    }
  });
}
