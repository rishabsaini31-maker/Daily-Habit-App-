-- 007_ads.sql
-- Sponsored Ads & Campaigns table for Supabase PostgreSQL

CREATE TABLE IF NOT EXISTS public.app_ads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  sponsor_name TEXT NOT NULL DEFAULT 'Sponsored',
  image_url TEXT,
  cta_text TEXT NOT NULL DEFAULT 'Learn More',
  target_url TEXT NOT NULL,
  placement TEXT NOT NULL DEFAULT 'all' CHECK (placement IN ('all', 'home', 'insights', 'rewards')),
  priority INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  impressions_count INTEGER NOT NULL DEFAULT 0,
  clicks_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_ads_active_placement
  ON public.app_ads (is_active, placement, priority DESC);

ALTER TABLE public.app_ads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read active ads" ON public.app_ads;
CREATE POLICY "Public can read active ads"
  ON public.app_ads
  FOR SELECT
  USING (is_active = true);

DROP POLICY IF EXISTS "Admins can manage all ads" ON public.app_ads;
CREATE POLICY "Admins can manage all ads"
  ON public.app_ads
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE OR REPLACE FUNCTION public.increment_ad_impression(p_ad_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE public.app_ads
  SET impressions_count = impressions_count + 1
  WHERE id = p_ad_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_ad_click(p_ad_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE public.app_ads
  SET clicks_count = clicks_count + 1
  WHERE id = p_ad_id;
END;
$$;
