/**
 * AI images, from whichever provider can make them: OpenAI (gpt-image), Google (Gemini image
 * models, Imagen), OpenRouter (image models through chat), and OpenAI-style image APIs such as
 * Nebius and Together (FLUX, SDXL). Settings → Media picks one; "auto" finds one.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { uid } from '../../shared/ids';
import { CACHE_DIR, CLOUD_PROVIDER_ID, type ProviderConfig, type Settings } from '../config';
import { safeFetch } from '../hosted';

export type Aspect = '16:9' | '9:16' | '1:1';

export interface ImageEngine {
  provider: ProviderConfig;
  model: string;
  /** shown to people and to the Director, e.g. "Nebius · black-forest-labs/flux-schnell" */
  label: string;
}

export interface GeneratedImage {
  file: string;
  engine: string;
  model: string;
}

const host = (p: ProviderConfig) => {
  try {
    return new URL(p.baseUrl ?? '').host.toLowerCase();
  } catch {
    return '';
  }
};

/** A good image model to start with, for providers known to make images. */
export const defaultImageModel = (p: ProviderConfig): string | undefined => {
  if (p.imageModels?.length) return p.imageModels[0];
  if (p.type === 'gemini') return 'gemini-2.5-flash-image';
  if (p.type !== 'openai-compatible') return undefined;
  const h = host(p);
  if (h.endsWith('nebius.com')) return 'black-forest-labs/flux-schnell';
  if (h.endsWith('together.xyz') || h.endsWith('together.ai')) return 'black-forest-labs/FLUX.1-schnell';
  if (h.endsWith('openrouter.ai')) return 'google/gemini-2.5-flash-image';
  if (h === 'api.openai.com') return 'gpt-image-1';
  return undefined;
};

const usable = (p: ProviderConfig | undefined): p is ProviderConfig => Boolean(p && p.id !== CLOUD_PROVIDER_ID && (p.apiKey || !/^https:/.test(p.baseUrl ?? 'https:')));

/** The engine AI images use now (null: none). */
export const imageEngine = (s: Settings): ImageEngine | null => {
  const im = s.images;
  if (im.engine === 'none') return null;
  const make = (provider: ProviderConfig, model: string | undefined): ImageEngine | null => (model ? { provider, model, label: `${provider.name} · ${model}` } : null);
  const chosen = s.llm.providers.find((p) => p.id === im.providerId);
  const fromProvider = () => (usable(chosen) ? make(chosen, im.model || defaultImageModel(chosen)) : null);
  const openai = () => (s.keys.openai ? make({ id: 'openai-images', type: 'openai-compatible', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: s.keys.openai, models: [] }, s.images.openaiModel) : null);
  const gemini = () => (s.keys.gemini ? make({ id: 'gemini-images', type: 'gemini', name: 'Google Gemini', apiKey: s.keys.gemini, models: [] }, s.images.geminiModel) : null);
  if (im.engine === 'provider') return fromProvider();
  if (im.engine === 'openai') return openai();
  if (im.engine === 'gemini') return gemini();
  // auto
  const any = () => {
    for (const p of s.llm.providers) if (usable(p) && p.type === 'openai-compatible' && !host(p).endsWith('openai.com')) {
      const e = make(p, defaultImageModel(p));
      if (e) return e;
    }
    return null;
  };
  return fromProvider() ?? openai() ?? gemini() ?? any();
};

const DIMS: Record<Aspect, [number, number]> = { '16:9': [1344, 768], '9:16': [768, 1344], '1:1': [1024, 1024] };

const extOf = (buf: Buffer) => (buf[0] === 0xff && buf[1] === 0xd8 ? '.jpg' : buf.subarray(8, 12).toString('latin1') === 'WEBP' ? '.webp' : '.png');

const save = async (buf: Buffer) => {
  if (buf.length < 100) throw new Error('The image came back empty');
  const dir = path.join(CACHE_DIR, 'tmp');
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${uid('img')}${extOf(buf)}`);
  await fsp.writeFile(file, buf);
  return file;
};

const fromUrl = async (url: string) => {
  const m = /^data:[^;]+;base64,(.+)$/s.exec(url);
  if (m) return Buffer.from(m[1]!, 'base64');
  const res = await safeFetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Could not download the image (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
};

const headers = (p: ProviderConfig) => ({ 'Content-Type': 'application/json', ...(p.apiKey ? { Authorization: `Bearer ${p.apiKey}` } : {}), ...(p.headers ?? {}) });

const errorDetail = (text: string) => {
  try {
    const j = JSON.parse(text) as { error?: { message?: string } | string; detail?: unknown; message?: string };
    const e = typeof j.error === 'string' ? j.error : j.error?.message;
    return String(e ?? j.message ?? (typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail ?? j))).slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
};

/** OpenRouter: image models answer through chat completions, with the image as a data URL. */
export const viaChat = async (e: ImageEngine, prompt: string, aspect: Aspect) => {
  const base = (e.provider.baseUrl ?? '').replace(/\/+$/, '');
  const res = await safeFetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: headers(e.provider),
    body: JSON.stringify({ model: e.model, messages: [{ role: 'user', content: `${prompt}\n\nAspect ratio ${aspect}. No text, no watermark unless explicitly requested.` }], modalities: ['image', 'text'], image_config: { aspect_ratio: aspect } }),
    signal: AbortSignal.timeout(180_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${e.provider.name} (${e.model}) could not make the image: ${res.status} ${errorDetail(text)}`);
  const msg = (JSON.parse(text) as { choices?: { message?: { images?: { image_url?: { url?: string } }[]; content?: string } }[] }).choices?.[0]?.message;
  const url = msg?.images?.[0]?.image_url?.url;
  if (!url) throw new Error(`${e.model} answered without an image${msg?.content ? `: ${String(msg.content).slice(0, 200)}` : ''}. Pick an image model (one whose output is an image).`);
  return fromUrl(url);
};

/** The OpenAI images API, as OpenAI, Nebius, Together and others offer it. */
export const viaImagesApi = async (e: ImageEngine, prompt: string, aspect: Aspect) => {
  const base = (e.provider.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const [w, h] = DIMS[aspect];
  const h0 = host(e.provider);
  const openai = h0 === 'api.openai.com';
  // what each kind of API takes; when one is refused, a simpler one is tried
  const bodies: Record<string, unknown>[] = openai
    ? /dall-e/.test(e.model)
      ? [{ model: e.model, prompt, n: 1, size: aspect === '16:9' ? '1792x1024' : aspect === '9:16' ? '1024x1792' : '1024x1024', response_format: 'b64_json' }]
      : [{ model: e.model, prompt, n: 1, size: aspect === '16:9' ? '1536x1024' : aspect === '9:16' ? '1024x1536' : '1024x1024', quality: 'high' }]
    : [
        { model: e.model, prompt, n: 1, width: w, height: h, response_format: 'b64_json', ...(h0.endsWith('nebius.com') ? { response_extension: 'png' } : {}) },
        { model: e.model, prompt, n: 1, size: `${w}x${h}`, response_format: 'b64_json' },
        { model: e.model, prompt },
      ];
  let last = '';
  for (const body of bodies) {
    const res = await safeFetch(`${base}/images/generations`, { method: 'POST', headers: headers(e.provider), body: JSON.stringify(body), signal: AbortSignal.timeout(180_000) });
    const text = await res.text();
    if (res.ok) {
      const d = (JSON.parse(text) as { data?: { b64_json?: string; url?: string }[] }).data?.[0];
      if (d?.b64_json) return Buffer.from(d.b64_json, 'base64');
      if (d?.url) return fromUrl(d.url);
      throw new Error(`${e.provider.name} answered without an image`);
    }
    last = `${res.status} ${errorDetail(text)}`;
    // only a refused request is worth asking again in another shape
    if (res.status !== 400 && res.status !== 422) break;
  }
  const hint = /^40[45]/.test(last) ? ` (${e.provider.name} may not offer image generation for this key or model: pick another image model in Settings → Media)` : /^40[13]/.test(last) ? ' (check the API key)' : '';
  throw new Error(`${e.provider.name} (${e.model}) could not make the image: ${last}${hint}`);
};

const viaGemini = async (e: ImageEngine, prompt: string, aspect: Aspect) => {
  const ai = new GoogleGenAI({ apiKey: e.provider.apiKey, ...(e.provider.baseUrl ? { httpOptions: { baseUrl: e.provider.baseUrl } } : {}) });
  if (/^imagen/i.test(e.model)) {
    const res = await ai.models.generateImages({ model: e.model, prompt, config: { numberOfImages: 1, aspectRatio: aspect } });
    const bytes = res.generatedImages?.[0]?.image?.imageBytes;
    if (!bytes) throw new Error('Imagen returned no image');
    return Buffer.from(bytes, 'base64');
  }
  const res = await ai.models.generateContent({
    model: e.model,
    contents: [{ role: 'user', parts: [{ text: `${prompt}\n\nAspect ratio ${aspect}. No text, no watermark unless explicitly requested.` }] }],
    config: { responseModalities: ['IMAGE', 'TEXT'], imageConfig: { aspectRatio: aspect } } as never,
  });
  const part = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part?.inlineData?.data) throw new Error(`Gemini returned no image${res.text ? `: ${res.text.slice(0, 200)}` : ''}`);
  return Buffer.from(part.inlineData.data, 'base64');
};

export const generateImage = async (prompt: string, aspect: Aspect, s: Settings, engine: ImageEngine | null = imageEngine(s)): Promise<GeneratedImage> => {
  if (!engine) throw new Error('No image generation engine available. Choose one in Settings → Media (any provider that makes images, such as Nebius, OpenRouter, OpenAI or Gemini), or use stock images instead.');
  const buf =
    engine.provider.type === 'gemini'
      ? await viaGemini(engine, prompt, aspect)
      : host(engine.provider).endsWith('openrouter.ai')
        ? await viaChat(engine, prompt, aspect)
        : await viaImagesApi(engine, prompt, aspect);
  return { file: await save(buf), engine: engine.label, model: engine.model };
};
