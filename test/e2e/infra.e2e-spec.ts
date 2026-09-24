/**
 * E2E: infra smoke — health probe, raw-Express router, Swagger docs, and the
 * uniform error envelope.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { closeTestApp, createTestApp } from '../helpers';

describe('Infrastructure (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  it('GET /health reports ok with the database up (not wrapped)', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.checks.database).toBe('up');
    expect(res.body).not.toHaveProperty('data'); // @BareResponse — raw JSON
  });

  it('GET /: unknown route → 404 in the uniform error shape', async () => {
    const res = await request(app.getHttpServer()).get('/api/nope').expect(404);
    expect(res.body).toMatchObject({
      success: false,
      statusCode: 404,
    });
    expect(res.body.requestId).toBeDefined(); // correlation id present on errors
  });

  it('raw Express router works under /express (bypasses Nest decorators)', async () => {
    const health = await request(app.getHttpServer()).get('/express/health').expect(200);
    expect(health.body.framework).toBe('express');
    expect(health.body.note).toMatch(/raw express\.Router/);

    const demo = await request(app.getHttpServer()).get('/express/demo').expect(200);
    expect(demo.headers['x-express-demo']).toBe('true');
    expect(demo.body.message).toMatch(/Raw Express handler/);

    const echo = await request(app.getHttpServer())
      .post('/express/echo')
      .send({ hello: 'world' })
      .expect(200);
    expect(echo.body.echo).toEqual({ hello: 'world' });
  });

  it('Swagger is served at /docs', async () => {
    const res = await request(app.getHttpServer()).get('/docs').expect(200);
    expect(res.text).toContain('swagger-ui');
  });
});