import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

process.env.DIRECTOR_DATA_DIR ??= path.join(os.tmpdir(), `taraash-tts-test-${process.pid}`);

// a Kokoro that behaves like kokoro-js: its stream ends only when the text stream is closed
vi.mock('kokoro-js', async () => {
  const real = await vi.importActual<typeof import('kokoro-js')>('kokoro-js');
  return {
    ...real,
    KokoroTTS: {
      from_pretrained: async () => ({
        async *stream(input: AsyncIterable<string>) {
          if (typeof input === 'string') throw new Error('a plain string never ends in kokoro-js');
          for await (const text of input) yield { text, audio: { audio: new Float32Array(4800), sampling_rate: 24000 } };
        },
      }),
    },
  };
});

describe('Kokoro voice', () => {
  it('finishes: the text goes in as a closed stream', async () => {
    const { getSettings } = await import('../config');
    const { synthesizeSpeech } = await import('./tts');
    const r = await Promise.race([
      synthesizeSpeech('Here is the first sentence. And here is the last one', getSettings(), { engine: 'kokoro', align: false }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Kokoro never finished')), 15000)),
    ]);
    expect(r.engine).toBe('kokoro');
    expect(r.words.map((w) => w.text).join(' ')).toMatch(/first sentence.*last one/);
  });
});
