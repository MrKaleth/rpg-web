import { existsSync, readFileSync } from 'node:fs';
import { env as processEnv } from 'node:process';
import { URL } from 'node:url';
import { parseEnv } from 'node:util';

const file = new URL('../../.env', import.meta.url);
const env = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
const port = processEnv.API_PORT ?? env.API_PORT ?? 3000;

export default {
  '/api/**': { target: `http://127.0.0.1:${port}` },
};
