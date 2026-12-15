import { Database as DatabaseType } from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';
import { PgConnection } from '../pg-connection.js';

export type AdPlacement = 'all' | 'home' | 'insights' | 'rewards';

export interface AdRecord {
  id: string;
  title: string;
  description: string;
  sponsor_name: string;
  image_url: string | null;
  cta_text: string;
  target_url: string;
  placement: AdPlacement;
  priority: number;
  is_active: boolean;
  impressions_count: number;
  clicks_count: number;
  created_at: string;
  updated_at: string;
}

export interface CreateAdDTO {
  title: string;
  description: string;
  sponsorName?: string;
  imageUrl?: string | null;
  ctaText?: string;
  targetUrl: string;
  placement?: AdPlacement;
  priority?: number;
  isActive?: boolean;
}

export interface IAdRepository {
  listActive(placement?: string): Promise<AdRecord[]>;
  listAll(): Promise<AdRecord[]>;
  create(input: CreateAdDTO): Promise<AdRecord>;
  update(id: string, input: Partial<CreateAdDTO>): Promise<AdRecord | null>;
  toggle(id: string, isActive: boolean): Promise<AdRecord | null>;
  delete(id: string): Promise<boolean>;
  recordImpression(id: string): Promise<void>;
  recordClick(id: string): Promise<void>;
}

function mapAdRow(row: any): AdRecord {
  return {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description),
    sponsor_name: String(row.sponsor_name || 'Sponsored'),
    image_url: row.image_url ? String(row.image_url) : null,
    cta_text: String(row.cta_text || 'Learn More'),
    target_url: String(row.target_url),
    placement: (row.placement || 'all') as AdPlacement,
    priority: Number(row.priority || 0),
    is_active: Boolean(row.is_active),
    impressions_count: Number(row.impressions_count || 0),
    clicks_count: Number(row.clicks_count || 0),
    created_at: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

export class SqliteAdRepository implements IAdRepository {
  constructor(private readonly db: DatabaseType) {}

  async listActive(placement?: string): Promise<AdRecord[]> {
    const rows =
      placement && placement !== 'all'
        ? this.db
            .prepare(
              `SELECT * FROM app_ads WHERE is_active = 1 AND (placement = 'all' OR placement = ?) ORDER BY priority DESC, created_at DESC`
            )
            .all(placement)
        : this.db
            .prepare(`SELECT * FROM app_ads WHERE is_active = 1 ORDER BY priority DESC, created_at DESC`)
            .all();
    return (rows as any[]).map(mapAdRow);
  }

  async listAll(): Promise<AdRecord[]> {
    const rows = this.db
      .prepare(`SELECT * FROM app_ads ORDER BY priority DESC, created_at DESC`)
      .all();
    return (rows as any[]).map(mapAdRow);
  }

  async create(input: CreateAdDTO): Promise<AdRecord> {
    const id = uuidv4();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO app_ads (
          id, title, description, sponsor_name, image_url, cta_text, target_url,
          placement, priority, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.title.trim(),
        input.description.trim(),
        (input.sponsorName || 'Sponsored').trim(),
        input.imageUrl || null,
        (input.ctaText || 'Learn More').trim(),
        input.targetUrl.trim(),
        input.placement || 'all',
        input.priority ?? 0,
        input.isActive !== false ? 1 : 0,
        now,
        now
      );
    const created = this.db.prepare(`SELECT * FROM app_ads WHERE id = ?`).get(id);
    return mapAdRow(created);
  }

  async update(id: string, input: Partial<CreateAdDTO>): Promise<AdRecord | null> {
    const existing = this.db.prepare(`SELECT * FROM app_ads WHERE id = ?`).get(id) as any;
    if (!existing) return null;

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE app_ads SET
          title = ?, description = ?, sponsor_name = ?, image_url = ?, cta_text = ?,
          target_url = ?, placement = ?, priority = ?, is_active = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.title !== undefined ? input.title.trim() : existing.title,
        input.description !== undefined ? input.description.trim() : existing.description,
        input.sponsorName !== undefined ? input.sponsorName.trim() : existing.sponsor_name,
        input.imageUrl !== undefined ? input.imageUrl : existing.image_url,
        input.ctaText !== undefined ? input.ctaText.trim() : existing.cta_text,
        input.targetUrl !== undefined ? input.targetUrl.trim() : existing.target_url,
        input.placement !== undefined ? input.placement : existing.placement,
        input.priority !== undefined ? input.priority : existing.priority,
        input.isActive !== undefined ? (input.isActive ? 1 : 0) : existing.is_active,
        now,
        id
      );

    const updated = this.db.prepare(`SELECT * FROM app_ads WHERE id = ?`).get(id);
    return mapAdRow(updated);
  }

  async toggle(id: string, isActive: boolean): Promise<AdRecord | null> {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(`UPDATE app_ads SET is_active = ?, updated_at = ? WHERE id = ?`)
      .run(isActive ? 1 : 0, now, id);
    if (res.changes === 0) return null;
    const row = this.db.prepare(`SELECT * FROM app_ads WHERE id = ?`).get(id);
    return mapAdRow(row);
  }

  async delete(id: string): Promise<boolean> {
    const res = this.db.prepare(`DELETE FROM app_ads WHERE id = ?`).run(id);
    return res.changes > 0;
  }

  async recordImpression(id: string): Promise<void> {
    this.db
      .prepare(`UPDATE app_ads SET impressions_count = impressions_count + 1 WHERE id = ?`)
      .run(id);
  }

  async recordClick(id: string): Promise<void> {
    this.db
      .prepare(`UPDATE app_ads SET clicks_count = clicks_count + 1 WHERE id = ?`)
      .run(id);
  }
}

export class PgAdRepository implements IAdRepository {
  async listActive(placement?: string): Promise<AdRecord[]> {
    const res =
      placement && placement !== 'all'
        ? await PgConnection.query(
            `SELECT * FROM app_ads WHERE is_active = true AND (placement = 'all' OR placement = $1) ORDER BY priority DESC, created_at DESC`,
            [placement]
          )
        : await PgConnection.query(
            `SELECT * FROM app_ads WHERE is_active = true ORDER BY priority DESC, created_at DESC`
          );
    return res.rows.map(mapAdRow);
  }

  async listAll(): Promise<AdRecord[]> {
    const res = await PgConnection.query(
      `SELECT * FROM app_ads ORDER BY priority DESC, created_at DESC`
    );
    return res.rows.map(mapAdRow);
  }

  async create(input: CreateAdDTO): Promise<AdRecord> {
    const id = uuidv4();
    const res = await PgConnection.query(
      `INSERT INTO app_ads (
        id, title, description, sponsor_name, image_url, cta_text, target_url,
        placement, priority, is_active
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *`,
      [
        id,
        input.title.trim(),
        input.description.trim(),
        (input.sponsorName || 'Sponsored').trim(),
        input.imageUrl || null,
        (input.ctaText || 'Learn More').trim(),
        input.targetUrl.trim(),
        input.placement || 'all',
        input.priority ?? 0,
        input.isActive !== false,
      ]
    );
    return mapAdRow(res.rows[0]);
  }

  async update(id: string, input: Partial<CreateAdDTO>): Promise<AdRecord | null> {
    const existingRes = await PgConnection.query(`SELECT * FROM app_ads WHERE id = $1`, [id]);
    if (existingRes.rows.length === 0) return null;
    const existing = existingRes.rows[0];

    const res = await PgConnection.query(
      `UPDATE app_ads SET
        title = $1, description = $2, sponsor_name = $3, image_url = $4, cta_text = $5,
        target_url = $6, placement = $7, priority = $8, is_active = $9, updated_at = NOW()
       WHERE id = $10
       RETURNING *`,
      [
        input.title !== undefined ? input.title.trim() : existing.title,
        input.description !== undefined ? input.description.trim() : existing.description,
        input.sponsorName !== undefined ? input.sponsorName.trim() : existing.sponsor_name,
        input.imageUrl !== undefined ? input.imageUrl : existing.image_url,
        input.ctaText !== undefined ? input.ctaText.trim() : existing.cta_text,
        input.targetUrl !== undefined ? input.targetUrl.trim() : existing.target_url,
        input.placement !== undefined ? input.placement : existing.placement,
        input.priority !== undefined ? input.priority : existing.priority,
        input.isActive !== undefined ? input.isActive : existing.is_active,
        id,
      ]
    );
    return mapAdRow(res.rows[0]);
  }

  async toggle(id: string, isActive: boolean): Promise<AdRecord | null> {
    const res = await PgConnection.query(
      `UPDATE app_ads SET is_active = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [isActive, id]
    );
    if (res.rows.length === 0) return null;
    return mapAdRow(res.rows[0]);
  }

  async delete(id: string): Promise<boolean> {
    const res = await PgConnection.query(`DELETE FROM app_ads WHERE id = $1`, [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async recordImpression(id: string): Promise<void> {
    await PgConnection.query(
      `UPDATE app_ads SET impressions_count = impressions_count + 1 WHERE id = $1`,
      [id]
    );
  }

  async recordClick(id: string): Promise<void> {
    await PgConnection.query(
      `UPDATE app_ads SET clicks_count = clicks_count + 1 WHERE id = $1`,
      [id]
    );
  }
}
