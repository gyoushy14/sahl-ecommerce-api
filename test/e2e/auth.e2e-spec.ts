/**
 * E2E: authentication — register / login / refresh rotation / logout / revoke-all.
 * Also covers 401 ("who are you") semantics at the API level.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { closeTestApp, createTestApp, registerUser, truncateAll } from '../helpers';

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  beforeAll(async () => {
    app = await createTestApp();
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
  });

  describe('register', () => {
    it('creates an account and returns a token pair', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({ email: 'new@example.com', password: 'StrongPass123', firstName: 'New', lastName: 'User' })
        .expect(201);

      expect(res.body.success).toBe(true);
      expect(res.body.data.accessToken).toBeDefined();
      expect(res.body.data.refreshToken).toBeDefined();
      expect(res.body.data.user.email).toBe('new@example.com');
      expect(res.body.data.user).not.toHaveProperty('passwordHash');
      expect(res.body.data.user).not.toHaveProperty('password');
    });

    it('rejects duplicate emails with 409', async () => {
      await registerUser(app, 'dup@example.com');
      const res = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({ email: 'dup@example.com', password: 'StrongPass123', firstName: 'D', lastName: 'U' })
        .expect(409);
      expect(res.body.success).toBe(false);
    });

    it('rejects weak passwords (validation)', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({ email: 'weak@example.com', password: 'short', firstName: 'W', lastName: 'K' })
        .expect(400);
      expect(res.body.details).toBeDefined(); // validation errors as details
    });

    it('rejects unknown properties (forbidNonWhitelisted)', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({
          email: 'x@example.com',
          password: 'StrongPass123',
          firstName: 'X',
          lastName: 'Y',
          role: 'admin', // clients must NEVER self-assign roles
        })
        .expect(400);
      expect(res.body.success).toBe(false);
    });
  });

  describe('login', () => {
    it('logs in and issues a token pair', async () => {
      const { email, password } = await registerUser(app, 'login@example.com');
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email, password })
        .expect(200);
      expect(res.body.data.accessToken).toBeDefined();
    });

    it('returns 401 for a wrong password without leaking the account state', async () => {
      await registerUser(app, 'secure@example.com');
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: 'secure@example.com', password: 'WrongPass123' })
        .expect(401);
      expect(res.body.message).toBe('Invalid credentials');
    });

    it('returns 401 for an unknown email with the SAME message', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: 'ghost@example.com', password: 'Anything123' })
        .expect(401);
      expect(res.body.message).toBe('Invalid credentials');
    });
  });

  describe('protected endpoints without/with token', () => {
    it('GET /api/users/me without a token → 401', async () => {
      const res = await request(app.getHttpServer()).get('/api/users/me').expect(401);
      expect(res.body.success).toBe(false);
    });

    it('GET /api/users/me with a valid token → 200 + profile', async () => {
      const { tokens } = await registerUser(app, 'me@example.com');
      const res = await request(app.getHttpServer())
        .get('/api/users/me')
        .set('Authorization', `Bearer ${tokens.accessToken}`)
        .expect(200);
      expect(res.body.data.email).toBe('me@example.com');
    });
  });

  describe('refresh token rotation', () => {
    it('rotates: old refresh token becomes unusable after refresh', async () => {
      const { tokens } = await registerUser(app, 'rotate@example.com');

      // First refresh → new pair
      const first = await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({ refreshToken: tokens.refreshToken })
        .expect(200);
      expect(first.body.data.refreshToken).toBeDefined();
      expect(first.body.data.refreshToken).not.toBe(tokens.refreshToken);

      // Replaying the OLD refresh token must now FAIL (rotation invalidates it)
      const replay = await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({ refreshToken: tokens.refreshToken })
        .expect(401);
      expect(replay.body.success).toBe(false);

      // …but the rotated token still works
      await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({ refreshToken: first.body.data.refreshToken })
        .expect(200);
    });

    it('rejects a garbage refresh token', async () => {
      await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({ refreshToken: 'not-a-real-token' })
        .expect(401);
    });
  });

  describe('logout & revoke-all', () => {
    it('logout invalidates the refresh token', async () => {
      const { tokens } = await registerUser(app, 'logout@example.com');

      await request(app.getHttpServer())
        .post('/api/auth/logout')
        .send({ refreshToken: tokens.refreshToken })
        .expect(200);

      await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({ refreshToken: tokens.refreshToken })
        .expect(401);
    });

    it('revoke-all invalidates every session of the user', async () => {
      const { tokens } = await registerUser(app, 'revoke@example.com');

      await request(app.getHttpServer())
        .post('/api/auth/revoke-all')
        .set('Authorization', `Bearer ${tokens.accessToken}`)
        .expect(200);

      await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({ refreshToken: tokens.refreshToken })
        .expect(401);
    });
  });
});