import type { Project, RenderRecord, Word } from '../../shared/schema';
import type { EditOp } from '../../shared/ops';
import type { AnswerItem, ChatSnapshot } from '../../shared/agent-types';
import type { MomentsState } from '../../shared/moments';
import type { AutopilotState } from '../../shared/autopilot';
import type { IdeasResult } from '../../shared/ideas';
import type { TranslationsState } from '../../shared/subtitles';

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  createdAt: string;
  duration: number;
  width: number;
  height: number;
  topic: string;
  thumb?: string;
  assetCount: number;
}

export interface HistoryInfo {
  canUndo: boolean;
  canRedo: boolean;
  past?: string[];
}

export interface SystemInfo {
  ffmpeg: { available: boolean; source: string; full: boolean; error?: string };
  browser: string;
  localWhisper: boolean;
  kokoro: boolean;
  transcription: string | null;
  tts: string | null;
  llm: { providerId: string; model: string } | null;
  providers: { id: string; name: string; type: string; hasKey: boolean }[];
  dataDir: string;
  appRoot: string;
  /** running on the Taraash website (no MCP, website sign-in) */
  hosted?: boolean;
  node: string;
  platform: string;
}

export interface CloudAccount {
  id: string;
  email: string;
  name: string;
  plan: 'free' | 'creator';
  planName: string;
  planUntil: number | null;
  renewsAt: number;
  monthlyAllowance: number;
  credits: { total: number; monthly: number; bonus: number; extra: number };
  premium: boolean;
  referralCode: string;
  referrals?: { invited: number; active: number; earned: number };
  /** the email is confirmed (until then the free credits wait) */
  verified?: boolean;
  /** free credits that arrive when the email is confirmed */
  pendingCredits?: number;
}

export interface CloudModelInfo {
  id: string;
  name: string;
  tier: string;
  vision: boolean;
  note: string;
}

export interface CloudStatus {
  url: string;
  signedIn: boolean;
  email: string;
  account?: CloudAccount;
  models: CloudModelInfo[];
  /** Taraash AI runs the Director (main or fast model) */
  inUse: boolean;
  main?: { providerId: string; model: string };
  fast?: { providerId: string; model: string };
  offline?: boolean;
  error?: string;
  /** the person's own free Gemini key */
  gemini?: { keyUrl: string; connected: boolean; inUse: boolean; model: string };
}

export interface CloudUsage {
  entries: { at: number; delta: number; kind: string; note: string; model: string | null; inputTokens: number | null; outputTokens: number | null; costUsd: number | null; balance: number }[];
  period: { since: number; spent: number; requests: number; costUsd: number };
}

export interface CloudPlans {
  creditUsd: number;
  signupCredits: number;
  /** free credits wait until the email is confirmed */
  verifyEmail?: boolean;
  referral?: { invitee: number; active: number; activeAfter: number; purchase: number; monthlyCap: number };
  plans: { id: string; name: string; monthlyCredits: number; premium: boolean }[];
  products: { id: string; name: string; price: string; kind: 'plan' | 'pack'; months?: number; credits?: number; note: string; checkoutUrl: string | null }[];
  contactUrl: string | null;
  /** the website's "forgot password" page */
  forgotUrl?: string | null;
}

export interface TemplateInfo {
  id: string;
  name: string;
  category: string;
  description: string;
  overlay: boolean;
  defaultDuration: number;
  props: { properties?: Record<string, JsonSchemaProp>; required?: string[] };
  example: Record<string, unknown>;
}

export interface JsonSchemaProp {
  type?: string | string[];
  enum?: unknown[];
  description?: string;
  default?: unknown;
  items?: JsonSchemaProp & { properties?: Record<string, JsonSchemaProp> };
  properties?: Record<string, JsonSchemaProp>;
  anyOf?: JsonSchemaProp[];
  minimum?: number;
  maximum?: number;
}

export interface StockResult {
  id: string;
  provider: string;
  type: 'video' | 'image';
  thumb: string;
  url: string;
  width: number;
  height: number;
  duration?: number;
  author?: string;
  license: string;
  description?: string;
}

export interface LibrarySound {
  id: string;
  name: string;
  kind: 'sfx' | 'music';
  description: string;
  tags: string[];
}

const handle = async <T>(res: Response): Promise<T> => {
  const text = await res.text();
  let body: unknown = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { error: text };
  }
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `${res.status} ${res.statusText}`);
  return body as T;
};

const get = <T>(url: string) => fetch(url).then((r) => handle<T>(r));
const send = <T>(method: string, url: string, body?: unknown) =>
  fetch(url, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => handle<T>(r));

export interface OpsResult {
  project: Project;
  results: unknown[];
  history: HistoryInfo;
}

export const api = {
  system: () => get<SystemInfo>('/api/system'),
  ideas: (body: { query: string; region?: string; language?: string; days?: number; kind?: 'any' | 'shorts' | 'long'; fresh?: boolean }) => send<IdeasResult>('POST', '/api/ideas', body),
  cloud: () => get<CloudStatus>('/api/cloud'),
  hostedStatus: () => get<{ hosted: boolean; busy: boolean; storage: { usedMb: number; limitMb: number | null } }>('/api/hosted/status'),
  cloudSignIn: (kind: 'signup' | 'login', body: { email: string; password: string; name?: string; referral?: string; use?: boolean }) => send<CloudStatus>('POST', `/api/cloud/${kind}`, body),
  cloudLogout: () => send<CloudStatus>('POST', '/api/cloud/logout'),
  cloudUse: (body: { main?: string; fast?: string } = {}) => send<CloudStatus>('POST', '/api/cloud/use', body),
  cloudVerify: (code: string) => send<CloudStatus>('POST', '/api/cloud/verify', { code }),
  cloudResendCode: () => send<{ ok: boolean; verified: boolean; message: string }>('POST', '/api/cloud/verify/resend'),
  connectGemini: (key: string) => send<CloudStatus & { connected: { main: string; fast: string } }>('POST', '/api/cloud/gemini', { key }),
  disconnectGemini: () => send<CloudStatus>('DELETE', '/api/cloud/gemini'),
  cloudUsage: () => get<CloudUsage>('/api/cloud/usage'),
  cloudPlans: () => get<CloudPlans>('/api/cloud/plans'),
  projects: () => get<ProjectSummary[]>('/api/projects'),
  createProject: (body: { name: string; format?: 'long' | 'short'; mode?: string; topic?: string; demo?: boolean }) => send<Project>('POST', '/api/projects', body),
  project: (id: string) => get<{ project: Project; history: HistoryInfo }>(`/api/projects/${id}`),
  deleteProject: (id: string) => send('DELETE', `/api/projects/${id}`),
  duplicateProject: (id: string) => send<Project>('POST', `/api/projects/${id}/duplicate`),
  ops: (id: string, ops: EditOp[], label?: string) => send<OpsResult>('POST', `/api/projects/${id}/ops`, { ops, label }),
  undo: (id: string) => send<{ ok: boolean; label: string | null; project: Project; history: HistoryInfo }>('POST', `/api/projects/${id}/undo`),
  redo: (id: string) => send<{ ok: boolean; label: string | null; project: Project; history: HistoryInfo }>('POST', `/api/projects/${id}/redo`),
  transcripts: (id: string) => get<Record<string, Word[]>>(`/api/projects/${id}/transcripts`),
  lint: (id: string) => get<{ warnings: string[] }>(`/api/projects/${id}/lint`),

  upload: (id: string, files: File[], onProgress?: (p: number) => void) =>
    new Promise<{ assets: Project['assets'] }>((resolve, reject) => {
      const form = new FormData();
      for (const f of files) form.append('file', f, f.name);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/projects/${id}/assets`);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onload = () => {
        try {
          const body = JSON.parse(xhr.responseText);
          if (xhr.status >= 400) reject(new Error(body.error ?? 'Upload failed'));
          else resolve(body);
        } catch {
          reject(new Error('Upload failed'));
        }
      };
      xhr.onerror = () => reject(new Error('Upload failed (network)'));
      xhr.send(form);
    }),
  importUrl: (id: string, url: string) => send('POST', `/api/projects/${id}/assets/import-url`, { url }),
  addLibrarySound: (id: string, soundId: string) => send<Project['assets'][number]>('POST', `/api/projects/${id}/assets/library`, { soundId }),
  deleteAsset: (id: string, assetId: string) => send('DELETE', `/api/projects/${id}/assets/${assetId}`),
  transcribe: (id: string, assetId: string) => send('POST', `/api/projects/${id}/assets/${assetId}/transcribe`, {}),
  transcript: (id: string, assetId: string) => get<Word[]>(`/api/projects/${id}/assets/${assetId}/transcript`),
  saveTranscript: (id: string, assetId: string, words: Word[]) => send('PUT', `/api/projects/${id}/assets/${assetId}/transcript`, { words }),

  render: (id: string, body: { preset?: string; range?: [number, number]; audioOnly?: boolean }) => send<RenderRecord>('POST', `/api/projects/${id}/render`, body),
  createShort: (id: string, ranges: [number, number][], title?: string) => send<{ id: string; name: string; duration: number }>('POST', `/api/projects/${id}/shorts`, { ranges, title }),
  moments: (id: string) => get<{ state: MomentsState | null; current: boolean }>(`/api/projects/${id}/moments`),
  findMoments: (id: string, opts: { count?: number; minSec?: number; maxSec?: number; focus?: string }) => send<{ state: MomentsState; current: boolean }>('POST', `/api/projects/${id}/moments`, opts),
  autopilot: (id: string) => get<{ state: AutopilotState | null }>(`/api/projects/${id}/autopilot`),
  startAutopilot: (id: string, body: { momentIds?: string[]; upload?: boolean; firstAt?: string; everyHours?: number; retry?: boolean }) => send<{ state: AutopilotState }>('POST', `/api/projects/${id}/autopilot`, body),
  stopAutopilot: (id: string) => send<{ stopping: boolean }>('POST', `/api/projects/${id}/autopilot/stop`),
  shortFromMoment: (id: string, momentId: string) => send<{ id: string; name: string; duration: number }>('POST', `/api/projects/${id}/moments/${momentId}/short`),
  translations: (id: string) => get<{ state: TranslationsState; missing: Record<string, number> }>(`/api/projects/${id}/translations`),
  translate: (id: string, languages: string[], metadata = true) =>
    send<{ state: TranslationsState; missing: Record<string, number>; translated: number; failed: number }>('POST', `/api/projects/${id}/translations`, { languages, metadata }),
  removeLanguage: (id: string, lang: string) => send<{ state: TranslationsState; missing: Record<string, number> }>('DELETE', `/api/projects/${id}/translations/${encodeURIComponent(lang)}`),
  dub: (id: string, body: { language: string; voice?: string; original?: 'duck' | 'mute' }) => send<{ id: string; name: string; lines: number; cut: number; engine: string }>('POST', `/api/projects/${id}/dub`, body),
  findBeats: (id: string, assetId: string) => send<{ tempo: number; beats: number }>('POST', `/api/projects/${id}/assets/${assetId}/beats`),
  createMulticam: (id: string, body: { cameras: string[]; microphones?: string[]; follow?: 'speaker' | 'first'; wide?: string; at?: number }) =>
    send<{ groupId: string; summary: string; warnings: string[]; cuts: number }>('POST', `/api/projects/${id}/multicam`, body),
  cancelRender: (id: string, renderId: string) => send('POST', `/api/projects/${id}/render/${renderId}/cancel`),
  deleteRender: (id: string, renderId: string) => send('DELETE', `/api/projects/${id}/render/${renderId}`),
  renderPresets: () => get<{ id: string; label: string }[]>('/api/render-presets'),
  thumbnail: (id: string) => send<{ url: string }>('POST', `/api/projects/${id}/thumbnail`),
  frames: (id: string, times: number[]) => send<{ frames: { time: number; url: string }[]; errors: string[] }>('POST', `/api/projects/${id}/frames`, { times }),
  analyze: (id: string, assetId: string) => send('POST', `/api/projects/${id}/assets/${assetId}/analyze`),
  createProxy: (id: string, assetId: string) => send<{ ok: boolean }>('POST', `/api/projects/${id}/assets/${assetId}/proxy`),
  removeProxy: (id: string, assetId: string) => send<{ ok: boolean }>('DELETE', `/api/projects/${id}/assets/${assetId}/proxy`),
  filmstrip: (id: string, assetId: string) => send('POST', `/api/projects/${id}/assets/${assetId}/filmstrip`),

  /** Run an agent tool from an editor button (voiceover, stock import, auto-cut, captions…). */
  runTool: (id: string, name: string, input: Record<string, unknown> = {}) => send<{ text: string; summary?: string; imageUrls: string[] }>('POST', `/api/projects/${id}/tools/${name}`, input),
  stockSearch: (id: string, query: string, type: 'video' | 'image') => send<{ results: StockResult[]; errors: string[] }>('POST', `/api/projects/${id}/stock/search`, { query, type }),

  chat: (id: string) => get<ChatSnapshot>(`/api/projects/${id}/chat`),
  sendChat: (id: string, text: string, attachments: string[] = [], context?: string) => send('POST', `/api/projects/${id}/chat`, { text, attachments, context }),
  answer: (id: string, messageId: string, answers: AnswerItem[]) => send('POST', `/api/projects/${id}/chat/answer`, { messageId, answers }),
  approve: (id: string, messageId: string, approved: boolean) => send('POST', `/api/projects/${id}/chat/approve`, { messageId, approved }),
  stop: (id: string) => send('POST', `/api/projects/${id}/chat/stop`),
  resetChat: (id: string) => send('DELETE', `/api/projects/${id}/chat`),

  settings: () => get<{ saved: any; effective: any; imageEngine?: string | null }>('/api/settings'),
  saveSettings: (body: unknown) => send<{ saved: any; effective: any; imageEngine?: string | null }>('PUT', '/api/settings', body),
  models: (provider: unknown) => send<{ models: string[]; imageModels?: string[] }>('POST', '/api/settings/models', { provider }),
  testImage: (provider: unknown, model: string) => send<{ ok: boolean; image?: string; error?: string; latencyMs: number }>('POST', '/api/settings/test-image', { provider, model }),
  testLlm: (provider: unknown, model: string) => send<{ ok: boolean; reply?: string; error?: string; latencyMs: number; vision?: boolean }>('POST', '/api/settings/test-llm', { provider, model }),
  voices: () => get<{ engine: string; label: string; default: string; voices: { id: string; name: string; description?: string; gender?: string; accent?: string; preview?: string }[] }[]>('/api/voices'),
  templates: () => get<TemplateInfo[]>('/api/templates'),
  library: () => get<LibrarySound[]>('/api/library'),
  mcpStatus: () => get<{ sessions: number; external: { name: string; status: string; error?: string; tools: string[] }[] }>('/api/mcp/status'),
  skills: () => get<{ name: string; description: string; source: string }[]>('/api/agent/skills'),

  youtubeStatus: () => get<{ hasClient: boolean; builtIn?: boolean; connected: boolean; channelTitle: string }>('/api/youtube/status'),
  youtubeDisconnect: () => send('POST', '/api/youtube/disconnect'),
  youtubeUpload: (id: string, body: { renderId: string; privacy: string; publishAt?: string }) => send('POST', `/api/projects/${id}/youtube/upload`, body),
};

export const mediaUrl = (projectId: string, file: string) => `/media/${projectId}/${encodeURIComponent(file)}`;
/** The current edit's subtitles in a language, as an SRT download. */
export const subtitlesUrl = (projectId: string, lang: string) => `/api/projects/${projectId}/subtitles/${encodeURIComponent(lang)}.srt`;
export const librarySoundUrl = (soundId: string) => `/api/library/${encodeURIComponent(soundId)}/audio`;
export const renderUrl = (projectId: string, file: string, download = false) => `/renders/${projectId}/${encodeURIComponent(file)}${download ? '?download' : ''}`;
