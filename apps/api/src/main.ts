import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';
import { loadRootEnv } from './database/database-config.js';

loadRootEnv();

const app = await NestFactory.create(AppModule);
app.enableShutdownHooks();
configureApp(app);
await app.listen(Number(process.env['API_PORT'] ?? 3000), '127.0.0.1');
