/**
 * Taraash was called Cutroom before: settings made for it in the environment (CUTROOM_CLOUD_URL
 * and the like) keep working under the new names (TARAASH_*). The old names are removed, so a
 * secret handed over under one doesn't stay behind for the programs the app runs.
 */
for (const [k, v] of Object.entries(process.env)) {
  if (!k.startsWith('CUTROOM_')) continue;
  const now = `TARAASH_${k.slice('CUTROOM_'.length)}`;
  if (process.env[now] === undefined && v !== undefined) process.env[now] = v;
  delete process.env[k];
}

export {};
