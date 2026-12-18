import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export const HOME = process.env.TOKENLITE_HOME || path.join(os.homedir(), '.tokenlite');
export const MODELS = path.join(HOME, 'models');
export const STATS = path.join(HOME, 'stats.jsonl');
export const ensure = (d) => fs.mkdirSync(d, { recursive: true, mode: 0o700 });

// The one model v0.1 uses. Pinned to an exact revision and checksum: nothing else is ever downloaded.
export const MODEL = {
  name: 'Qwen2.5-Coder-0.5B-Instruct (Q4_K_M, Apache-2.0)',
  file: 'qwen2.5-coder-0.5b-instruct-q4_k_m.gguf',
  url: 'https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF/resolve/ebb2015119c907b064c512bf053e945850b5875f/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf',
  size: 491400064,
  sha256: '1d9614638d18024d0fbb36575a15f1302a3adf044df10345688ec4f6e1c4ff32',
};
export const modelPath = () => path.join(MODELS, MODEL.file);
