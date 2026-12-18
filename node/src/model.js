import fs from 'node:fs';
import crypto from 'node:crypto';
import { MODEL, MODELS, ensure, modelPath } from './paths.js';

export const hasModel = () => fs.existsSync(modelPath());

// Downloads the pinned model over HTTPS, checks size and SHA-256, and only then moves it into place.
export async function download(onProgress = () => {}) {
  ensure(MODELS);
  const part = modelPath() + '.part';
  const res = await fetch(MODEL.url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`download refused: HTTP ${res.status} (a firewall or proxy may block huggingface.co)`);
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(part, { mode: 0o600 });
  let got = 0;
  for await (const chunk of res.body) {
    hash.update(chunk); got += chunk.length;
    if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    onProgress(got, MODEL.size);
  }
  await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
  const sum = hash.digest('hex');
  if (got !== MODEL.size || sum !== MODEL.sha256) {
    fs.rmSync(part, { force: true });
    throw new Error('model file failed the checksum check and was deleted');
  }
  fs.renameSync(part, modelPath());
}

let cached;
export async function loadEngine() {
  let lib;
  try { lib = await import('node-llama-cpp'); }
  catch (e) { throw new Error('local engine (node-llama-cpp) is not installed or was blocked: ' + e.message); }
  const llama = await lib.getLlama({ logLevel: lib.LlamaLogLevel?.error ?? 'error' });
  return { lib, llama };
}

export async function ask(prompt, { system, maxTokens = 512 } = {}) {
  if (!hasModel()) throw new Error('no model yet: run  tokenlite setup');
  if (!cached) {
    const { lib, llama } = await loadEngine();
    const model = await llama.loadModel({ modelPath: modelPath() });
    const context = await model.createContext({ contextSize: 4096 });
    cached = { lib, model, context };
  }
  const session = new cached.lib.LlamaChatSession({
    contextSequence: cached.context.getSequence(),
    systemPrompt: system || 'You are a concise coding assistant. Answer with code or short plain sentences.',
  });
  try { return await session.prompt(prompt, { maxTokens, temperature: 0.2 }); }
  finally { session.dispose?.(); }
}
