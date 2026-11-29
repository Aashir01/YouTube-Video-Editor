#!/usr/bin/env node
// End-to-end tests in a real browser: starts Taraash on a temporary data folder next to a scripted
// AI model, runs the suites one after another and prints a summary.
//
//   npm run test:e2e                     all suites
//   npm run test:e2e -- canvas shorts    some suites
//   npm run test:e2e -- --keep           keep the temporary data folder for inspection
//
// Needs FFmpeg (for the fixtures) and Playwright's Chromium (`npx playwright install chromium`).
// Set TARAASH_E2E_CHROME to use another Chrome/Chromium binary.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const ALL = ['canvas', 'timeline', 'transcript', 'record', 'palette', 'shorts', 'moments', 'languages', 'agent', 'keyframes', 'reframe', 'tracking', 'background', 'footage', 'multicam', 'proxies', 'coach', 'autopilot', 'ideas', 'images', 'cloud', 'hosted'];
const args = process.argv.slice(2);
const keep = args.includes('--keep');
const picked = args.filter((a) => !a.startsWith('--'));
const unknown = picked.filter((s) => !ALL.includes(s));
if (unknown.length) {
  console.error(`Unknown suite(s): ${unknown.join(', ')}. Suites: ${ALL.join(', ')}`);
  process.exit(2);
}
const suites = picked.length ? picked : ALL;

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const waitHealthy = async (url, ms) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      if ((await fetch(url)).ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};

// 1) fixtures
const fixtures = path.join(here, '.fixtures');
if (spawnSync(process.execPath, [path.join(here, 'fixtures.mjs'), fixtures], { stdio: 'inherit' }).status !== 0) process.exit(1);

// 2) a throwaway data folder: no automatic transcription (it would download speech models)
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'taraash-e2e-'));
fs.chmodSync(data, 0o711); // website studios (their own users) reach their folders inside
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ speech: { autoTranscribe: false } }, null, 2));
const out = path.join(here, '.out');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// 3) the scripted model, Taraash Cloud (accounts and credits, billing the scripted model) and the app
const [port, llmPort, cloudPort, hubPort] = [await freePort(), await freePort(), await freePort(), await freePort()];
const hubBase = `http://127.0.0.1:${hubPort}`;
const cloudBase = `http://127.0.0.1:${cloudPort}`;
const ADMIN = 'e2e-admin-token';
const base = `http://127.0.0.1:${port}`;
const llmLog = path.join(out, 'fake-llm.log');
const children = [];
const llm = spawn(process.execPath, [path.join(here, 'fake-llm.cjs')], { env: { ...process.env, FAKE_LLM_PORT: String(llmPort), FAKE_LLM_LOG: llmLog }, stdio: 'ignore' });
children.push(llm);
const cloudLog = fs.openSync(path.join(out, 'cloud.log'), 'a');
const cloud = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', path.join(root, 'src', 'cloud', 'main.ts')], {
  cwd: root,
  env: { ...process.env, CLOUD_PORT: String(cloudPort), CLOUD_HOST: '127.0.0.1', CLOUD_DB: path.join(data, 'cloud', 'cloud.db'), OPENROUTER_BASE_URL: `http://127.0.0.1:${llmPort}/v1`, OPENROUTER_API_KEY: 'fake-upstream-key', ADMIN_TOKEN: ADMIN, CONTACT_URL: 'https://example.com/top-up', SIGNUPS_PER_IP_PER_DAY: '50', PUBLIC_WEB_URL: hubBase, MAIL_LOG_FILE: path.join(out, 'mail.log'), SIGNUP_CREDITS: '300' },
  stdio: ['ignore', cloudLog, cloudLog],
});
children.push(cloud);
// the website: sign-in and one studio per person (small storage, to test the quota)
const hubLog = fs.openSync(path.join(out, 'hub.log'), 'a');
// as root (CI containers): run the hub the way a server does, as an ordinary user holding only
// the four capabilities its systemd service grants, so isolation is tested for real
const HUB_UID = 1500;
const hubCmd = [process.execPath, '--disable-warning=ExperimentalWarning', '--import', 'tsx', path.join(root, 'src', 'hub', 'main.ts')];
if (process.getuid?.() === 0) {
  fs.mkdirSync(path.join(data, 'web'), { recursive: true });
  fs.chownSync(path.join(data, 'web'), HUB_UID, HUB_UID);
}
const [hubBin, ...hubArgs] =
  process.getuid?.() === 0
    ? ['setpriv', `--reuid=${HUB_UID}`, `--regid=${HUB_UID}`, '--clear-groups', '--inh-caps=+setuid,+setgid,+chown,+kill', '--ambient-caps=+setuid,+setgid,+chown,+kill', '--', ...hubCmd]
    : hubCmd;
const hub = spawn(hubBin, hubArgs, {
  cwd: root,
  env: {
    ...process.env,
    HUB_PORT: String(hubPort),
    HUB_DATA: path.join(data, 'web'),
    CLOUD_URL: cloudBase,
    STORAGE_FREE_MB: '30',
    HUB_IDLE_MINUTES: '30',
    // each studio as its own system user (the runner is root here; on a server the hub gets the capabilities)
    ...(process.getuid?.() === 0 ? { HUB_ISOLATE: '1', HOME: path.join(data, 'web') } : {}),
    // Taraash's Google sign-in for YouTube, against the scripted Google
    GOOGLE_CLIENT_ID: 'taraash-web-client',
    GOOGLE_CLIENT_SECRET: 'taraash-web-secret',
    TARAASH_GOOGLE_AUTH_URL: `http://127.0.0.1:${llmPort}/o/oauth2/v2/auth`,
    TARAASH_GOOGLE_OAUTH_BASE: `http://127.0.0.1:${llmPort}/oauth`,
    TARAASH_YOUTUBE_API_BASE: `http://127.0.0.1:${llmPort}`,
    TARAASH_GEMINI_API_BASE: `http://127.0.0.1:${llmPort}/gemini`,
  },
  stdio: ['ignore', hubLog, hubLog],
});
children.push(hub);
const serverLog = fs.openSync(path.join(out, 'server.log'), 'a');
const server = spawn(process.execPath, [path.join(root, 'bin', 'director.mjs'), 'start', '--port', String(port), '--no-open'], {
  cwd: root,
  // OpenAI voices (and any other OpenAI SDK call) go to the scripted model too, never to the real API,
  // and so does YouTube publishing
  env: { ...process.env, DIRECTOR_DATA_DIR: data, OPENAI_BASE_URL: `http://127.0.0.1:${llmPort}/v1`, TARAASH_CLOUD_URL: cloudBase, TARAASH_YOUTUBE_API_BASE: `http://127.0.0.1:${llmPort}`, TARAASH_GOOGLE_OAUTH_BASE: `http://127.0.0.1:${llmPort}/oauth`, TARAASH_GEMINI_API_BASE: `http://127.0.0.1:${llmPort}/gemini` },
  stdio: ['ignore', serverLog, serverLog],
});
children.push(server);
const stop = () => {
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
};
process.on('SIGINT', () => {
  stop();
  process.exit(130);
});

let exitCode = 0;
try {
  console.log(`Starting Taraash on ${base} (data: ${data})…`);
  if (!(await waitHealthy(`${base}/api/health`, 180_000))) throw new Error(`The app did not start; see ${path.join(out, 'server.log')}`);
  if (!(await waitHealthy(`${cloudBase}/v1/health`, 60_000))) throw new Error(`Taraash Cloud did not start; see ${path.join(out, 'cloud.log')}`);
  if (!(await waitHealthy(`${hubBase}/hub/health`, 60_000))) throw new Error(`The website hub did not start; see ${path.join(out, 'hub.log')}`);

  // 4) the suites, one after another
  const results = [];
  for (const name of suites) {
    console.log(`\n━━ ${name} ━━`);
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [path.join(here, 'suites', `${name}.cjs`)], {
      cwd: root,
      encoding: 'utf8',
      timeout: 20 * 60_000,
      stdio: ['ignore', 'pipe', 'inherit'],
      env: {
        ...process.env,
        TARAASH_E2E_BASE: base,
        TARAASH_E2E_FIXTURES: fixtures,
        TARAASH_E2E_OUT: path.join(out, name),
        TARAASH_E2E_DATA: data,
        TARAASH_E2E_LLM: `http://127.0.0.1:${llmPort}/v1`,
        TARAASH_E2E_LLM_LOG: llmLog,
        TARAASH_E2E_CLOUD: cloudBase,
        TARAASH_E2E_ADMIN: ADMIN,
        TARAASH_E2E_HUB: hubBase,
        TARAASH_E2E_MAIL: path.join(out, 'mail.log'),
      },
    });
    process.stdout.write(r.stdout ?? '');
    const passed = (r.stdout?.match(/^PASS:/gm) ?? []).length;
    const failed = (r.stdout?.match(/^FAIL:/gm) ?? []).length;
    results.push({ name, ok: r.status === 0 && failed === 0, passed, failed, secs: Math.round((Date.now() - t0) / 1000) });
  }

  // 5) summary
  console.log('\n━━ summary ━━');
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name.padEnd(11)} ${String(r.passed).padStart(3)} passed${r.failed ? `, ${r.failed} failed` : ''}  (${r.secs}s)`);
  const total = results.reduce((n, r) => n + r.passed, 0);
  const bad = results.filter((r) => !r.ok);
  console.log(bad.length ? `\n${bad.length} suite(s) failed. Screenshots and logs: ${out}` : `\nAll ${results.length} suites passed (${total} checks). Screenshots: ${out}`);
  exitCode = bad.length ? 1 : 0;
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  exitCode = 1;
} finally {
  stop();
  if (keep) console.log(`Kept the data folder: ${data}`);
  else fs.rmSync(data, { recursive: true, force: true });
}
process.exit(exitCode);
