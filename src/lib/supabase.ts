import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import {
  isStorageFullError,
  LEGACY_GLOBAL_TRANSACTIONS_KEY,
  StorageLike,
} from './storageCache';

// 官方預設 Supabase 連線設定（支援從 .env 讀取）
export const DEFAULT_SUPABASE_URL =
  process.env.EXPO_PUBLIC_SUPABASE_URL ||
  'https://babpppaxzszieropeouh.supabase.co';

export const DEFAULT_SUPABASE_ANON_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
  'sb_publishable_nxHZUg651sBAJ387bZgZIQ_GuEfpAuZ';

export const CUSTOM_SUPABASE_ENDPOINT_STORAGE_KEY =
  '@family_ledger_custom_supabase_endpoint_v1';

// 相容既有靜態匯出（執行期請優先呼叫 getSupabaseUrl / getSupabaseAnonKey / isSupabaseConfigured）
export const SUPABASE_URL = DEFAULT_SUPABASE_URL;
export const SUPABASE_ANON_KEY = DEFAULT_SUPABASE_ANON_KEY;

const isValidSupabaseUrlValue = (url: string): boolean => {
  const trimmed = (url || '').trim();
  if (!trimmed || trimmed.includes('your-project.supabase.co')) return false;
  if (trimmed.startsWith('https://')) return true;
  if (
    trimmed.startsWith('http://localhost') ||
    trimmed.startsWith('http://127.0.0.1')
  ) {
    return true;
  }
  return false;
};

const isValidAnonKeyValue = (key: string): boolean => {
  const trimmed = (key || '').trim();
  return Boolean(
    trimmed &&
      trimmed !== 'your-anon-key' &&
      trimmed !== 'your-publishable-key' &&
      trimmed !== 'placeholder-anon-key'
  );
};

export const DEFAULT_IS_CONFIGURED = Boolean(
  isValidSupabaseUrlValue(DEFAULT_SUPABASE_URL) &&
    isValidAnonKeyValue(DEFAULT_SUPABASE_ANON_KEY)
);

// 相容舊匯出
export const isConfigured = DEFAULT_IS_CONFIGURED;

export interface CustomSupabaseEndpoint {
  url: string;
  anonKey: string;
  projectRef: string;
  updatedAt: string;
}

export interface ActiveEndpointInfo {
  mode: 'official' | 'custom';
  url: string;
  projectRef: string;
  anonKeyPreview: string;
}

export interface SupabaseConnectionTestResult {
  ok: boolean;
  message: string;
  schemaReady?: boolean;
  projectRef?: string;
}

/**
 * 檢查金鑰是否誤填入高權限 service_role / sb_secret_ 私鑰，嚴格攔截以保護使用者安全
 */
export const isForbiddenSecretKey = (key: string): boolean => {
  const trimmed = (key || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('sb_secret_')) return true;

  const parts = trimmed.split('.');
  if (parts.length === 3 && parts[1]) {
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
      const NodeBuffer = (globalThis as any).Buffer;
      const decoded =
        typeof atob === 'function'
          ? atob(b64 + pad)
          : typeof NodeBuffer !== 'undefined'
          ? NodeBuffer.from(b64 + pad, 'base64').toString('utf8')
          : '';
      if (decoded) {
        const payload = JSON.parse(decoded);
        if (payload?.role === 'service_role') {
          return true;
        }
      }
    } catch {
      // 非標準 JWT 或無法解析時略過 JWT 檢查
    }
  }
  return false;
};

/**
 * 正規化 Supabase URL（去除結尾斜線）
 */
export const normalizeSupabaseUrl = (rawUrl: string): string => {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
    }
  } catch {
    // 非標準 URL 格式維持原樣去除結尾斜線
  }
  return trimmed;
};

/**
 * 從 Supabase URL 解析穩定的安全專案代號（用於命名空間與快取隔離）
 */
export const parseSupabaseProjectRef = (rawUrl: string): string | null => {
  const normalized = normalizeSupabaseUrl(rawUrl);
  if (!isValidSupabaseUrlValue(normalized)) return null;
  try {
    const parsed = new URL(normalized);
    const host = (parsed.hostname || '').toLowerCase();
    if (!host) return null;
    const supabaseMatch = host.match(/^([a-z0-9-]+)\.supabase\.(co|in|net)$/i);
    if (supabaseMatch?.[1]) {
      return supabaseMatch[1].replace(/[^a-z0-9_-]/gi, '_');
    }
    const sanitizedHost = host.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '');
    return sanitizedHost ? sanitizedHost.slice(0, 40) : null;
  } catch {
    return null;
  }
};

/**
 * 檢查輸入的 URL 或 ANON Key 是否屬於官方預設雲端專案（忽略大小寫與尾端路徑/斜線差異）
 */
export const isOfficialSupabaseEndpoint = (
  rawUrl?: string,
  rawAnonKey?: string
): boolean => {
  const defaultUrl = normalizeSupabaseUrl(DEFAULT_SUPABASE_URL);
  const defaultKey = (DEFAULT_SUPABASE_ANON_KEY || '').trim();

  const candidateUrl = normalizeSupabaseUrl(rawUrl || '');
  if (candidateUrl && defaultUrl) {
    try {
      const candidateHost = new URL(candidateUrl).hostname.toLowerCase();
      const officialHost = new URL(defaultUrl).hostname.toLowerCase();
      if (candidateHost && officialHost && candidateHost === officialHost) {
        return true;
      }
    } catch {
      if (candidateUrl.toLowerCase() === defaultUrl.toLowerCase()) {
        return true;
      }
    }
  }

  const candidateKey = (rawAnonKey || '').trim();
  if (candidateKey && defaultKey && candidateKey === defaultKey) {
    return true;
  }

  return false;
};

const maskAnonKey = (key: string): string => {
  const trimmed = (key || '').trim();
  if (trimmed.length <= 12) return '***';
  return `${trimmed.slice(0, 8)}...${trimmed.slice(-4)}`;
};

/**
 * 具備 SQLITE_FULL 容錯與記憶體退避保護的 Supabase Auth Storage
 * 即使本機 SQLite 空間已滿，getSession / refreshToken 寫入也不會拋出例外中斷記帳或轉帳
 */
export const createSafeAuthStorage = (
  baseStorage: StorageLike = AsyncStorage,
  keyPrefix = ''
) => {
  const memoryFallback = new Map<string, string>();
  const resolveKey = (key: string) => (keyPrefix ? `${keyPrefix}${key}` : key);

  return {
    getItem: async (key: string): Promise<string | null> => {
      const scopedKey = resolveKey(key);
      if (memoryFallback.has(scopedKey)) {
        return memoryFallback.get(scopedKey) ?? null;
      }
      try {
        const val = await baseStorage.getItem(scopedKey);
        if (val !== null) {
          memoryFallback.set(scopedKey, val);
          return val;
        }
        return null;
      } catch {
        return null;
      }
    },
    setItem: async (key: string, value: string): Promise<void> => {
      const scopedKey = resolveKey(key);
      memoryFallback.set(scopedKey, value);
      try {
        await baseStorage.setItem(scopedKey, value);
      } catch (err) {
        if (isStorageFullError(err)) {
          try {
            await baseStorage.removeItem(LEGACY_GLOBAL_TRANSACTIONS_KEY);
            await baseStorage.setItem(scopedKey, value);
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
      const scopedKey = resolveKey(key);
      memoryFallback.delete(scopedKey);
      try {
        await baseStorage.removeItem(scopedKey);
      } catch {}
    },
  };
};

export const safeAuthStorage = createSafeAuthStorage(AsyncStorage);

const buildClientForEndpoint = (
  url: string,
  anonKey: string,
  storageKeyPrefix: string
): SupabaseClient => {
  const configured =
    isValidSupabaseUrlValue(url) && isValidAnonKeyValue(anonKey);
  const storage = storageKeyPrefix
    ? createSafeAuthStorage(AsyncStorage, storageKeyPrefix)
    : safeAuthStorage;

  return createClient(
    configured ? url : 'https://placeholder.supabase.co',
    configured ? anonKey : 'placeholder-anon-key',
    {
      auth: {
        storage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: Platform.OS === 'web',
      },
    }
  );
};

// 官方預設無狀態客戶端：專供自建庫模式下沿用官方 gemini-ocr Edge Function
export const officialSupabase: SupabaseClient = createClient(
  DEFAULT_IS_CONFIGURED ? DEFAULT_SUPABASE_URL : 'https://placeholder.supabase.co',
  DEFAULT_IS_CONFIGURED ? DEFAULT_SUPABASE_ANON_KEY : 'placeholder-anon-key',
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  }
);

const officialProjectRef =
  parseSupabaseProjectRef(DEFAULT_SUPABASE_URL) || 'official';

let activeMode: 'official' | 'custom' = 'official';
let activeUrl = DEFAULT_SUPABASE_URL;
let activeAnonKey = DEFAULT_SUPABASE_ANON_KEY;
let activeProjectRef = officialProjectRef;

const clientCache = new Map<string, SupabaseClient>();
const getOrCreateClient = (
  mode: 'official' | 'custom',
  url: string,
  anonKey: string,
  projectRef: string
): SupabaseClient => {
  const cacheKey = `${mode}::${url}::${anonKey}`;
  const cached = clientCache.get(cacheKey);
  if (cached) return cached;
  const prefix = mode === 'custom' ? `custom_${projectRef}::` : '';
  const client = buildClientForEndpoint(url, anonKey, prefix);
  clientCache.set(cacheKey, client);
  return client;
};

let activeClient: SupabaseClient = getOrCreateClient(
  'official',
  DEFAULT_SUPABASE_URL,
  DEFAULT_SUPABASE_ANON_KEY,
  officialProjectRef
);

type EndpointListener = (info: ActiveEndpointInfo) => void;
const endpointListeners = new Set<EndpointListener>();

const notifyEndpointListeners = () => {
  const info = getActiveEndpointInfo();
  endpointListeners.forEach((listener) => {
    try {
      listener(info);
    } catch (err) {
      console.warn('Supabase endpoint listener error:', err);
    }
  });
};

export const subscribeSupabaseEndpointChange = (
  listener: EndpointListener
): (() => void) => {
  endpointListeners.add(listener);
  return () => {
    endpointListeners.delete(listener);
  };
};

// 動態 Proxy：所有對 supabase.from / .rpc / .auth / .storage / .channel 的存取皆即時轉發至當前 activeClient
export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const val = (activeClient as any)[prop];
    return typeof val === 'function' ? val.bind(activeClient) : val;
  },
});

export const getSupabaseUrl = (): string => activeUrl;
export const getSupabaseAnonKey = (): string => activeAnonKey;
export const isSupabaseConfigured = (): boolean =>
  Boolean(isValidSupabaseUrlValue(activeUrl) && isValidAnonKeyValue(activeAnonKey));
export const isCustomSupabaseBackend = (): boolean => activeMode === 'custom';

export const getActiveEndpointInfo = (): ActiveEndpointInfo => ({
  mode: activeMode,
  url: activeUrl,
  projectRef: activeProjectRef,
  anonKeyPreview: maskAnonKey(activeAnonKey),
});

export const getEndpointStorageNamespace = (): string => {
  return activeMode === 'custom' ? `custom_${activeProjectRef}_` : '';
};

export const getScopedStorageKey = (baseKey: string): string => {
  const ns = getEndpointStorageNamespace();
  return ns ? `${ns}${baseKey}` : baseKey;
};

const activateOfficialEndpointInternal = () => {
  activeMode = 'official';
  activeUrl = DEFAULT_SUPABASE_URL;
  activeAnonKey = DEFAULT_SUPABASE_ANON_KEY;
  activeProjectRef = officialProjectRef;
  activeClient = getOrCreateClient(
    'official',
    DEFAULT_SUPABASE_URL,
    DEFAULT_SUPABASE_ANON_KEY,
    officialProjectRef
  );
};

const activateCustomEndpointInternal = (endpoint: CustomSupabaseEndpoint) => {
  activeMode = 'custom';
  activeUrl = endpoint.url;
  activeAnonKey = endpoint.anonKey;
  activeProjectRef = endpoint.projectRef;
  activeClient = getOrCreateClient(
    'custom',
    endpoint.url,
    endpoint.anonKey,
    endpoint.projectRef
  );
};

let hasInitializedEndpoint = false;
let cachedEndpoint: CustomSupabaseEndpoint | null = null;
let initPromise: Promise<CustomSupabaseEndpoint | null> | null = null;

/**
 * 啟動時讀取已儲存的自訂雲端端點（具冪等保護，並行呼叫僅讀取 AsyncStorage 一次且不覆蓋手動切換）
 */
export const initSupabaseEndpoint = async (
  forceReload = false
): Promise<CustomSupabaseEndpoint | null> => {
  if (hasInitializedEndpoint && !forceReload) {
    return cachedEndpoint;
  }
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(CUSTOM_SUPABASE_ENDPOINT_STORAGE_KEY);
      if (!raw) {
        activateOfficialEndpointInternal();
        cachedEndpoint = null;
        hasInitializedEndpoint = true;
        return null;
      }
      const parsed = JSON.parse(raw) as Partial<CustomSupabaseEndpoint>;
      const url = normalizeSupabaseUrl(parsed.url || '');
      const anonKey = (parsed.anonKey || '').trim();
      const projectRef = parseSupabaseProjectRef(url);

      if (
        projectRef &&
        isValidSupabaseUrlValue(url) &&
        isValidAnonKeyValue(anonKey) &&
        !isForbiddenSecretKey(anonKey)
      ) {
        const resolved: CustomSupabaseEndpoint = {
          url,
          anonKey,
          projectRef: parsed.projectRef || projectRef,
          updatedAt: parsed.updatedAt || new Date().toISOString(),
        };
        if (url === normalizeSupabaseUrl(DEFAULT_SUPABASE_URL)) {
          activateOfficialEndpointInternal();
          cachedEndpoint = null;
          hasInitializedEndpoint = true;
          return null;
        }
        activateCustomEndpointInternal(resolved);
        cachedEndpoint = resolved;
        hasInitializedEndpoint = true;
        return resolved;
      }
    } catch (err) {
      console.warn('讀取自訂雲端端點設定失敗，退回官方預設:', err);
    }
    activateOfficialEndpointInternal();
    cachedEndpoint = null;
    hasInitializedEndpoint = true;
    return null;
  })();

  try {
    return await initPromise;
  } finally {
    initPromise = null;
  }
};

/**
 * 測試目標 Supabase URL 與 ANON Key 是否有效，並健檢資料表與核心預存程序是否已部署
 */
export const testSupabaseConnection = async (
  rawUrl: string,
  rawAnonKey: string
): Promise<SupabaseConnectionTestResult> => {
  const url = normalizeSupabaseUrl(rawUrl);
  const anonKey = (rawAnonKey || '').trim();

  const projectRef = parseSupabaseProjectRef(url);
  if (!projectRef) {
    return {
      ok: false,
      message: '請輸入正確的 Supabase Project URL（需以 https:// 開頭，例如 https://xxxx.supabase.co）',
    };
  }

  if (!isValidAnonKeyValue(anonKey)) {
    return {
      ok: false,
      message: '請輸入有效的 ANON Key（Publishable Key）',
    };
  }

  if (isForbiddenSecretKey(anonKey)) {
    return {
      ok: false,
      message: '⚠️ 偵測到高權限私密金鑰（service_role / sb_secret_）！基於安全防護，App 端禁止填入私鑰，請改貼 anon public / publishable key。',
    };
  }

  if (isOfficialSupabaseEndpoint(url, anonKey)) {
    return {
      ok: false,
      message:
        '偵測到這是官方預設雲端連線資訊，無需設為自建雲端。若要使用官方雲端，維持預設或點選「切回官方預設雲端」即可。',
    };
  }

  try {
    const tableRes = await fetch(`${url}/rest/v1/ledgers?select=id&limit=1`, {
      method: 'GET',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
      },
    });

    if (tableRes.status === 401 || tableRes.status === 403) {
      const errText = await tableRes.text().catch(() => '');
      if (errText.toLowerCase().includes('invalid api key') || errText.toLowerCase().includes('jwt')) {
        return {
          ok: false,
          message: 'ANON Key 驗證未通過，請確認金鑰是否對應此 Supabase 專案。',
        };
      }
    }

    if (tableRes.status === 404) {
      return {
        ok: true,
        schemaReady: false,
        projectRef,
        message: '已成功連上 Supabase，但尚未偵測到 ledgers 資料表，請先至 Supabase SQL Editor 執行專案的 supabase_schema.sql。',
      };
    }

    if (!tableRes.ok) {
      const bodyText = await tableRes.text().catch(() => '');
      if (bodyText.includes('42P01') || bodyText.includes('PGRST205') || bodyText.includes('Could not find the table')) {
        return {
          ok: true,
          schemaReady: false,
          projectRef,
          message: '已成功連上 Supabase，但資料庫尚未建表，請先執行專案的 supabase_schema.sql。',
        };
      }
      return {
        ok: false,
        message: `連線檢查未通過 (HTTP ${tableRes.status})：${bodyText.slice(0, 120) || '請確認網址與金鑰是否正確'}`,
      };
    }

    // 檢查核心 RPC 是否已部署（get_ledger_pin_status：即使未登入也會存在該函式，若缺少則回 404 / PGRST202）
    const rpcRes = await fetch(`${url}/rest/v1/rpc/get_ledger_pin_status`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_ledger_id: '00000000-0000-0000-0000-000000000000' }),
    });

    if (rpcRes.status === 404) {
      return {
        ok: true,
        schemaReady: false,
        projectRef,
        message: '資料表已存在，但尚未偵測到新版安全預存程序，請確認已完整執行最新版 supabase_schema.sql。',
      };
    }
    const rpcText = await rpcRes.text().catch(() => '');
    if (rpcText.includes('PGRST202') || rpcText.includes('Could not find the function')) {
      return {
        ok: true,
        schemaReady: false,
        projectRef,
        message: '資料表已存在，但缺少核心 RPC 函式，請確認已完整執行最新版 supabase_schema.sql。',
      };
    }

    return {
      ok: true,
      schemaReady: true,
      projectRef,
      message: `連線成功！已確認資料庫與安全架構就緒（專案代號：${projectRef}）。`,
    };
  } catch (err: any) {
    return {
      ok: false,
      message: `無法連線至目標伺服器：${err?.message || '請檢查網路狀態與 Project URL'}`,
    };
  }
};

/**
 * 儲存並立即切換至自建 Supabase 端點
 */
export const applyCustomSupabaseEndpoint = async (
  rawUrl: string,
  rawAnonKey: string
): Promise<CustomSupabaseEndpoint> => {
  const url = normalizeSupabaseUrl(rawUrl);
  const anonKey = (rawAnonKey || '').trim();
  const projectRef = parseSupabaseProjectRef(url);

  if (!projectRef) {
    throw new Error('請輸入有效的 Supabase Project URL');
  }
  if (!isValidAnonKeyValue(anonKey)) {
    throw new Error('請輸入有效的 ANON Key');
  }
  if (isForbiddenSecretKey(anonKey)) {
    throw new Error('安全防護攔截：禁止填入 service_role 或 sb_secret_ 私鑰');
  }

  if (isOfficialSupabaseEndpoint(url, anonKey)) {
    throw new Error(
      '偵測到官方預設雲端連線，無法設為自建私有雲端；如需使用官方雲端，請點選「切回官方預設雲端」。'
    );
  }

  const endpoint: CustomSupabaseEndpoint = {
    url,
    anonKey,
    projectRef,
    updatedAt: new Date().toISOString(),
  };

  await AsyncStorage.setItem(
    CUSTOM_SUPABASE_ENDPOINT_STORAGE_KEY,
    JSON.stringify(endpoint)
  );
  activateCustomEndpointInternal(endpoint);
  cachedEndpoint = endpoint;
  hasInitializedEndpoint = true;
  notifyEndpointListeners();
  return endpoint;
};

/**
 * 清除自訂端點設定，切回官方預設雲端
 */
export const resetToOfficialSupabaseEndpoint = async (): Promise<void> => {
  try {
    await AsyncStorage.removeItem(CUSTOM_SUPABASE_ENDPOINT_STORAGE_KEY);
  } catch {}
  activateOfficialEndpointInternal();
  cachedEndpoint = null;
  hasInitializedEndpoint = true;
  notifyEndpointListeners();
};

// 解析取得最高管理員服務權杖 (僅限後端 Node.js CLI 工具如 daily-report，嚴禁使用 EXPO_PUBLIC_ 前綴以防打包外洩)
export const getStorageServiceToken = (): string => {
  return process.env.SUPABASE_SERVICE_ROLE_KEY || '';
};

let _supabaseAdmin: SupabaseClient | null = null;
export const getSupabaseAdmin = (): SupabaseClient => {
  if (!_supabaseAdmin && isSupabaseConfigured()) {
    const token = getStorageServiceToken();
    if (token) {
      _supabaseAdmin = createClient(activeUrl, token, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      });
    }
  }
  return _supabaseAdmin || activeClient;
};

export const supabaseAdmin: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const client = getSupabaseAdmin();
    const val = (client as any)[prop];
    return typeof val === 'function' ? val.bind(client) : val;
  },
});
