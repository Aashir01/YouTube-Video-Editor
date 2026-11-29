/**
 * "Use your own free Gemini key": Google gives anyone a free Gemini API key in AI Studio, so the
 * Director can run without Taraash credits and without costing the operator anything. Connecting a
 * key checks it, picks the best free chat models it can use and makes them the Director's.
 */
import { listModels, testModel } from '../ai/llm';
import type { ProviderConfig, Settings } from '../config';

export const FREE_GEMINI_ID = 'gemini-free';
export const GEMINI_KEY_URL = 'https://aistudio.google.com/apikey';

const STABLE = /^gemini-(\d+(?:\.\d+)?)-(flash|pro)(-lite)?$/;

/**
 * The Director's model and the fast model from what a key can use: the newest stable Flash (fast
 * and generous on the free tier) and the newest Flash-Lite, then Google's "latest" aliases.
 */
export const pickGeminiModels = (names: string[]): { main: string; fast: string } | null => {
  const stable = names
    .map((n) => ({ n, m: STABLE.exec(n) }))
    .filter((x): x is { n: string; m: RegExpExecArray } => Boolean(x.m))
    .map(({ n, m }) => ({ n, v: Number(m[1]), kind: m[3] ? 'lite' : m[2]! }))
    .sort((a, b) => b.v - a.v);
  const newest = (kind: string) => stable.find((x) => x.kind === kind)?.n;
  const alias = (n: string) => (names.includes(n) ? n : undefined);
  const main = newest('flash') ?? alias('gemini-flash-latest') ?? newest('lite') ?? alias('gemini-flash-lite-latest') ?? newest('pro');
  if (!main) return null;
  const fast = newest('lite') ?? alias('gemini-flash-lite-latest') ?? main;
  return { main, fast };
};

const friendly = (message: string) => {
  if (/API[_ ]key[_ ]not[_ ]valid|API_KEY_INVALID|invalid api key|401|PERMISSION_DENIED|403/i.test(message)) return "Google didn't accept this key. Copy it again from Google AI Studio (it starts with \"AIza\") and paste the whole key.";
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(message)) return 'This key has no free requests left right now (Google limits the free tier per minute and per day). Try again later, or create the key in another Google account.';
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|timed? ?out/i.test(message)) return "Google's servers couldn't be reached. Check your internet connection and try again.";
  return message.replace(/^Could not list models:\s*/, '').slice(0, 300);
};

export class GeminiKeyError extends Error {}

export interface GeminiDeps {
  list?: typeof listModels;
  test?: typeof testModel;
}

/** Check a key and return the provider and the models to use (throws GeminiKeyError with a plain message). */
export const checkGeminiKey = async (rawKey: string, deps: GeminiDeps = {}): Promise<{ provider: ProviderConfig; main: string; fast: string }> => {
  const key = rawKey.trim().replace(/^["']|["']$/g, '');
  if (key.length < 20 || /\s/.test(key)) throw new GeminiKeyError('That doesn\'t look like a Gemini API key. In Google AI Studio, click "Create API key", then copy the whole key (it starts with "AIza").');
  const provider: ProviderConfig = {
    id: FREE_GEMINI_ID,
    type: 'gemini',
    name: 'Google Gemini (your free key)',
    // tests point this at a stand-in for Google
    ...(process.env.TARAASH_GEMINI_API_BASE ? { baseUrl: process.env.TARAASH_GEMINI_API_BASE } : {}),
    apiKey: key,
    models: [],
  };
  let names: string[];
  try {
    names = await (deps.list ?? listModels)(provider);
  } catch (err) {
    throw new GeminiKeyError(friendly((err as Error).message));
  }
  const picked = pickGeminiModels(names);
  if (!picked) throw new GeminiKeyError('This key works, but none of the Gemini chat models are available to it. Create the key in Google AI Studio (not Google Cloud), or try again later.');
  const t = await (deps.test ?? testModel)({ ...provider, models: [picked.main] }, picked.main);
  if (!t.ok) throw new GeminiKeyError(friendly(t.error ?? 'The test request failed'));
  return { provider: { ...provider, models: [...new Set([picked.main, picked.fast])] }, ...picked };
};

/** Settings with the key added (replacing an earlier one) and running the Director. */
export const withGemini = (s: Settings, r: { provider: ProviderConfig; main: string; fast: string }): Settings => ({
  ...s,
  llm: {
    ...s.llm,
    providers: [...s.llm.providers.filter((p) => p.id !== FREE_GEMINI_ID), r.provider],
    main: { providerId: FREE_GEMINI_ID, model: r.main },
    fast: { providerId: FREE_GEMINI_ID, model: r.fast },
  },
});

/** Settings without the key; models that used it go back to the Taraash AI sign-in (if any). */
export const withoutGemini = (s: Settings, cloudId: string): Settings => {
  const back = (ref: Settings['llm']['main'], model: string) => (ref?.providerId === FREE_GEMINI_ID ? (s.cloud.token ? { providerId: cloudId, model } : undefined) : ref);
  return { ...s, llm: { ...s.llm, providers: s.llm.providers.filter((p) => p.id !== FREE_GEMINI_ID), main: back(s.llm.main, 'auto'), fast: back(s.llm.fast, 'auto-fast') } };
};
