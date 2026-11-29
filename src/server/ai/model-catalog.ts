/**
 * What a provider's key can use, sorted into chat models (the Director) and image models (AI
 * images), straight from the provider's own model list. Providers describe models differently:
 * OpenRouter gives output modalities, Together and Nebius a type, the rest only a name, so the
 * name decides when nothing else does.
 */
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import type { ProviderConfig } from '../config';
import { safeFetch } from '../hosted';

export interface ModelLists {
  chat: string[];
  image: string[];
}

const IMAGE_NAME = /flux|sdxl|stable-diffusion|stability-ai|\bsd-?3|dall-e|gpt-image|imagen|-image(-preview|-generation)?(\b|$)|image-gen|text-to-image|playground-v|kandinsky|hidream|recraft|ideogram|seedream|qwen-image|juggernaut|dreamshaper|hunyuan-?image/i;
const NOT_CHAT = /embed|rerank|whisper|tts|speech|transcri|guard|moderation|\bbge-|\be5-|clip-|audio|realtime|-vision-?only|\bocr\b|video|veo|aqa/i;

export type ModelKind = 'chat' | 'image' | 'other';

/** Chat, image or neither, from whatever the provider says about a model (else its name). */
export const kindOf = (m: Record<string, unknown>): ModelKind => {
  const id = String(m.id ?? m.name ?? '');
  const arch = m.architecture as { output_modalities?: unknown } | undefined;
  const out = arch?.output_modalities ?? m.output_modalities;
  if (Array.isArray(out)) return out.includes('image') ? 'image' : out.includes('text') ? 'chat' : 'other';
  const type = [m.type, m.task, m.model_type, m.modality, m.category, m.kind].filter((x) => typeof x === 'string').join(' ').toLowerCase();
  if (/image|text2img|text-to-image|diffusion/.test(type)) return 'image';
  if (/embed|rerank|moderation|audio|tts|speech|transcri|video/.test(type)) return 'other';
  if (/chat|language|code|text|llm|instruct|completion/.test(type)) return IMAGE_NAME.test(id) && !/chat|instruct/.test(type) ? 'image' : 'chat';
  if (IMAGE_NAME.test(id)) return 'image';
  if (NOT_CHAT.test(id)) return 'other';
  return 'chat';
};

const sortIds = (ids: string[]) => [...new Set(ids)].sort((a, b) => a.localeCompare(b));

export const splitModels = (items: Record<string, unknown>[]): ModelLists => {
  const chat: string[] = [];
  const image: string[] = [];
  for (const m of items) {
    const id = String(m.id ?? m.name ?? '').replace(/^models\//, '');
    if (!id) continue;
    const k = kindOf({ ...m, id });
    if (k === 'chat') chat.push(id);
    else if (k === 'image') image.push(id);
  }
  return { chat: sortIds(chat), image: sortIds(image) };
};

const isNebius = (p: ProviderConfig) => /nebius\.com/i.test(p.baseUrl ?? '');

/** The models a key can use, as chat and image models. */
export const listModelsDetailed = async (provider: ProviderConfig): Promise<ModelLists> => {
  try {
    if (provider.type === 'anthropic') {
      const client = new Anthropic({ apiKey: provider.apiKey || undefined, baseURL: provider.baseUrl || undefined });
      const out: string[] = [];
      for await (const m of client.models.list()) out.push(m.id);
      return { chat: sortIds(out), image: [] };
    }
    if (provider.type === 'gemini') {
      const ai = new GoogleGenAI({ apiKey: provider.apiKey, ...(provider.baseUrl ? { httpOptions: { baseUrl: provider.baseUrl } } : {}) });
      const items: Record<string, unknown>[] = [];
      const pager = await ai.models.list({ config: { pageSize: 200 } });
      for await (const m of pager) {
        const actions = (m as { supportedActions?: string[] }).supportedActions ?? [];
        const name = (m.name ?? '').replace(/^models\//, '');
        if (!name) continue;
        // Imagen draws through its own method; the Gemini "-image" models through generateContent
        if (/^imagen/i.test(name)) items.push({ id: name, type: 'image' });
        else if (actions.length === 0 || actions.includes('generateContent')) items.push({ id: name });
      }
      return splitModels(items);
    }
    const base = (provider.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const res = await safeFetch(`${base}/models${isNebius(provider) ? '?verbose=true' : ''}`, {
      headers: { ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}), ...(provider.headers ?? {}) },
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 300)}`);
    const json = JSON.parse(text) as { data?: unknown; models?: unknown } | unknown[];
    const items = (Array.isArray(json) ? json : Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : []) as Record<string, unknown>[];
    return splitModels(items);
  } catch (err) {
    throw new Error(`Could not list models: ${(err as Error).message}`);
  }
};
