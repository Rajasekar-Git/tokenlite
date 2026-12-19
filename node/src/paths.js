import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export const HOME = process.env.TOKENLITE_HOME || path.join(os.homedir(), '.tokenlite');
export const STATS = path.join(HOME, 'stats.jsonl');
export const ensure = (d) => fs.mkdirSync(d, { recursive: true, mode: 0o700 });

