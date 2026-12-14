import { NativeModules, Platform } from 'react-native';

const { FocusBlockerModule } = NativeModules;

export interface PersistedAppState {
  deviceGuestId?: string;
  hasCompletedOnboarding?: boolean;
  dailyBaselineMinutes?: number;
  selectedApps?: string[];
  profile?: any;
  blockedTargets?: any[];
  schedules?: any[];
  activeSession?: any;
  pastSessions?: any[];
  todayMetrics?: any;
}

class DeviceStateStore {
  private cache: PersistedAppState | null = null;
  private loadPromise: Promise<PersistedAppState> | null = null;

  async load(): Promise<PersistedAppState> {
    if (this.cache) return this.cache;
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = (async () => {
      try {
        if (Platform.OS === 'android' && FocusBlockerModule?.loadPersistedState) {
          const raw = await FocusBlockerModule.loadPersistedState();
          if (raw && typeof raw === 'string') {
            this.cache = JSON.parse(raw) as PersistedAppState;
            return this.cache;
          }
        }
      } catch (err) {
        console.warn('DeviceStateStore load warning:', err);
      }
      this.cache = {};
      return this.cache;
    })();

    return this.loadPromise;
  }

  async update(partial: Partial<PersistedAppState>): Promise<void> {
    const current = await this.load();
    this.cache = { ...current, ...partial };
    try {
      if (Platform.OS === 'android' && FocusBlockerModule?.savePersistedState) {
        await FocusBlockerModule.savePersistedState(JSON.stringify(this.cache));
      }
    } catch (err) {
      console.warn('DeviceStateStore save warning:', err);
    }
  }

  async clear(): Promise<void> {
    this.cache = {};
    try {
      if (Platform.OS === 'android' && FocusBlockerModule?.savePersistedState) {
        await FocusBlockerModule.savePersistedState('{}');
      }
    } catch (err) {
      console.warn('DeviceStateStore clear warning:', err);
    }
  }
}

export const deviceStateStore = new DeviceStateStore();
export default deviceStateStore;
