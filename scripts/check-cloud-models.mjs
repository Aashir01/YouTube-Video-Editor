#!/usr/bin/env node
// Check that every model in Taraash Cloud's catalog still exists on OpenRouter (models get
// retired). Free: it reads OpenRouter's public model list, no requests are billed.
//   node scripts/check-cloud-models.mjs            the built-in catalog
//   CLOUD_MODELS=models.json node scripts/...      your own catalog file
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let catalog;
if (process.env.CLOUD_MODELS) catalog = JSON.parse(fs.readFileSync(process.env.CLOUD_MODELS, 'utf8'));
else {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '-e', "import('./src/cloud/catalog.ts').then((m) => console.log(JSON.stringify(m.DEFAULT_MODELS)))"], { cwd: root, encoding: 'utf8' });
  catalog = JSON.parse(r.stdout);
}
const res = await fetch('https://openrouter.ai/api/v1/models');
if (!res.ok) throw new Error(`OpenRouter answered ${res.status}`);
const live = new Map((await res.json()).data.map((m) => [m.id, m]));
let missing = 0;
for (const m of catalog) {
  for (const id of [...m.route, ...(m.visionRoute ?? [])]) {
    const found = live.get(id);
    if (!found) missing++;
    const price = found ? `$${(Number(found.pricing.prompt) * 1e6).toFixed(2)} in / $${(Number(found.pricing.completion) * 1e6).toFixed(2)} out per M` : '';
    const vision = found && m.vision && m.visionRoute?.includes(id) && !found.architecture?.input_modalities?.includes('image') ? '  (no image input!)' : '';
    console.log(`${found ? 'ok     ' : 'MISSING'} ${m.id.padEnd(30)} ${id.padEnd(36)} ${price}${vision}`);
  }
}
console.log(missing ? `\n${missing} model(s) are gone from OpenRouter: update src/cloud/catalog.ts (or your CLOUD_MODELS file).` : '\nAll catalog models are available.');
process.exit(missing ? 1 : 0);
