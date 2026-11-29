import { describe, expect, it } from 'vitest';
import { SettingsSchema } from '../config';
import { checkGeminiKey, FREE_GEMINI_ID, pickGeminiModels, withGemini, withoutGemini } from './free-gemini';

describe('free Gemini key', () => {
  it('picks the newest stable Flash for the Director and Flash-Lite for small jobs', () => {
    expect(pickGeminiModels(['gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro', 'gemini-3.0-flash-preview-05', 'gemini-embedding-001'])).toEqual({ main: 'gemini-2.5-flash', fast: 'gemini-2.5-flash-lite' });
    expect(pickGeminiModels(['gemini-3-flash', 'gemini-2.5-flash', 'gemini-3-flash-lite'])).toEqual({ main: 'gemini-3-flash', fast: 'gemini-3-flash-lite' });
    // only Google's "latest" aliases, or only Pro
    expect(pickGeminiModels(['gemini-flash-latest', 'gemini-flash-lite-latest'])).toEqual({ main: 'gemini-flash-latest', fast: 'gemini-flash-lite-latest' });
    expect(pickGeminiModels(['gemini-2.5-pro'])).toEqual({ main: 'gemini-2.5-pro', fast: 'gemini-2.5-pro' });
    expect(pickGeminiModels(['text-embedding-004'])).toBeNull();
  });

  it('checks the key with a real request and explains what went wrong in plain words', async () => {
    const list = async () => ['gemini-2.5-flash', 'gemini-2.5-flash-lite'];
    const ok = await checkGeminiKey('  AIzaSyExampleExampleExample123 \n', { list, test: async () => ({ ok: true, reply: 'OK', latencyMs: 5, vision: true }) });
    expect(ok).toMatchObject({ main: 'gemini-2.5-flash', fast: 'gemini-2.5-flash-lite', provider: { id: FREE_GEMINI_ID, type: 'gemini', apiKey: 'AIzaSyExampleExampleExample123', models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'] } });
    await expect(checkGeminiKey('short')).rejects.toThrow(/doesn't look like a Gemini API key/);
    await expect(checkGeminiKey('AIzaSyExampleExampleExample123', { list: async () => Promise.reject(new Error('Could not list models: [400] API key not valid. Please pass a valid API key.')) })).rejects.toThrow(/Google didn't accept this key/);
    await expect(checkGeminiKey('AIzaSyExampleExampleExample123', { list, test: async () => ({ ok: false, error: '429 RESOURCE_EXHAUSTED', latencyMs: 1 }) })).rejects.toThrow(/no free requests left/);
  });

  it('runs the Director on the key, and goes back to Cutroom AI without it', () => {
    const s = SettingsSchema.parse({ cloud: { token: 'crk_x' }, llm: { main: { providerId: 'cutroom', model: 'auto' } } });
    const on = withGemini(s, { provider: { id: FREE_GEMINI_ID, type: 'gemini', name: 'G', apiKey: 'k', models: ['a', 'b'] }, main: 'a', fast: 'b' });
    expect(on.llm.main).toEqual({ providerId: FREE_GEMINI_ID, model: 'a' });
    expect(withGemini(on, { provider: { id: FREE_GEMINI_ID, type: 'gemini', name: 'G', apiKey: 'k2', models: ['a'] }, main: 'a', fast: 'a' }).llm.providers.filter((p) => p.id === FREE_GEMINI_ID)).toHaveLength(1);
    const off = withoutGemini(on, 'cutroom');
    expect(off.llm.providers.some((p) => p.id === FREE_GEMINI_ID)).toBe(false);
    expect(off.llm.main).toEqual({ providerId: 'cutroom', model: 'auto' });
    expect(off.llm.fast).toEqual({ providerId: 'cutroom', model: 'auto-fast' });
  });
});
