/**
 * One Taraash app ("studio") per signed-in person: started on first use with its own data folder
 * and the person's Taraash AI sign-in, reached only through the hub (it listens on 127.0.0.1),
 * and stopped after a while without use unless it is busy (rendering, an AI run, a job).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { APP_ROOT, type HubConfig } from './config';
import type { HostedAccount } from '../shared/hosted-seed';

export const STUDIO_HEADER = 'x-taraash-studio';

export interface Studio {
  userId: string;
  port: number;
  /** sent with every request the hub passes on; the studio refuses requests without it */
  secret: string;
  child: ChildProcess;
  lastSeen: number;
  /** open event streams (an open editor tab) */
  streams: number;
  startedAt: number;
}

export class StudioFullError extends Error {}

/**
 * Open what the hub owns in a folder to a group: folders 2770 (new entries keep the group), files
 * readable and writable by the group. What studios made is left alone (it has the group already).
 */
export const shareTree = (p: string, owner: number, gid: number) => {
  const st = fs.lstatSync(p);
  if (st.isSymbolicLink() || st.uid !== owner) return;
  if (st.isDirectory()) {
    fs.chownSync(p, owner, gid);
    fs.chmodSync(p, 0o2770);
    for (const e of fs.readdirSync(p)) shareTree(path.join(p, e), owner, gid);
  } else {
    fs.chownSync(p, owner, gid);
    fs.chmodSync(p, (st.mode & 0o700) | ((st.mode & 0o700) >> 3) | 0o060);
  }
};

/** Hand a folder the hub owns, and everything in it, to another user (deepest first). */
const chownTree = (p: string, uid: number, gid: number) => {
  const st = fs.lstatSync(p);
  if (st.isDirectory()) for (const e of fs.readdirSync(p)) chownTree(path.join(p, e), uid, gid);
  if (!st.isSymbolicLink()) fs.chownSync(p, uid, gid);
};

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

/** What a studio gets from the hub's environment: nothing secret, only what it needs to run. */
const PASS_ENV = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR', 'FFMPEG_PATH', 'FFPROBE_PATH', 'DIRECTOR_BROWSER', 'REMOTION_BROWSER_EXECUTABLE', 'PLAYWRIGHT_BROWSERS_PATH', 'TARAASH_YOUTUBE_API_BASE', 'TARAASH_GOOGLE_OAUTH_BASE', 'TARAASH_GOOGLE_AUTH_URL', 'TARAASH_GEMINI_API_BASE', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'];

export const userDir = (cfg: HubConfig, userId: string) => {
  if (!/^[\w-]{3,64}$/.test(userId)) throw new Error('Bad account id');
  return path.join(cfg.data, 'users', userId);
};

export class Studios {
  readonly running = new Map<string, Studio>();
  private starting = new Map<string, Promise<Studio>>();
  private timer: NodeJS.Timeout | null = null;
  private sharedReady = false;

  constructor(
    private readonly cfg: HubConfig,
    /** the person's Cloud sign-in when a studio has to start */
    private readonly account: (userId: string) => Promise<{ token: string; email: string; plan: string }>,
    /** with isolation: the system user id each account's studio runs as */
    private readonly uidFor: (userId: string) => number = () => {
      throw new Error('No user ids without isolation');
    },
  ) {}

  /** HUB_DATA: reachable by studios (to their own folders), listable by nobody but the hub. */
  private prepareRoot() {
    const users = path.join(this.cfg.data, 'users');
    const shared = path.join(this.cfg.data, 'shared-cache');
    const logs = path.join(this.cfg.data, 'logs');
    for (const d of [this.cfg.data, users, shared, logs]) fs.mkdirSync(d, { recursive: true });
    if (!this.cfg.isolate) return;
    const mine = (d: string) => fs.statSync(d).uid === process.getuid!();
    if (mine(this.cfg.data)) fs.chmodSync(this.cfg.data, 0o711);
    if (mine(users)) fs.chmodSync(users, 0o711);
    if (mine(logs)) fs.chmodSync(logs, 0o700);
    // the render bundle and AI models: shared by the studios' group, new files keep the group.
    // Once per start, also what the hub put there before (e.g. before isolation was turned on).
    if (mine(shared) && !this.sharedReady) {
      shareTree(shared, process.getuid!(), this.cfg.studioGid);
      this.sharedReady = true;
    }
  }

  startReaper(everyMs = 60_000) {
    this.timer = setInterval(() => void this.reap(), everyMs);
    this.timer.unref();
  }

  /** The person's studio, started if needed. */
  get(userId: string): Promise<Studio> {
    const s = this.running.get(userId);
    if (s && s.child.exitCode === null) {
      s.lastSeen = Date.now();
      return Promise.resolve(s);
    }
    let p = this.starting.get(userId);
    if (!p) {
      p = this.start(userId).finally(() => this.starting.delete(userId));
      this.starting.set(userId, p);
    }
    return p;
  }

  private async start(userId: string): Promise<Studio> {
    if (this.running.size >= this.cfg.maxApps && !(await this.makeRoom())) throw new StudioFullError('The Taraash website is busy right now. Try again in a few minutes.');
    const dir = userDir(this.cfg, userId);
    const dataDir = path.join(dir, 'data');
    const account = await this.account(userId);
    this.prepareRoot();
    const uid = this.cfg.isolate ? this.uidFor(userId) : null;
    // The person's folder: made private (700) and handed to their studio's own system user. The
    // hub needs only CAP_CHOWN for that: it sets up what's inside first and hands the folder over
    // last (afterwards it can't enter it). A folder that was handed over already is the studio's to
    // fill (it creates what's missing itself); one from before isolation is handed over whole.
    if (!fs.existsSync(dir)) {
      for (const d of [dir, dataDir, path.join(dir, 'tmp')]) fs.mkdirSync(d, { mode: 0o700 });
      if (uid !== null) for (const d of [path.join(dir, 'tmp'), dataDir, dir]) fs.chownSync(d, uid, this.cfg.studioGid);
    } else if (uid !== null && fs.statSync(dir).uid !== uid) {
      fs.chmodSync(dir, 0o700);
      chownTree(dir, uid, this.cfg.studioGid);
    } else if (uid === null) {
      for (const d of [dataDir, path.join(dir, 'tmp')]) fs.mkdirSync(d, { recursive: true });
    }
    const port = await freePort();
    const secret = crypto.randomBytes(24).toString('base64url');
    const handed: HostedAccount = { ...account, renderConcurrency: this.cfg.renderConcurrency, youtubeApiKey: this.cfg.youtubeApiKey || undefined };
    const env: NodeJS.ProcessEnv = {};
    for (const k of PASS_ENV) if (process.env[k]) env[k] = process.env[k];
    Object.assign(env, {
      NODE_ENV: 'production',
      HOME: dir,
      TMPDIR: path.join(dir, 'tmp'),
      TARAASH_HOSTED_ACCOUNT: JSON.stringify(handed),
      TARAASH_STUDIO_SECRET: secret,
      // one heavy project can't take the whole server's memory
      NODE_OPTIONS: `--max-old-space-size=${Number(process.env.STUDIO_MEMORY_MB) || 3072}`,
      DIRECTOR_DATA_DIR: dataDir,
      TARAASH_HOSTED: '1',
      TARAASH_CLOUD_URL: this.cfg.cloudUrl,
      TARAASH_SHARED_CACHE: path.join(this.cfg.data, 'shared-cache'),
      TARAASH_STORAGE_LIMIT_MB: String(account.plan === 'free' ? this.cfg.storageFreeMb : this.cfg.storageCreatorMb),
      TARAASH_MAX_UPLOAD_MB: String(this.cfg.maxUploadMb),
      TARAASH_RENDER_CONCURRENCY: String(this.cfg.renderConcurrency),
      // Taraash's Google sign-in for YouTube uploads (one for the whole website)
      ...(this.cfg.googleClientId && this.cfg.googleClientSecret ? { TARAASH_GOOGLE_CLIENT_ID: this.cfg.googleClientId, TARAASH_GOOGLE_CLIENT_SECRET: this.cfg.googleClientSecret } : {}),
    });
    const logFile = path.join(this.cfg.data, 'logs', `${userId}.log`);
    const log = fs.openSync(logFile, 'w', 0o600);
    const app = [process.execPath, path.join(APP_ROOT, 'bin', 'director.mjs'), 'start', '--port', String(port), '--host', '127.0.0.1', '--no-open'];
    // isolated: become the studio's own user, with no capabilities and no way to gain any
    const [cmd, ...args] =
      uid !== null ? ['setpriv', `--reuid=${uid}`, `--regid=${this.cfg.studioGid}`, '--clear-groups', '--inh-caps=-all', '--ambient-caps=-all', '--no-new-privs', '--', ...app] : app;
    const child = spawn(cmd!, args, { cwd: APP_ROOT, env, stdio: ['ignore', log, log] });
    fs.closeSync(log);
    const studio: Studio = { userId, port, secret, child, lastSeen: Date.now(), streams: 0, startedAt: Date.now() };
    child.on('exit', () => {
      if (this.running.get(userId) === studio) this.running.delete(userId);
    });
    const t0 = Date.now();
    while (Date.now() - t0 < this.cfg.startTimeoutMs) {
      if (child.exitCode !== null) throw new Error(`Your studio could not start (see ${logFile})`);
      try {
        if ((await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { [STUDIO_HEADER]: secret } })).ok) {
          this.running.set(userId, studio);
          return studio;
        }
      } catch {
        /* not up yet */
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    child.kill('SIGTERM');
    throw new Error('Your studio took too long to start; try again');
  }

  private async busy(s: Studio) {
    try {
      const r = (await (await fetch(`http://127.0.0.1:${s.port}/api/hosted/status`, { headers: { [STUDIO_HEADER]: s.secret }, signal: AbortSignal.timeout(5000) })).json()) as { busy?: boolean };
      return Boolean(r.busy);
    } catch {
      return false;
    }
  }

  stop(userId: string) {
    const s = this.running.get(userId);
    if (!s) return false;
    this.running.delete(userId);
    s.child.kill('SIGTERM');
    return true;
  }

  /** Stop the studio unused the longest that is not busy (to start another). */
  private async makeRoom() {
    const idle = [...this.running.values()].filter((s) => s.streams === 0).sort((a, b) => a.lastSeen - b.lastSeen);
    for (const s of idle) if (!(await this.busy(s))) return this.stop(s.userId);
    return false;
  }

  /** Stop studios nobody has used for a while (an open tab counts as use) unless they are working. */
  async reap() {
    const cutoff = Date.now() - this.cfg.idleMinutes * 60_000;
    for (const s of [...this.running.values()]) {
      if (s.streams > 0) s.lastSeen = Date.now();
      else if (s.lastSeen < cutoff && !(await this.busy(s))) this.stop(s.userId);
    }
  }

  async stopAll() {
    if (this.timer) clearInterval(this.timer);
    for (const id of [...this.running.keys()]) this.stop(id);
  }
}
