import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import {
  isStorageFullError,
  LEGACY_GLOBAL_TRANSACTIONS_KEY,
  StorageLike,
} from './storageCache';

// 支援從 .env 讀取，若環境變數缺失則使用專案雲端 Supabase 設定作為備援
export const SUPABASE_URL =
  process.env.EXPO_PUBLIC_SUPABASE_URL ||
  'https://babpppaxzszieropeouh.supabase.co';

export const SUPABASE_ANON_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
  'sb_publishable_nxHZUg651sBAJ387bZgZIQ_GuEfpAuZ';

// 判斷是否已連接至真實有效的 Supabase 雲端
export const isConfigured = Boolean(
  SUPABASE_URL &&
  !SUPABASE_URL.includes('your-project.supabase.co') &&
  SUPABASE_URL.startsWith('https://') &&
  SUPABASE_ANON_KEY &&
  SUPABASE_ANON_KEY !== 'your-anon-key' &&
  SUPABASE_ANON_KEY !== 'your-publishable-key'
);

/**
 * 具備 SQLITE_FULL 容錯與記憶體退避保護的 Supabase Auth Storage
 * 即使本機 SQLite 空間已滿，getSession / refreshToken 寫入也不會拋出例外中斷記帳或轉帳
 */
export const createSafeAuthStorage = (baseStorage: StorageLike = AsyncStorage) => {
  const memoryFallback = new Map<string, string>();

  return {
    getItem: async (key: string): Promise<string | null> => {
      if (memoryFallback.has(key)) {
        return memoryFallback.get(key) ?? null;
      }
      try {
        const val = await baseStorage.getItem(key);
        if (val !== null) {
          memoryFallback.set(key, val);
          return val;
        }
        return null;
      } catch {
        return null;
      }
    },
    setItem: async (key: string, value: string): Promise<void> => {
      memoryFallback.set(key, value);
      try {
        await baseStorage.setItem(key, value);
      } catch (err) {
        if (isStorageFullError(err)) {
          try {
            await baseStorage.removeItem(LEGACY_GLOBAL_TRANSACTIONS_KEY);
            await baseStorage.setItem(key, value);
            return;
          } catch (retryErr) {
            console.warn('Supabase Auth 工作階段本機寫入已滿，安全退回記憶體保存:', retryErr);
            return;
          }
        }
        console.warn('Supabase Auth 工作階段本機寫入異常，安全退回記憶體保存:', err);
      }
    },
    removeItem: async (key: string): Promise<void> => {
      memoryFallback.delete(key);
      try {
        await baseStorage.removeItem(key);
      } catch {}
    },
  };
};

export const safeAuthStorage = createSafeAuthStorage(AsyncStorage);

export const supabase = createClient(
  isConfigured ? SUPABASE_URL : 'https://placeholder.supabase.co',
  isConfigured ? SUPABASE_ANON_KEY : 'placeholder-anon-key',
  {
    auth: {
      storage: safeAuthStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: Platform.OS === 'web',
    },
  }
);

// 解析取得最高管理員服務權杖 (僅限後端 Node.js CLI 工具如 daily-report，嚴禁使用 EXPO_PUBLIC_ 前綴以防打包外洩)
export const getStorageServiceToken = (): string => {
  return process.env.SUPABASE_SERVICE_ROLE_KEY || '';
};

// 集中管理員客戶端（若環境有注入 service_role 則為 admin client，前端未注入時安全降級為標準 supabase 客戶端，由資料庫 SECURITY DEFINER RPC 提供權限穿透）
let _supabaseAdmin: typeof supabase | null = null;
export const getSupabaseAdmin = (): typeof supabase => {
  if (!_supabaseAdmin && isConfigured) {
    const token = getStorageServiceToken();
    if (token) {
      _supabaseAdmin = createClient(SUPABASE_URL, token, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      }) as unknown as typeof supabase;
    }
  }
  return _supabaseAdmin || supabase;
};

// 便利存取 Proxy：讓代碼可直接呼叫 supabaseAdmin.from('...')...
export const supabaseAdmin: typeof supabase = new Proxy({} as typeof supabase, {
  get(_target, prop) {
    const client = getSupabaseAdmin();
    const val = (client as any)[prop];
    return typeof val === 'function' ? val.bind(client) : val;
  },
});

