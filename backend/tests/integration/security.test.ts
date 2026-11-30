import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createTestApp } from './test-helper.js';
import { Express } from 'express';
import { JwtTokenService } from '../../src/infrastructure/security/jwt-token.service.js';

describe('Security Hardening & Vulnerability Regression Suite', () => {
  let app: Express;

  beforeEach(async () => {
    const testEnv = await createTestApp();
    app = testEnv.app;
  });

  it('sets Helmet security headers and disables X-Powered-By', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
  });

  it('rejects unauthenticated and cross-user guest data migration (/focus/migrate-guest)', async () => {
    // 1. Unauthenticated request must return 401
    const unauthRes = await request(app)
      .post('/api/v1/focus/migrate-guest')
      .send({ guestId: 'guest_123', oauthSub: 'victim_user_id' });
    expect(unauthRes.status).toBe(401);

    // 2. Authenticated user attempting to migrate into another user's account must return 403
    const authRes = await request(app)
      .post('/api/v1/auth/anonymous')
      .send({ deviceId: 'attacker_device_01' });
    const attackerToken = authRes.body.token;

    const crossUserRes = await request(app)
      .post('/api/v1/focus/migrate-guest')
      .set('Authorization', `Bearer ${attackerToken}`)
      .send({ guestId: 'guest_123', oauthSub: 'victim_user_id' });
    expect(crossUserRes.status).toBe(403);

    // 3. Authenticated user migrating into their own account succeeds
    const ownUserRes = await request(app)
      .post('/api/v1/focus/migrate-guest')
      .set('Authorization', `Bearer ${attackerToken}`)
      .send({ guestId: 'guest_123', oauthSub: authRes.body.user.id });
    expect(ownUserRes.status).toBe(200);
    expect(ownUserRes.body.migrated).toBe(true);
  });

  it('rejects hardcoded OTP bypasses and locks out after 5 failed SMTP OTP attempts', async () => {
    const email = 'bruteforce_guard@dailyhabit.app';
    const sendRes = await request(app)
      .post('/api/v1/auth/send-smtp-otp')
      .send({ email });
    expect(sendRes.status).toBe(200);
    const validCode = sendRes.body.code;

    // Hardcoded bypasses must fail
    const bypass1 = await request(app)
      .post('/api/v1/auth/verify-smtp-otp')
      .send({ email, code: '123456' });
    if (validCode !== '123456') expect(bypass1.status).toBe(400);

    const bypass2 = await request(app)
      .post('/api/v1/auth/verify-smtp-otp')
      .send({ email, code: '778899' });
    if (validCode !== '778899') expect(bypass2.status).toBe(400);

    // Trigger 5 failed attempts total (3 more)
    for (let i = 0; i < 3; i++) {
      await request(app)
        .post('/api/v1/auth/verify-smtp-otp')
        .send({ email, code: '000001' });
    }

    // Even the valid code must now be rejected because OTP was invalidated after 5 failures
    const afterLockout = await request(app)
      .post('/api/v1/auth/verify-smtp-otp')
      .send({ email, code: validCode });
    expect(afterLockout.status).toBe(400);
  });

  it('rejects JWT alg:none tokens and enforces JWT_SECRET in production', () => {
    const tokenService = new JwtTokenService('a-very-secure-32-character-secret-key!');
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ sub: 'admin-id', role: 'ADMIN' })).toString('base64url');
    const forgedToken = `${header}.${payload}.`;

    expect(tokenService.verifyToken(forgedToken)).toBeNull();

    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.JWT_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.JWT_SECRET;
      expect(() => new JwtTokenService()).toThrow(/JWT_SECRET/);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevSecret !== undefined) process.env.JWT_SECRET = prevSecret;
    }
  });

  it('blocks client is_pro spoofing and unauthenticated RevenueCat webhooks', async () => {
    const authRes = await request(app).post('/api/v1/auth/anonymous').send({});
    const token = authRes.body.token;

    const spoofRes = await request(app)
      .patch('/api/v1/focus/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ is_pro: true });
    expect(spoofRes.status).toBe(403);

    const badWebhook = await request(app)
      .post('/api/v1/webhooks/revenuecat')
      .set('Authorization', 'Bearer wrong_secret')
      .send({ event: { type: 'INITIAL_PURCHASE', app_user_id: authRes.body.user.id } });
    expect(badWebhook.status).toBe(401);
  });
});
