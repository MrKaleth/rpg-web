import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getEngineInfo } from '@rpg/engine';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/database/prisma.service.js';

vi.mock('@rpg/engine', { spy: true });

it('GET /api/health returns the status and the engine identity', async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(PrismaService)
    .useValue({})
    .compile();
  const app = fixture.createNestApplication<INestApplication<Server>>();
  configureApp(app);

  try {
    await app.init();
    await request(app.getHttpServer())
      .get('/api/health')
      .expect(200, { status: 'ok', engine: { name: '@rpg/engine' } });
    expect(getEngineInfo).toHaveBeenCalledOnce();
  } finally {
    await app.close();
  }
});
