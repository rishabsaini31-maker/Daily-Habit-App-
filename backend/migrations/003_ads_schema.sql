-- 003_ads_schema.sql
-- Sponsored Ads & Campaigns managed from Admin Panel and displayed in Mobile App

CREATE TABLE IF NOT EXISTS app_ads (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  sponsor_name TEXT NOT NULL DEFAULT 'Sponsored',
  image_url TEXT,
  cta_text TEXT NOT NULL DEFAULT 'Learn More',
  target_url TEXT NOT NULL,
  placement TEXT NOT NULL DEFAULT 'all' CHECK(placement IN ('all', 'home', 'insights', 'rewards')),
  priority INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  impressions_count INTEGER NOT NULL DEFAULT 0,
  clicks_count INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_app_ads_active_placement ON app_ads(is_active, placement, priority DESC);
