#!/usr/bin/env node
// Download the local AI models (Whisper for transcription, Kokoro for voices) into a cache folder
// ahead of time, so the first person to use them doesn't wait (or, on the website, so studios only
// read them). Usage: node scripts/preload-models.mjs <cache folder> [whisper model]
const dir = process.argv[2];
if (!dir) {
  console.error('Usage: node scripts/preload-models.mjs <cache folder> [whisper model]');
  process.exit(2);
}
const whisper = process.argv[3] || 'onnx-community/whisper-base_timestamped';
const tf = await import('@huggingface/transformers');
tf.env.cacheDir = dir;
let failed = 0;
const t0 = Date.now();
try {
  await tf.pipeline('automatic-speech-recognition', whisper, { dtype: 'q8' });
  console.log(`Whisper (${whisper}) ready (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
} catch (e) {
  failed++;
  console.error(`Whisper: ${e.message}`);
}
try {
  const { KokoroTTS } = await import('kokoro-js');
  await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });
  console.log(`Kokoro ready (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
} catch (e) {
  failed++;
  console.error(`Kokoro: ${e.message}`);
}
console.log(failed ? `${failed} model(s) could not be downloaded; they will download on first use instead.` : `Models are in ${dir}`);
process.exit(0);
