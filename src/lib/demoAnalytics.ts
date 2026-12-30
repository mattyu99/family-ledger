import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, getSupabaseUrl, getSupabaseAnonKey, isCustomSupabaseBackend, getScopedStorageKey } from './supabase';
import { getDeviceId, getDeviceName, getDevicePlatform } from './device';
import { SWEETHOME_LEDGER_ID, SWEETHOME_MEMBERS } from '../constants/sweethomeDemo';
import { APP_FULL_VERSION } from '../constants/version';
import { STORAGE_KEYS } from '../constants/ledgerDefaults';
import { sha256Hex } from './pinHash';

// 主力家庭真實帳本 ID 之 SHA-256 雜湊（去識別化保護，避免於公開程式碼明文暴露）
export const INTERNAL_EXCLUDE_LEDGER_HASHES = [
  '9fc5c6dd721d2c1ff4e919efe7cae67dde3fcb58ebc851696b51c575295c10d5',
];

// 內部成員信箱之 SHA-256 雜湊（嚴格排除打點，絕不灌水，亦不於前端明文暴露真實 Gmail）
export const INTERNAL_EXCLUDE_EMAIL_HASHES = [
  '7654e511722c40415030b7bdd3c53f55fb4d5994af87535e29225b8d75e53faa',
  '4d571decc76fa972926c59a42a8a5ae1ff5fdb28f3bb32d1aa7fe94b7fb206df',
];

// 示範體驗虛擬信箱
export const INTERNAL_DEMO_LOCAL_EMAILS = [
  '智爸@family.local',
  '瑩媽@family.local',
  '洋洋@family.local',
  '豆豆@family.local',
];

export function isExcludedInternalEmail(email?: string | null): boolean {
  const clean = (email || '').trim().toLowerCase();
  if (!clean) return false;
  if (INTERNAL_DEMO_LOCAL_EMAILS.some(ie => ie.toLowerCase() === clean)) {
    return true;
  }
  const digest = sha256Hex(clean);
  return INTERNAL_EXCLUDE_EMAIL_HASHES.includes(digest);
}

export function isExcludedInternalLedgerId(ledgerId?: string | null): boolean {
  const clean = (ledgerId || '').trim().toLowerCase();
  if (!clean) return false;
  const digest = sha256Hex(clean);
  return INTERNAL_EXCLUDE_LEDGER_HASHES.includes(digest);
}

export interface DemoTryoutsStats {
  totalVisitors: number;
  androidCount: number;
  webCount: number;
  iosCount: number;
  latestActiveAt?: string;
}

/**
 * 三層立體過濾檢查：判定當前操作者是否為「智爸、家人或開發環境」
 * 若為內部成員或開發環境，回傳 true（自動排除，不計入訪客統計）
 */
export async function shouldExcludeFromDemoAnalytics(options?: {
  userEmail?: string | null;
  authEmail?: string | null;
  currentLedgerId?: string | null;
  inAdminMode?: boolean;
}): Promise<boolean> {
  try {
    // 1. 開發測試環境過濾
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      return true;
    }
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
      const hostname = window.location.hostname;
      if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.includes('192.168.')) {
        return true;
      }
    }

    // 2. 管理員模式過濾
    if (options?.inAdminMode) {
      return true;
    }
    const getItemScopedWithFallback = async (baseKey: string): Promise<string | null> => {
      const scoped = getScopedStorageKey(baseKey);
      const val = await AsyncStorage.getItem(scoped);
      if (val !== null && val !== undefined) return val;
      if (scoped !== baseKey) {
        return AsyncStorage.getItem(baseKey);
      }
      return null;
    };

    const savedAdminMode = await getItemScopedWithFallback('@family_ledger_admin_mode');
    if (savedAdminMode === 'true') {
      return true;
    }

    // 3. 信箱雜湊白名單過濾（內部成員信箱）
    const emailToCheck = options?.authEmail || options?.userEmail;
    if (isExcludedInternalEmail(emailToCheck)) {
      return true;
    }

    // 檢查本機儲存的使用者帳號資訊
    const savedUserStr = await getItemScopedWithFallback(STORAGE_KEYS.CURRENT_USER);
    if (savedUserStr) {
      try {
        const savedUser = JSON.parse(savedUserStr);
        if (isExcludedInternalEmail(savedUser.auth_email || savedUser.email)) {
          return true;
        }
      } catch {}
    }

    // 4. 當前帳本為主力家庭帳本過濾（雜湊比對）
    if (isExcludedInternalLedgerId(options?.currentLedgerId)) {
      return true;
    }

    const savedLedgerStr = await getItemScopedWithFallback(STORAGE_KEYS.LEDGER);
    if (savedLedgerStr) {
      try {
        const savedLedger = JSON.parse(savedLedgerStr);
        if (isExcludedInternalLedgerId(savedLedger.id)) {
          return true;
        }
      } catch {}
    }

    const knownLedgersStr = await getItemScopedWithFallback('@family_ledger_known_ledgers');
    if (knownLedgersStr) {
      try {
        const knowns = JSON.parse(knownLedgersStr);
        if (Array.isArray(knowns) && knowns.some((k: any) => isExcludedInternalLedgerId(k?.id))) {
          return true;
        }
      } catch {}
    }

    return false;
  } catch (err) {
    console.warn('判定訪客過濾異常，預設不排除:', err);
    return false;
  }
}

/**
 * 靜默記錄示範帳本（SWEETHOME）訪客試玩打點
 * 1. 執行三層過濾（排除智爸與家人）
 * 2. 獲取本機匿名裝置 UUID
 * 3. 透過 member_devices (UNIQUE(ledger_id, device_id)) 進行 upsert，同裝置永不重複累加
 * 4. 100% 靜默容錯，絕不阻塞試玩操作
 */
export async function recordDemoTryoutSafely(options?: {
  userEmail?: string | null;
  authEmail?: string | null;
  currentLedgerId?: string | null;
  inAdminMode?: boolean;
}): Promise<boolean> {
  try {
    if (isCustomSupabaseBackend()) {
      return false;
    }
    const isExcluded = await shouldExcludeFromDemoAnalytics(options);
    if (isExcluded) {
      return false;
    }

    const deviceId = await getDeviceId();
    const platform = getDevicePlatform();
    const deviceName = getDeviceName();

    const payload = {
      ledger_id: SWEETHOME_LEDGER_ID,
      member_id: SWEETHOME_MEMBERS[0].id,
      device_id: deviceId,
      device_name: deviceName || '訪客試玩體驗',
      platform,
      app_version: APP_FULL_VERSION,
      last_active_at: new Date().toISOString(),
    };

    // 1. 優先嘗試 Supabase SDK upsert
    try {
      const { error } = await supabase
        .from('member_devices')
        .upsert(payload, { onConflict: 'ledger_id,device_id' });
      if (!error) {
        return true;
      }
    } catch {}

    // 2. Web 網頁版或備援：使用 REST API 直接 fetch
    try {
      const anonKey = getSupabaseAnonKey();
      const url = `${getSupabaseUrl()}/rest/v1/member_devices?on_conflict=ledger_id,device_id`;
      await fetch(url, {
        method: 'POST',
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates',
        },
        body: JSON.stringify(payload),
      });
      return true;
    } catch {}

    return true;
  } catch (err) {
    // 靜默容錯，不干擾使用者試用
    return false;
  }
}

/**
 * 讀取示範帳本（SWEETHOME）訪客試玩累計統計
 * 供「👑 雲端帳本總管」後台盤點顯示
 */
export async function fetchDemoTryoutsStats(): Promise<DemoTryoutsStats> {
  try {
    // 1. 優先嘗試 Supabase SDK 查詢
    const { data, error } = await supabase
      .from('member_devices')
      .select('device_id, platform, last_active_at, created_at')
      .eq('ledger_id', SWEETHOME_LEDGER_ID)
      .order('last_active_at', { ascending: false });

    let rawList: any[] = data || [];

    // 2. 備援 REST API fetch
    if (error || !data) {
      try {
        const anonKey = getSupabaseAnonKey();
        const url = `${getSupabaseUrl()}/rest/v1/member_devices?ledger_id=eq.${encodeURIComponent(SWEETHOME_LEDGER_ID)}&select=device_id,platform,last_active_at,created_at&order=last_active_at.desc`;
        const res = await fetch(url, {
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${anonKey}`,
          },
        });
        if (res.ok) {
          rawList = await res.json();
        }
      } catch {}
    }

    if (!Array.isArray(rawList)) {
      rawList = [];
    }

    // 依 device_id 去重（確保 UV 精準）
    const seenDevices = new Set<string>();
    const uniqueList: any[] = [];
    for (const item of rawList) {
      if (!item || !item.device_id) continue;
      if (!seenDevices.has(item.device_id)) {
        seenDevices.add(item.device_id);
        uniqueList.push(item);
      }
    }

    const androidCount = uniqueList.filter(d => d.platform === 'android').length;
    const webCount = uniqueList.filter(d => d.platform === 'web').length;
    const iosCount = uniqueList.filter(d => d.platform === 'ios').length;
    const latestActiveAt = uniqueList[0]?.last_active_at
      ? uniqueList[0].last_active_at.slice(0, 10)
      : undefined;

    return {
      totalVisitors: uniqueList.length,
      androidCount,
      webCount,
      iosCount,
      latestActiveAt,
    };
  } catch (err) {
    console.warn('讀取示範帳本試玩統計異常:', err);
    return {
      totalVisitors: 0,
      androidCount: 0,
      webCount: 0,
      iosCount: 0,
    };
  }
}
