import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DIRECTOR_DATA_DIR ??= path.join(os.tmpdir(), `taraash-images-test-${process.pid}`);
const { SettingsSchema } = await import('../config');
const { defaultImageModel, generateImage, imageEngine, viaChat, viaImagesApi } = await import('./images');
const { kindOf, listModelsDetailed, splitModels } = await import('../ai/model-catalog');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
const seen: { path: string; body: Record<string, unknown> }[] = [];
let server: http.Server;
let base = '';

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      const url = req.url ?? '';
      seen.push({ path: url, body });
      const json = (status: number, o: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
      if (url === '/files/a.png') return res.writeHead(200, { 'Content-Type': 'image/png' }).end(PNG);
      // an API that takes "size" but not width/height
      if (url === '/strict/images/generations') return 'width' in body ? json(400, { error: { message: 'Unknown parameter: width' } }) : json(200, { data: [{ b64_json: PNG.toString('base64') }] });
      if (url === '/url/images/generations') return json(200, { data: [{ url: `${base}/files/a.png` }] });
      if (url === '/gone/images/generations') return json(404, { detail: 'Not Found' });
      if (url === '/or/chat/completions') return json(200, { choices: [{ message: { content: '', images: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${PNG.toString('base64')}` } }] } }] });
      if (url === '/catalog/models?verbose=true' || url === '/catalog/models')
        return json(200, {
          data: [
            { id: 'meta-llama/Llama-3.3-70B-Instruct' },
            { id: 'black-forest-labs/flux-schnell' },
            { id: 'stability-ai/sdxl' },
            { id: 'BAAI/bge-en-icl' },
            { id: 'together/thing', type: 'image' },
            { id: 'or/model', architecture: { output_modalities: ['image', 'text'] } },
            { id: 'whisper-large-v3' },
          ],
        });
      json(404, { error: 'not found' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => server.close());

const prov = (id: string, baseUrl: string, extra: Record<string, unknown> = {}) => ({ id, type: 'openai-compatible' as const, name: id, baseUrl, apiKey: 'k', models: [], ...extra });

describe('model lists', () => {
  it('tells chat models from image models, by what the provider says or else by name', () => {
    expect(kindOf({ id: 'x', architecture: { output_modalities: ['image', 'text'] } })).toBe('image');
    expect(kindOf({ id: 'x', architecture: { output_modalities: ['text'] } })).toBe('chat');
    expect(kindOf({ id: 'x', type: 'image' })).toBe('image');
    expect(kindOf({ id: 'x', type: 'embedding' })).toBe('other');
    expect(kindOf({ id: 'black-forest-labs/FLUX.1-dev' })).toBe('image');
    expect(kindOf({ id: 'gemini-2.5-flash-image' })).toBe('image');
    expect(kindOf({ id: 'gpt-image-1' })).toBe('image');
    expect(kindOf({ id: 'text-embedding-3-small' })).toBe('other');
    expect(kindOf({ id: 'Qwen/Qwen2.5-VL-72B-Instruct' })).toBe('chat');
    expect(splitModels([{ id: 'b' }, { id: 'a' }, { id: 'a' }])).toEqual({ chat: ['a', 'b'], image: [] });
  });

  it("reads a key's models from the provider", async () => {
    expect(await listModelsDetailed(prov('c', `${base}/catalog`))).toEqual({
      chat: ['meta-llama/Llama-3.3-70B-Instruct'],
      image: ['black-forest-labs/flux-schnell', 'or/model', 'stability-ai/sdxl', 'together/thing'],
    });
  });
});

describe('AI images', () => {
  it('picks the engine: the chosen provider, else OpenAI or Gemini keys, else a provider known to make images', () => {
    const nebius = prov('neb', 'https://api.tokenfactory.nebius.com/v1', { name: 'Nebius' });
    let s = SettingsSchema.parse({ llm: { providers: [nebius] } });
    expect(imageEngine(s)?.label).toBe('Nebius · black-forest-labs/flux-schnell');
    s = SettingsSchema.parse({ llm: { providers: [nebius] }, keys: { gemini: 'g' } });
    expect(imageEngine(s)?.label).toBe('Google Gemini · gemini-2.5-flash-image');
    s = SettingsSchema.parse({ llm: { providers: [{ ...nebius, imageModels: ['stability-ai/sdxl'] }] }, keys: { gemini: 'g' }, images: { engine: 'provider', providerId: 'neb', model: '' } });
    expect(imageEngine(s)?.label).toBe('Nebius · stability-ai/sdxl');
    s = SettingsSchema.parse({ llm: { providers: [nebius] }, images: { engine: 'none' } });
    expect(imageEngine(s)).toBeNull();
    expect(imageEngine(SettingsSchema.parse({ llm: { providers: [prov('x', 'https://api.example.com/v1')] } }))).toBeNull();
    expect(defaultImageModel(prov('or', 'https://openrouter.ai/api/v1'))).toBe('google/gemini-2.5-flash-image');
  });

  it('asks again in a simpler shape when an images API refuses a field, and downloads image links', async () => {
    const a = await viaImagesApi({ provider: prov('strict', `${base}/strict`), model: 'flux', label: '' }, 'apple', '16:9');
    expect(a.equals(PNG)).toBe(true);
    const tries = seen.filter((x) => x.path === '/strict/images/generations').map((x) => x.body);
    expect(tries[0]).toMatchObject({ model: 'flux', width: 1344, height: 768, response_format: 'b64_json' });
    expect(tries[1]).toMatchObject({ size: '1344x768' });
    expect((await viaImagesApi({ provider: prov('url', `${base}/url`), model: 'm', label: '' }, 'apple', '1:1')).equals(PNG)).toBe(true);
    await expect(viaImagesApi({ provider: prov('gone', `${base}/gone`), model: 'm', label: '' }, 'apple', '1:1')).rejects.toThrow(/404 Not Found.*may not offer image generation/);
  });

  it('gets images from chat models that draw (OpenRouter), and saves them', async () => {
    expect((await viaChat({ provider: prov('or', `${base}/or`), model: 'google/gemini-2.5-flash-image', label: '' }, 'apple', '9:16')).equals(PNG)).toBe(true);
    expect(seen.find((x) => x.path === '/or/chat/completions')?.body).toMatchObject({ modalities: ['image', 'text'], image_config: { aspect_ratio: '9:16' } });
    const img = await generateImage('apple', '1:1', SettingsSchema.parse({}), { provider: prov('url', `${base}/url`), model: 'm', label: 'Url · m' });
    expect(img.file.endsWith('.png') && fs.readFileSync(img.file).equals(PNG)).toBe(true);
    expect(img.engine).toBe('Url · m');
  });
});
