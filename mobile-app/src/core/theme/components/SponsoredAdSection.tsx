import React, { useEffect, useState, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Image, Linking } from 'react-native';
import { ExternalLink, Megaphone } from 'lucide-react-native';
import { colors, typography } from '../tokens';
import GlassCard from './GlassCard';
import syncService from '../../../services/sync/SyncService';

export interface ActiveAd {
  id: string;
  title: string;
  description: string;
  sponsor_name: string;
  image_url?: string | null;
  cta_text: string;
  target_url: string;
  placement: string;
}

interface SponsoredAdSectionProps {
  placement?: 'all' | 'home' | 'insights' | 'rewards';
}

export const SponsoredAdSection: React.FC<SponsoredAdSectionProps> = ({ placement = 'home' }) => {
  const [ads, setAds] = useState<ActiveAd[]>([]);
  const trackedImpressions = useRef<Set<string>>(new Set());

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      const active = await syncService.getActiveAds(placement);
      if (mounted && active.length > 0) {
        setAds(active);
        const topAd = active[0];
        if (topAd?.id && !trackedImpressions.current.has(topAd.id)) {
          trackedImpressions.current.add(topAd.id);
          syncService.recordAdImpression(topAd.id);
        }
      } else if (mounted) {
        setAds([]);
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, [placement]);

  if (ads.length === 0) return null;

  const ad = ads[0];

  const handlePress = async () => {
    if (!ad.target_url) return;
    if (!ad.target_url.startsWith('https://') && !ad.target_url.startsWith('http://')) {
      return;
    }
    syncService.recordAdClick(ad.id);
    try {
      const supported = await Linking.canOpenURL(ad.target_url);
      if (supported) {
        await Linking.openURL(ad.target_url);
      }
    } catch {
      // ignore invalid URLs
    }
  };

  return (
    <View style={styles.wrapper}>
      <GlassCard style={styles.card}>
        <View style={styles.topMetaRow}>
          <View style={styles.sponsoredBadge}>
            <Megaphone size={11} color={colors.primaryAccent} />
            <Text style={styles.sponsoredText}>
              {(ad.sponsor_name || 'SPONSORED').toUpperCase()}
            </Text>
          </View>
          <Text style={styles.adTag}>AD</Text>
        </View>

        <View style={styles.contentRow}>
          {ad.image_url ? (
            <Image source={{ uri: ad.image_url }} style={styles.bannerImage} resizeMode="cover" />
          ) : null}
          <View style={styles.textCol}>
            <Text style={styles.title} numberOfLines={2}>
              {ad.title}
            </Text>
            <Text style={styles.description} numberOfLines={3}>
              {ad.description}
            </Text>
          </View>
        </View>

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={handlePress}
          style={styles.ctaButton}
        >
          <Text style={styles.ctaText}>{ad.cta_text || 'Learn More'}</Text>
          <ExternalLink size={14} color="#000000" />
        </TouchableOpacity>
      </GlassCard>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    marginTop: 16,
  },
  card: {
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  topMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sponsoredBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sponsoredText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: colors.primaryAccent,
  },
  adTag: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.secondaryMutedText,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  bannerImage: {
    width: 60,
    height: 60,
    borderRadius: 12,
    backgroundColor: '#161920',
  },
  textCol: {
    flex: 1,
  },
  title: {
    ...typography.titleMedium,
    color: colors.primaryText,
    fontSize: 15,
    fontWeight: '700',
  },
  description: {
    ...typography.bodySmall,
    color: colors.secondaryMutedText,
    marginTop: 4,
    lineHeight: 18,
  },
  ctaButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: 999,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  ctaText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '700',
  },
});

export default SponsoredAdSection;
