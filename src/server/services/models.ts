/**
 * Where local AI models (Whisper, Kokoro) are kept: the shared cache (on the website, every
 * studio's), unless this process may not write where the model's files go there (a folder from
 * before isolation, say). Then the studio uses its own cache, so voice and transcription still
 * work. The choice is made before loading: the model library does not recover from a failed load.
 */
import fs from 'node:fs';
import path from 'node:path';
import { CACHE_DIR, SHARED_CACHE_DIR } from '../config';

/** Can this process create or write everything on the way to `dir` (the parts that exist must be writable)? */
export const canWriteTo = (dir: string): boolean => {
  let p = path.resolve(dir);
  const parts: string[] = [];
  while (!fs.existsSync(p)) {
    parts.unshift(p);
    const up = path.dirname(p);
    if (up === p) return false;
    p = up;
  }
  // the deepest part that exists must take new entries; the parts below it will be ours
  try {
    fs.accessSync(p, fs.constants.W_OK | fs.constants.X_OK);
  } catch {
    return false;
  }
  return parts.length > 0 || fs.statSync(p).isDirectory();
};

/** The model cache to use for a model (e.g. "onnx-community/Kokoro-82M-v1.0-ONNX"). */
export const modelCacheDir = (model: string): string => {
  const shared = path.join(SHARED_CACHE_DIR, 'models');
  const own = path.join(CACHE_DIR, 'models');
  if (shared === own) return own;
  const where = path.join(shared, model);
  if (canWriteTo(where) && canWriteTo(path.join(where, 'onnx'))) return shared;
  console.warn(`[models] can't write ${where}; using this studio's own model cache`);
  return own;
};
