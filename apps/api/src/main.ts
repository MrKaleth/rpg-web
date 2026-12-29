import { existsSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';

const envFile = new URL('../../../.env', import.meta.url);
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const app = await NestFactory.create(AppModule);
configureApp(app);
await app.listen(Number(process.env['API_PORT'] ?? 3000), '127.0.0.1');
