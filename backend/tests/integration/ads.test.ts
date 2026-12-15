import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createTestApp } from './test-helper.js';
import { Express } from 'express';

describe('Ads & Promotions API Endpoints', () => {
  let app: Express;
  let adminToken: string;
  let userToken: string;

  beforeEach(async () => {
    const testEnv = await createTestApp();
    app = testEnv.app;
    adminToken = testEnv.adminToken;
    userToken = testEnv.userToken;
  });

  it('blocks non-admin users from creating or listing admin ads', async () => {
    const res = await request(app)
      .post('/api/v1/admin/ads')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        title: 'Unauthorized Ad',
        description: 'Should fail',
        targetUrl: 'https://example.com',
      });
    expect(res.status).toBe(403);
  });

  it('allows admin to create, toggle, track impressions/clicks, and delete ads', async () => {
    const createRes = await request(app)
      .post('/api/v1/admin/ads')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Focus Pro Headphones',
        description: 'Block noise while you work.',
        sponsorName: 'AudioPartner',
        ctaText: 'Shop Now',
        targetUrl: 'https://example.com/headphones',
        placement: 'home',
        priority: 10,
        isActive: true,
      });

    expect(createRes.status).toBe(201);
    const adId = createRes.body.data.id;

    // Public active ads endpoint returns the ad for home placement
    const activeRes = await request(app).get('/api/v1/ads/active?placement=home');
    expect(activeRes.status).toBe(200);
    expect(activeRes.body.ads).toHaveLength(1);
    expect(activeRes.body.ads[0].title).toBe('Focus Pro Headphones');

    // Track impression and click
    const impRes = await request(app).post(`/api/v1/ads/${adId}/impression`);
    expect(impRes.status).toBe(200);

    const clickRes = await request(app).post(`/api/v1/ads/${adId}/click`);
    expect(clickRes.status).toBe(200);

    // Verify counts in admin list
    const listRes = await request(app)
      .get('/api/v1/admin/ads')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data[0].impressions_count).toBe(1);
    expect(listRes.body.data[0].clicks_count).toBe(1);

    // Pause ad
    const toggleRes = await request(app)
      .patch(`/api/v1/admin/ads/${adId}/toggle`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(toggleRes.status).toBe(200);
    expect(toggleRes.body.data.is_active).toBe(false);

    // Active ads should now be empty
    const activeAfterPause = await request(app).get('/api/v1/ads/active?placement=home');
    expect(activeAfterPause.body.ads).toHaveLength(0);

    // Delete ad
    const delRes = await request(app)
      .delete(`/api/v1/admin/ads/${adId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delRes.status).toBe(200);
  });
});
