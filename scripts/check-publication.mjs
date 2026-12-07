import { readFile, readdir, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const inventory = JSON.parse(await readFile(path.join(root, 'publication-allowlist.json'), 'utf8'));
const allowed = new Set(inventory.files);
const failures = [];
const privateName = /(?:^|\/)(?:\.env(?:\.|$)|blender|scenes|reports|evidence|private|backups)(?:\/|$)|\.(?:blend\d*|py|ps1|sqlite\d*|db|pem|key|pfx|p12|map)$/i;
const secrets = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['credential', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16})\b/],
  ['workstation path', /\b[A-Z]:[\\/](?:Users|GPT|blender)[\\/]|\/(?:Users|home)\/[^\s/]+\//i],
];

async function walk(dir, prefix = '') {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!prefix && ['.git', 'node_modules', 'dist'].includes(entry.name)) continue;
    const name = prefix + entry.name;
    if (entry.isSymbolicLink()) { failures.push(`${name}: symbolic link`); continue; }
    if (entry.isDirectory()) files.push(...await walk(path.join(dir, entry.name), name + '/'));
    else files.push(name);
  }
  return files;
}

function glbDocument(buffer, name) {
  if (buffer.readUInt32LE(0) !== 0x46546c67 || buffer.readUInt32LE(8) !== buffer.length)
    throw new Error(`${name}: invalid GLB`);
  return JSON.parse(buffer.subarray(20, 20 + buffer.readUInt32LE(12)).toString());
}

function inspectText(text, name) {
  for (const [label, expression] of secrets)
    if (expression.test(text)) failures.push(`${name}: ${label}`);
  if ((name.startsWith('su7/') || name.startsWith('public/su7/') || name.includes('/su7/')) &&
      /__WORKSHOP__|__workshop\b|exteriorApproval|authorizedCorrectedMeshes|v5CorrectionMeshes|localFile|user-approved|用户已验收/.test(text))
    failures.push(`${name}: internal metadata`);
}

async function inspectFile(file, relative) {
  if (privateName.test(relative)) failures.push(`${relative}: excluded file type or directory`);
  const size = (await stat(file)).size;
  if (size >= 100 * 1024 * 1024) failures.push(`${relative}: exceeds repository file limit`);
  if (/\.glb$/i.test(relative)) {
    const doc = glbDocument(await readFile(file), relative);
    inspectText(JSON.stringify(doc), relative);
    if (relative.includes('su7/')) {
      if (doc.buffers?.some(buffer => buffer.uri) || doc.images?.some(image => image.uri))
        failures.push(`${relative}: external GLB dependency`);
      if (JSON.stringify(doc).includes('mi-badge-ink')) failures.push(`${relative}: excluded logo texture`);
      for (const node of doc.nodes || [])
        if (Object.keys(node.extras || {}).some(key => key !== 'web_id')) failures.push(`${relative}: non-runtime node extras`);
      for (const mesh of doc.meshes || [])
        if (Object.keys(mesh.extras || {}).some(key => key !== 'targetNames')) failures.push(`${relative}: non-runtime mesh extras`);
    }
  } else if (/\.(?:html|js|mjs|css|json|yml|yaml|md|txt)$/i.test(relative)) {
    inspectText(await readFile(file, 'utf8'), relative);
  }
}

const working = await walk(root);
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
for (const name of new Set([...working, ...tracked]))
  if (!allowed.has(name)) failures.push(`${name}: outside publication allowlist`);
for (const name of allowed)
  if (!working.includes(name)) failures.push(`${name}: allowlisted file missing`);
for (const name of working) await inspectFile(path.join(root, name), name);

const built = await walk(path.join(root, 'dist'));
for (const name of built) {
  const staticAsset = allowed.has('public/' + name);
  const generated = /^(?:index\.html|su7\/index\.html|assets\/[A-Za-z0-9_.-]+\.(?:js|css))$/.test(name);
  if (!staticAsset && !generated) failures.push(`dist/${name}: unexpected build output`);
  await inspectFile(path.join(root, 'dist', name), 'dist/' + name);
  if (name.endsWith('.js')) {
    const text = await readFile(path.join(root, 'dist', name), 'utf8');
    if (/__WORKSHOP__|__workshop\b|sourceMappingURL/.test(text)) failures.push(`dist/${name}: private diagnostic or source map`);
  }
}

if (failures.length) {
  for (const failure of [...new Set(failures)]) console.error(failure);
  process.exitCode = 1;
} else console.log(`Publication check passed: ${working.length} allowlisted files; ${built.length} build files.`);
