import { NativeModules, Platform } from 'react-native';
import { supabase } from '../supabase/client';
import { UserProfile } from '../supabase/auth';
import oAuthService from '../oauth/OAuthService';
import { RealtimeChannel } from '@supabase/supabase-js';
import { api } from '../api';
import deviceStateStore from '../persistence/DeviceStateStore';

const { FocusBlockerModule } = NativeModules;

export interface SyncBlockedTarget {
  id: string;
  user_id?: string;
  platform: 'ios' | 'android';
  package_or_token: string;
  display_name: string;
  is_surgical_feed_only: boolean;
  daily_limit_minutes?: number; // 0 = Always blocked during focus, > 0 = Daily allowance (e.g. 20, 30, 60 mins)
  time_spent_today_minutes?: number; // Usage accumulated today in this 24-hour cycle
  category?: 'social' | 'entertainment' | 'gaming' | 'productivity' | 'custom' | string;
  last_reset_date?: string; // YYYY-MM-DD
  created_at?: string;
}

export interface SyncFocusSession {
  id: string;
  user_id?: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  strictness_mode: 'normal' | 'deep_focus' | 'friend_or_nfc';
  status: 'active' | 'completed' | 'broken';
  time_saved_minutes: number;
}

export interface SyncSchedule {
  id: string;
  user_id?: string;
  title: string;
  trigger_type: 'time' | 'geofence' | 'health_steps';
  days_of_week: number[];
  start_time?: string;
  end_time?: string;
  geofence_lat?: number;
  geofence_lng?: number;
  geofence_radius_m?: number;
  step_goal?: number;
  is_active: boolean;
}

export interface SyncDailyMetric {
  id?: string;
  user_id?: string;
  metric_date: string;
  focus_score: number;
  total_screen_time_min: number;
  blocked_time_min: number;
  interceptions_count: number;
  gems_earned: number;
}

export interface AppRemoteConfig {
  surgical_selectors: {
    instagram: string[];
    youtube: string[];
  };
  paywall_config: {
    yearly_price: string;
    monthly_price: string;
    trial_days: number;
    headline?: string;
  };
  feature_flags: {
    nfc_lock_enabled: boolean;
    step_unlock_enabled: boolean;
    friend_lock_enabled: boolean;
    anti_uninstall_enabled?: boolean;
  };
}

/**
 * Pure In-Memory Reactive State Manager with Direct Supabase Persistence & Realtime:
 * - 0% local database / 0% AsyncStorage / 0% SQLite
 * - Single source of truth is Supabase PostgreSQL
 * - Realtime subscriptions push live changes into in-memory state
 * - Direct Supabase RPC calls for atomic game engine & blocking calculations
 */
class SyncService {
  // In-Memory Reactive State (Zero local storage / Zero SQLite)
  private inMemoryProfile: UserProfile | null = null;
  private inMemoryBlockedTargets: SyncBlockedTarget[] = [];
  private inMemorySchedules: SyncSchedule[] = [];
  private inMemoryActiveSession: SyncFocusSession | null = null;
  private inMemoryPastSessions: SyncFocusSession[] = [];
  private inMemoryDailyMetrics: SyncDailyMetric | null = null;
  private inMemoryRemoteConfig: AppRemoteConfig = {
    surgical_selectors: {
      instagram: ['clips_viewer_view_pager', 'reels_tray_container', 'reel_viewer_container'],
      youtube: ['reel_recycler', 'shorts_shelf'],
    },
    paywall_config: {
      yearly_price: '$49.99',
      monthly_price: '$8.99',
      trial_days: 7,
      headline: 'Unlock Total Digital Freedom',
    },
    feature_flags: {
      nfc_lock_enabled: true,
      step_unlock_enabled: true,
      friend_lock_enabled: true,
      anti_uninstall_enabled: true,
    },
  };

  private isInitialized: boolean = false;
  private currentUserId: string = '';
  private listeners: (() => void)[] = [];
  private realtimeChannel: RealtimeChannel | null = null;

  // ==========================================
  // INITIALIZATION & PERSISTED HYDRATION
  // ==========================================
  private async hydrateFromDeviceStore(): Promise<void> {
    try {
      const saved = await deviceStateStore.load();
      if (saved.profile) this.inMemoryProfile = saved.profile;
      if (Array.isArray(saved.blockedTargets)) this.inMemoryBlockedTargets = saved.blockedTargets;
      if (Array.isArray(saved.schedules)) this.inMemorySchedules = saved.schedules;
      if (saved.activeSession !== undefined) this.inMemoryActiveSession = saved.activeSession;
      if (Array.isArray(saved.pastSessions)) this.inMemoryPastSessions = saved.pastSessions;
      if (saved.todayMetrics) this.inMemoryDailyMetrics = saved.todayMetrics;
      this.syncNativeDailyLimits();
    } catch (err) {
      console.warn('hydrateFromDeviceStore warning:', err);
    }
  }

  private persistLocalState(): void {
    deviceStateStore
      .update({
        profile: this.inMemoryProfile,
        blockedTargets: this.inMemoryBlockedTargets,
        schedules: this.inMemorySchedules,
        activeSession: this.inMemoryActiveSession,
        pastSessions: this.inMemoryPastSessions,
        todayMetrics: this.inMemoryDailyMetrics,
      })
      .catch(() => {});
    this.syncNativeDailyLimits();
  }

  private syncNativeDailyLimits(): void {
    if (Platform.OS === 'android' && FocusBlockerModule?.syncDailyLimits) {
      const payload = this.inMemoryBlockedTargets.map((t) => ({
        package_or_token: t.package_or_token,
        display_name: t.display_name,
        daily_limit_minutes: t.daily_limit_minutes || 0,
        is_always_blocked: false,
      }));
      FocusBlockerModule.syncDailyLimits(JSON.stringify(payload)).catch(() => {});
    }
  }

  async init(explicitUserId?: string): Promise<void> {
    try {
      const uid = explicitUserId || (await this.resolveUserId());
      this.currentUserId = uid;

      // Hydrate persisted device state FIRST so 2nd+ app launches restore everything instantly
      await this.hydrateFromDeviceStore();
      this.initDefaultInMemoryState();

      // Load all datasets directly from Supabase in parallel with a 1500ms safety timeout
      const fetchPromise = Promise.all([
        this.fetchProfileFromSupabase(uid),
        this.fetchTargetsFromSupabase(uid),
        this.fetchSchedulesFromSupabase(uid),
        this.fetchSessionsFromSupabase(uid),
        this.fetchMetricsFromSupabase(uid),
      ]);
      const timeoutPromise = new Promise((resolve) => setTimeout(resolve, 1500));
      await Promise.race([fetchPromise, timeoutPromise]);

      this.persistLocalState();

      // Subscribe to Supabase Realtime channels
      this.setupRealtimeSubscriptions(uid);
      this.isInitialized = true;
      this.notifyListeners();
    } catch (err) {
      console.warn('SyncService init direct fetch warning:', err);
      this.initDefaultInMemoryState();
      this.isInitialized = true;
      this.notifyListeners();
    }
  }

  private async resolveUserId(): Promise<string> {
    const oauthUser = oAuthService.getCurrentOAuthUser();
    if (oauthUser?.sub) {
      return oauthUser.sub;
    }
    return await oAuthService.getDeviceGuestId();
  }

  private initDefaultInMemoryState() {
    if (!this.inMemoryProfile) {
      this.inMemoryProfile = {
        id: this.currentUserId || 'guest_user',
        display_name: 'Focus Pioneer',
        streak_days: 0,
        total_gems: 0,
        tier_rank: 'Bronze',
        daily_baseline_minutes: 270,
        is_pro: false,
      };
    }
    if (this.inMemoryBlockedTargets.length === 0) {
      this.inMemoryBlockedTargets = [];
    }
    if (this.inMemorySchedules.length === 0) {
      this.inMemorySchedules = [];
    }
    if (!this.inMemoryDailyMetrics) {
      this.inMemoryDailyMetrics = {
        metric_date: new Date().toISOString().split('T')[0],
        focus_score: 100,
        total_screen_time_min: 0,
        blocked_time_min: 0,
        interceptions_count: 0,
        gems_earned: 0,
      };
    }
  }

  // ==========================================
  // DIRECT SUPABASE FETCHERS
  // ==========================================
  private async fetchProfileFromSupabase(uid: string): Promise<void> {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', uid)
        .maybeSingle();

      if (data && !error) {
        this.inMemoryProfile = data as UserProfile;
      } else if (!this.inMemoryProfile) {
        // Auto-seed profile row in Supabase only if not already hydrated locally
        const defaultProfile: UserProfile = {
          id: uid,
          display_name: 'Focus Pioneer',
          streak_days: 0,
          total_gems: 0,
          tier_rank: 'Bronze',
          daily_baseline_minutes: 270,
          is_pro: false,
        };
        await supabase.from('profiles').upsert(defaultProfile);
        this.inMemoryProfile = defaultProfile;
      }
    } catch {
      this.initDefaultInMemoryState();
    }
  }

  private async fetchTargetsFromSupabase(uid: string): Promise<void> {
    try {
      const { data, error } = await supabase
        .from('blocked_targets')
        .select('*')
        .eq('user_id', uid);

      if (data && data.length > 0 && !error) {
        const todayStr = new Date().toISOString().split('T')[0];
        this.inMemoryBlockedTargets = data.map((t: any) => {
          const isPastDay = t.last_reset_date && t.last_reset_date < todayStr;
          return {
            id: t.id,
            user_id: t.user_id,
            platform: t.platform || 'android',
            package_or_token: t.package_or_token,
            display_name: t.display_name,
            is_surgical_feed_only: Boolean(t.is_surgical_feed_only),
            daily_limit_minutes: Number(t.daily_limit_minutes) || 0,
            time_spent_today_minutes: isPastDay ? 0 : (Number(t.time_spent_today_minutes) || 0),
            category: t.category || 'social',
            last_reset_date: isPastDay ? todayStr : (t.last_reset_date || todayStr),
            created_at: t.created_at,
          };
        });
      } else {
        this.inMemoryBlockedTargets = [];
      }
    } catch {
      this.initDefaultInMemoryState();
    }
  }

  private async fetchSchedulesFromSupabase(uid: string): Promise<void> {
    try {
      const { data, error } = await supabase
        .from('schedules')
        .select('*')
        .eq('user_id', uid);

      if (data && data.length > 0 && !error) {
        this.inMemorySchedules = data as SyncSchedule[];
      } else {
        this.inMemorySchedules = [];
      }
    } catch {
      this.initDefaultInMemoryState();
    }
  }

  private async fetchSessionsFromSupabase(uid: string): Promise<void> {
    try {
      const { data, error } = await supabase
        .from('focus_sessions')
        .select('*')
        .eq('user_id', uid)
        .order('start_time', { ascending: false })
        .limit(50);

      if (data && !error) {
        const active = data.find((s: any) => s.status === 'active');
        if (active) {
          const expiresAt = new Date(active.end_time).getTime();
          if (Date.now() > expiresAt) {
            // Naturally expired
            this.inMemoryActiveSession = null;
            await this.completeSession(active.id);
          } else {
            this.inMemoryActiveSession = active as SyncFocusSession;
          }
        } else {
          this.inMemoryActiveSession = null;
        }
        this.inMemoryPastSessions = data.filter((s: any) => s.status !== 'active') as SyncFocusSession[];
      }
    } catch {
      this.inMemoryActiveSession = null;
      this.inMemoryPastSessions = [];
    }
  }

  private async fetchMetricsFromSupabase(uid: string): Promise<void> {
    try {
      const todayStr = new Date().toISOString().split('T')[0];
      const { data, error } = await supabase
        .from('daily_metrics')
        .select('*')
        .eq('user_id', uid)
        .eq('metric_date', todayStr)
        .maybeSingle();

      if (data && !error) {
        this.inMemoryDailyMetrics = data as SyncDailyMetric;
      } else {
        const defaultMetric: SyncDailyMetric = {
          user_id: uid,
          metric_date: todayStr,
          focus_score: 100,
          total_screen_time_min: 0,
          blocked_time_min: 0,
          interceptions_count: 0,
          gems_earned: 0,
        };
        await supabase.from('daily_metrics').upsert(defaultMetric);
        this.inMemoryDailyMetrics = defaultMetric;
      }
    } catch {
      this.initDefaultInMemoryState();
    }
  }

  // ==========================================
  // SUPABASE REALTIME SUBSCRIPTIONS
  // ==========================================
  setupRealtimeSubscriptions(userId: string): () => void {
    if (this.realtimeChannel) {
      supabase.removeChannel(this.realtimeChannel);
    }

    this.realtimeChannel = supabase
      .channel(`realtime_focus_${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles', filter: `id=eq.${userId}` },
        (payload) => {
          if (payload.new) {
            this.inMemoryProfile = payload.new as UserProfile;
            this.notifyListeners();
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'blocked_targets', filter: `user_id=eq.${userId}` },
        () => {
          this.fetchTargetsFromSupabase(userId).then(() => this.notifyListeners());
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'schedules', filter: `user_id=eq.${userId}` },
        () => {
          this.fetchSchedulesFromSupabase(userId).then(() => this.notifyListeners());
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'focus_sessions', filter: `user_id=eq.${userId}` },
        () => {
          this.fetchSessionsFromSupabase(userId).then(() => this.notifyListeners());
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'daily_metrics', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (payload.new) {
            this.inMemoryDailyMetrics = payload.new as SyncDailyMetric;
            this.notifyListeners();
          }
        }
      )
      .subscribe();

    return () => {
      if (this.realtimeChannel) {
        supabase.removeChannel(this.realtimeChannel);
        this.realtimeChannel = null;
      }
    };
  }

  // ==========================================
  // IN-MEMORY GETTERS (0ms Response)
  // ==========================================
  async fetchRemoteConfig(): Promise<AppRemoteConfig> {
    try {
      const { data, error } = await supabase.from('app_remote_config').select('key, value');
      if (!error && data) {
        data.forEach((row: any) => {
          if (row.key === 'surgical_selectors') this.inMemoryRemoteConfig.surgical_selectors = row.value;
          if (row.key === 'paywall_config') this.inMemoryRemoteConfig.paywall_config = row.value;
          if (row.key === 'feature_flags') this.inMemoryRemoteConfig.feature_flags = row.value;
        });
      }
    } catch (err) {
      console.warn('SyncService fetchRemoteConfig warning:', err);
    }
    return this.inMemoryRemoteConfig;
  }

  getRemoteConfig(): AppRemoteConfig {
    return this.inMemoryRemoteConfig;
  }

  async getProfile(): Promise<UserProfile> {
    if (!this.isInitialized || !this.inMemoryProfile) {
      await this.init();
    }
    return (
      this.inMemoryProfile || {
        id: this.currentUserId || 'guest_prod_0',
        display_name: 'DHI Focus Member',
        streak_days: 0,
        total_gems: 0,
        tier_rank: 'Bronze',
        daily_baseline_minutes: 270,
        is_pro: false,
      }
    );
  }

  async getBlockedTargets(): Promise<SyncBlockedTarget[]> {
    if (!this.isInitialized) {
      await this.init();
    }
    return this.inMemoryBlockedTargets;
  }

  async getSchedules(): Promise<SyncSchedule[]> {
    if (!this.isInitialized) {
      await this.init();
    }
    return this.inMemorySchedules;
  }

  async getActiveSession(): Promise<SyncFocusSession | null> {
    if (!this.isInitialized) {
      await this.init();
    }
    if (this.inMemoryActiveSession) {
      const expiresAt = new Date(this.inMemoryActiveSession.end_time).getTime();
      if (Date.now() > expiresAt) {
        await this.completeSession(this.inMemoryActiveSession.id);
        return null;
      }
    }
    return this.inMemoryActiveSession;
  }

  async getPastSessions(): Promise<SyncFocusSession[]> {
    if (!this.isInitialized) {
      await this.init();
    }
    return this.inMemoryPastSessions;
  }

  async getTodayMetrics(): Promise<SyncDailyMetric> {
    if (!this.isInitialized || !this.inMemoryDailyMetrics) {
      await this.init();
    }
    return (
      this.inMemoryDailyMetrics || {
        metric_date: new Date().toISOString().split('T')[0],
        focus_score: 100,
        total_screen_time_min: 0,
        blocked_time_min: 0,
        interceptions_count: 0,
        gems_earned: 0,
      }
    );
  }

  // ==========================================
  // DIRECT SUPABASE MUTATIONS & RPC CALLS
  // ==========================================
  async updateProfile(updates: Partial<UserProfile>): Promise<UserProfile> {
    const current = await this.getProfile();
    const updated: UserProfile = { ...current, ...updates };
    this.inMemoryProfile = updated;
    this.persistLocalState();
    this.notifyListeners();

    // Direct write to Supabase profiles table
    supabase
      .from('profiles')
      .update(updates)
      .eq('id', updated.id)
      .then();

    return updated;
  }

  async addBlockedTarget(target: SyncBlockedTarget): Promise<void> {
    const todayStr = new Date().toISOString().split('T')[0];
    const targetWithDefaults: SyncBlockedTarget = {
      ...target,
      daily_limit_minutes: target.daily_limit_minutes !== undefined ? target.daily_limit_minutes : 0,
      time_spent_today_minutes: target.time_spent_today_minutes || 0,
      category: target.category || 'custom',
      last_reset_date: target.last_reset_date || todayStr,
    };
    const filtered = this.inMemoryBlockedTargets.filter(
      (t) => t.package_or_token !== target.package_or_token
    );
    filtered.push(targetWithDefaults);
    this.inMemoryBlockedTargets = filtered;
    this.persistLocalState();
    this.notifyListeners();

    // Direct upsert to Supabase
    await supabase.from('blocked_targets').upsert({
      id: target.id || Math.random().toString(36).substring(2, 10),
      user_id: this.currentUserId,
      platform: target.platform,
      package_or_token: target.package_or_token,
      display_name: target.display_name,
      is_surgical_feed_only: target.is_surgical_feed_only,
      daily_limit_minutes: targetWithDefaults.daily_limit_minutes,
      time_spent_today_minutes: targetWithDefaults.time_spent_today_minutes,
      category: targetWithDefaults.category,
      last_reset_date: targetWithDefaults.last_reset_date,
    });

    // Notify backend REST API for instant real-time logging
    api.addBlockedTarget({
      platform: target.platform,
      packageOrToken: target.package_or_token,
      displayName: target.display_name,
      isSurgicalFeedOnly: target.is_surgical_feed_only,
    }).catch(() => {});
  }

  /**
   * Sets app daily limit (allowance) in minutes (0 = always blocked during focus, 20 = 20m/day, etc.)
   */
  async setAppDailyLimit(packageOrToken: string, limitMinutes: number): Promise<void> {
    const todayStr = new Date().toISOString().split('T')[0];
    this.inMemoryBlockedTargets = this.inMemoryBlockedTargets.map((t) =>
      t.package_or_token === packageOrToken
        ? {
            ...t,
            daily_limit_minutes: Math.max(0, limitMinutes),
            last_reset_date: t.last_reset_date || todayStr,
          }
        : t
    );
    this.persistLocalState();
    this.notifyListeners();

    try {
      await supabase
        .from('blocked_targets')
        .update({ daily_limit_minutes: Math.max(0, limitMinutes) })
        .eq('user_id', this.currentUserId)
        .eq('package_or_token', packageOrToken);
    } catch (err) {
      console.warn('Supabase setAppDailyLimit error:', err);
    }
  }

  /**
   * Records app usage within today's 24-hour cycle (12:00 AM to 12:00 AM)
   * Automatically resets to 0 if a new midnight cycle has occurred.
   */
  async recordAppUsage(
    packageOrToken: string,
    minutes: number
  ): Promise<{ isLimitReached: boolean; newSpent: number }> {
    const todayStr = new Date().toISOString().split('T')[0];
    let isLimitReached = false;
    let newSpent = 0;

    this.inMemoryBlockedTargets = this.inMemoryBlockedTargets.map((t) => {
      if (t.package_or_token === packageOrToken) {
        const isPastDay = t.last_reset_date && t.last_reset_date < todayStr;
        newSpent = isPastDay ? minutes : (t.time_spent_today_minutes || 0) + minutes;
        const limit = t.daily_limit_minutes || 0;
        isLimitReached = limit > 0 && newSpent >= limit;
        return {
          ...t,
          time_spent_today_minutes: newSpent,
          last_reset_date: todayStr,
        };
      }
      return t;
    });
    this.notifyListeners();

    try {
      await supabase.rpc('record_app_usage', {
        p_package_or_token: packageOrToken,
        p_minutes_used: minutes,
      });
    } catch (err) {
      console.warn('Supabase record_app_usage error:', err);
    }

    return { isLimitReached, newSpent };
  }

  /**
   * Evaluates 24-hour cycle boundaries and resets allowances at 12:00 AM midnight
   */
  checkAndReset24HourCycle(): void {
    const todayStr = new Date().toISOString().split('T')[0];
    let hasChanges = false;
    this.inMemoryBlockedTargets = this.inMemoryBlockedTargets.map((t) => {
      if (t.last_reset_date && t.last_reset_date < todayStr) {
        hasChanges = true;
        return {
          ...t,
          time_spent_today_minutes: 0,
          last_reset_date: todayStr,
        };
      }
      return t;
    });
    if (hasChanges) {
      this.notifyListeners();
      Promise.resolve(supabase.rpc('reset_daily_cycle_limits')).catch(() => {});
    }
  }

  async removeBlockedTarget(packageOrToken: string): Promise<void> {
    this.inMemoryBlockedTargets = this.inMemoryBlockedTargets.filter(
      (t) => t.package_or_token !== packageOrToken
    );
    this.persistLocalState();
    this.notifyListeners();

    // Direct delete from Supabase
    await supabase
      .from('blocked_targets')
      .delete()
      .eq('user_id', this.currentUserId)
      .eq('package_or_token', packageOrToken);

    // Notify backend REST API for instant real-time logging
    api.removeBlockedTarget(packageOrToken).catch(() => {});
  }

  async createSchedule(schedule: SyncSchedule): Promise<void> {
    const existingIndex = this.inMemorySchedules.findIndex((s) => s.id === schedule.id);
    if (existingIndex >= 0) {
      this.inMemorySchedules[existingIndex] = schedule;
    } else {
      this.inMemorySchedules = [schedule, ...this.inMemorySchedules];
    }
    this.persistLocalState();
    this.notifyListeners();

    try {
      await supabase.from('schedules').upsert({
        id: schedule.id,
        user_id: this.currentUserId,
        title: schedule.title,
        trigger_type: schedule.trigger_type,
        start_time: schedule.start_time,
        end_time: schedule.end_time,
        days_of_week: schedule.days_of_week,
        is_active: schedule.is_active,
        step_goal: schedule.step_goal,
        geofence_lat: schedule.geofence_lat,
        geofence_lng: schedule.geofence_lng,
        geofence_radius_m: schedule.geofence_radius_m,
      });
      api.createSchedule(schedule).catch(() => {});
    } catch (e) {
      console.warn('createSchedule error:', e);
    }
  }

  async deleteSchedule(id: string): Promise<void> {
    this.inMemorySchedules = this.inMemorySchedules.filter((s) => s.id !== id);
    this.persistLocalState();
    this.notifyListeners();

    try {
      await supabase.from('schedules').delete().eq('id', id);
    } catch (e) {
      console.warn('deleteSchedule error:', e);
    }
  }

  async toggleSchedule(id: string, isActive: boolean): Promise<void> {
    this.inMemorySchedules = this.inMemorySchedules.map((s) =>
      s.id === id ? { ...s, is_active: isActive } : s
    );
    this.persistLocalState();
    this.notifyListeners();

    // Direct update to Supabase schedules table
    await supabase.from('schedules').update({ is_active: isActive }).eq('id', id);

    // Notify backend REST API for instant real-time logging
    api.toggleSchedule(id, isActive).catch(() => {});
  }

  async startSession(session: SyncFocusSession): Promise<void> {
    this.inMemoryActiveSession = session;
    this.notifyListeners();

    // Direct insert to Supabase focus_sessions
    await supabase.from('focus_sessions').insert({
      id: session.id,
      user_id: this.currentUserId,
      start_time: session.start_time,
      end_time: session.end_time,
      duration_minutes: session.duration_minutes,
      strictness_mode: session.strictness_mode,
      status: 'active',
      time_saved_minutes: 0,
    });

    // Notify backend REST API for instant real-time logging
    api.startFocusSession(session.duration_minutes, session.strictness_mode, session.id).catch(() => {});
  }

  /**
   * Completes session directly via Supabase SECURITY DEFINER RPC:
   * Atomically calculates Gems, upgrades tier rank, and recalculates focus score
   */
  async completeSession(sessionId: string, actualMinutes?: number): Promise<void> {
    const active = this.inMemoryActiveSession;
    const duration = actualMinutes || (active ? active.duration_minutes : 30);

    if (active && active.id === sessionId) {
      const completed: SyncFocusSession = {
        ...active,
        status: 'completed',
        time_saved_minutes: duration,
      };
      this.inMemoryActiveSession = null;
      this.inMemoryPastSessions.unshift(completed);
      this.notifyListeners();
    }

    try {
      // Call Supabase complete_focus_session RPC
      await supabase.rpc('complete_focus_session', {
        p_session_id: sessionId,
        p_actual_minutes: duration,
      });

      // Refresh live profile and metrics
      await Promise.all([
        this.fetchProfileFromSupabase(this.currentUserId),
        this.fetchMetricsFromSupabase(this.currentUserId),
      ]);
      this.notifyListeners();

      // Notify backend REST API for instant real-time logging
      api.completeFocusSession(sessionId, duration).catch(() => {});
    } catch (err) {
      console.warn('RPC complete_focus_session error:', err);
    }
  }

  async cancelSessionEarly(sessionId: string): Promise<void> {
    if (this.inMemoryActiveSession?.id === sessionId) {
      const broken: SyncFocusSession = {
        ...this.inMemoryActiveSession,
        status: 'broken',
      };
      this.inMemoryActiveSession = null;
      this.inMemoryPastSessions.unshift(broken);
      this.notifyListeners();
    }

    await supabase
      .from('focus_sessions')
      .update({ status: 'broken' })
      .eq('id', sessionId);

    // Notify backend REST API for instant real-time logging
    api.stopFocusSessionEarly(sessionId).catch(() => {});
  }

  /**
   * Records app interception directly via Supabase RPC:
   * Increments interceptions_count and awards +5 Gems atomically
   */
  async recordInterception(targetName: string): Promise<void> {
    // Optimistic in-memory update
    if (this.inMemoryDailyMetrics) {
      this.inMemoryDailyMetrics.interceptions_count += 1;
      this.inMemoryDailyMetrics.gems_earned += 5;
    }
    if (this.inMemoryProfile) {
      this.inMemoryProfile.total_gems += 5;
    }
    this.notifyListeners();

    // Notify backend REST API for instant real-time logging
    api.recordInterception(targetName).catch(() => {});

    try {
      await supabase.rpc('record_interception', {
        p_target_name: targetName,
      });
      await Promise.all([
        this.fetchProfileFromSupabase(this.currentUserId),
        this.fetchMetricsFromSupabase(this.currentUserId),
      ]);
      this.notifyListeners();
    } catch (err) {
      console.warn('RPC record_interception error:', err);
    }
  }

  /**
   * Generates Friend Lock Emergency OTP via Supabase RPC
   */
  async generateFriendUnlockOtp(sessionId: string): Promise<{ otp: string; expires_at: string } | null> {
    try {
      const { data, error } = await supabase.rpc('generate_friend_unlock_otp', {
        p_session_id: sessionId,
      });
      if (!error && data) {
        return data as { otp: string; expires_at: string };
      }
    } catch (err) {
      console.warn('RPC generate_friend_unlock_otp error:', err);
    }
    return null;
  }

  /**
   * Verifies Friend Lock Emergency OTP via Supabase RPC
   */
  async verifyFriendUnlockOtp(sessionId: string, enteredOtp: string): Promise<boolean> {
    try {
      const { data, error } = await supabase.rpc('verify_friend_unlock_otp', {
        p_session_id: sessionId,
        p_entered_otp: enteredOtp.trim(),
      });
      if (!error && data) {
        const res = data as { success: boolean };
        return Boolean(res.success);
      }
    } catch (err) {
      console.warn('RPC verify_friend_unlock_otp error:', err);
    }
    return false;
  }

  /**
   * Syncs daily screen time baseline directly via Supabase RPC
   */
  async syncDailyScreenTime(totalMinutes: number, dateStr?: string): Promise<void> {
    const targetDate = dateStr || new Date().toISOString().split('T')[0];
    try {
      await supabase.rpc('sync_daily_screen_time', {
        p_total_minutes: totalMinutes,
        p_date: targetDate,
      });
      await this.fetchMetricsFromSupabase(this.currentUserId);
      this.notifyListeners();
    } catch (err) {
      console.warn('RPC sync_daily_screen_time error:', err);
    }
  }

  async updateTodayMetrics(updates: Partial<SyncDailyMetric>): Promise<SyncDailyMetric> {
    const current = await this.getTodayMetrics();
    const updated: SyncDailyMetric = { ...current, ...updates };
    this.inMemoryDailyMetrics = updated;
    this.notifyListeners();

    const todayStr = new Date().toISOString().split('T')[0];
    supabase
      .from('daily_metrics')
      .update(updates)
      .eq('user_id', this.currentUserId)
      .eq('metric_date', todayStr)
      .then();

    return updated;
  }

  // ==========================================
  // REACTIVE SUBSCRIBERS
  // ==========================================
  subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notifyListeners() {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // ignore subscriber errors
      }
    }
  }
  async getActiveAds(placement: 'all' | 'home' | 'insights' | 'rewards' = 'all'): Promise<any[]> {
    try {
      const { data, error } = await supabase
        .from('app_ads')
        .select('*')
        .eq('is_active', true)
        .in('placement', placement === 'all' ? ['all', 'home', 'insights', 'rewards'] : ['all', placement])
        .order('priority', { ascending: false })
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data) && data.length > 0) {
        return data;
      }
    } catch {
      // fallback to REST backend
    }

    try {
      const res = await api.getActiveAds(placement);
      return Array.isArray(res?.ads) ? res.ads : [];
    } catch {
      return [];
    }
  }

  async recordAdImpression(adId: string): Promise<void> {
    try {
      await Promise.resolve(supabase.rpc('increment_ad_impression', { p_ad_id: adId })).catch(() => {});
      await api.recordAdImpression(adId).catch(() => {});
    } catch {
      // ignore analytics failure
    }
  }

  async recordAdClick(adId: string): Promise<void> {
    try {
      await Promise.resolve(supabase.rpc('increment_ad_click', { p_ad_id: adId })).catch(() => {});
      await api.recordAdClick(adId).catch(() => {});
    } catch {
      // ignore analytics failure
    }
  }
}

export const syncService = new SyncService();
export default syncService;
