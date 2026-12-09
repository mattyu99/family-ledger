import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CUSTOM_SUPABASE_ENDPOINT_STORAGE_KEY,
  DEFAULT_SUPABASE_ANON_KEY,
  DEFAULT_SUPABASE_URL,
  applyCustomSupabaseEndpoint,
  getActiveEndpointInfo,
  getScopedStorageKey,
  getSupabaseAnonKey,
  getSupabaseUrl,
  initSupabaseEndpoint,
  isCustomSupabaseBackend,
  isForbiddenSecretKey,
  isOfficialSupabaseEndpoint,
  parseSupabaseProjectRef,
  resetToOfficialSupabaseEndpoint,
  testSupabaseConnection,
} from '../supabase';
import {
  enqueueOfflineMutation,
  getOfflineQueue,
  resetOfflineQueueMemoryCache,
} from '../offlineQueue';

const makeJwt = (payloadObj: Record<string, any>): string => {
  const NodeBuffer = (globalThis as any).Buffer;
  const header = NodeBuffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = NodeBuffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return `${header}.${payload}.signature`;
};

describe('supabase 動態端點切換與命名空間隔離測試', () => {
  let memoryStore: Map<string, string>;
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    memoryStore = new Map<string, string>();
    (AsyncStorage.getItem as jest.Mock).mockImplementation((key: string) =>
      Promise.resolve(memoryStore.has(key) ? memoryStore.get(key)! : null)
    );
    (AsyncStorage.setItem as jest.Mock).mockImplementation((key: string, value: string) => {
      memoryStore.set(key, value);
      return Promise.resolve();
    });
    (AsyncStorage.removeItem as jest.Mock).mockImplementation((key: string) => {
      memoryStore.delete(key);
      return Promise.resolve();
    });
    await resetToOfficialSupabaseEndpoint();
    await resetOfflineQueueMemoryCache();
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    await resetToOfficialSupabaseEndpoint();
    await resetOfflineQueueMemoryCache();
    jest.restoreAllMocks();
  });

  describe('1. parseSupabaseProjectRef', () => {
    it('可正確解析標準 .supabase.co 與含路徑斜線的網址', () => {
      expect(parseSupabaseProjectRef('https://abcd1234xyz.supabase.co')).toBe('abcd1234xyz');
      expect(parseSupabaseProjectRef('https://my-proj-99.supabase.co///')).toBe('my-proj-99');
      expect(parseSupabaseProjectRef('https://my-proj-99.supabase.in/rest/v1')).toBe('my-proj-99');
    });

    it('可正規化自訂代理與本地測試網域，並在無效或非 HTTPS 外部網址時回傳 null', () => {
      expect(parseSupabaseProjectRef('https://db.familyhome.example.com/')).toBe('db_familyhome_example_com');
      expect(parseSupabaseProjectRef('http://localhost:54321')).toBe('localhost');
      expect(parseSupabaseProjectRef('')).toBeNull();
      expect(parseSupabaseProjectRef('http://example.com')).toBeNull();
      expect(parseSupabaseProjectRef('https://your-project.supabase.co')).toBeNull();
      expect(parseSupabaseProjectRef('not-a-url')).toBeNull();
    });
  });

  describe('2. isForbiddenSecretKey', () => {
    it('應攔截 sb_secret_ 與 service_role JWT 私密金鑰', () => {
      expect(isForbiddenSecretKey('sb_secret_abcdef1234567890')).toBe(true);
      const serviceRoleJwt = makeJwt({ role: 'service_role', ref: 'demo' });
      expect(isForbiddenSecretKey(serviceRoleJwt)).toBe(true);
    });

    it('應允許 sb_publishable_ 與 anon 公開金鑰', () => {
      expect(isForbiddenSecretKey('sb_publishable_abcdef1234567890')).toBe(false);
      const anonJwt = makeJwt({ role: 'anon', ref: 'demo' });
      expect(isForbiddenSecretKey(anonJwt)).toBe(false);
      expect(isForbiddenSecretKey('')).toBe(false);
    });
  });

  describe('3. getScopedStorageKey 命名空間隔離', () => {
    it('官方模式應保持原樣鍵名，自建模式應加上專案前綴', async () => {
      expect(isCustomSupabaseBackend()).toBe(false);
      expect(getScopedStorageKey('@family_ledger_current_ledger')).toBe('@family_ledger_current_ledger');

      await applyCustomSupabaseEndpoint(
        'https://privateproj123.supabase.co',
        'sb_publishable_valid_custom_key_12345'
      );

      expect(isCustomSupabaseBackend()).toBe(true);
      expect(getScopedStorageKey('@family_ledger_current_ledger')).toBe(
        'custom_privateproj123_@family_ledger_current_ledger'
      );
    });
  });

  describe('4. applyCustomSupabaseEndpoint / resetToOfficialSupabaseEndpoint / initSupabaseEndpoint', () => {
    it('應拒絕儲存私密金鑰並允許正常端點持久化與切回官方', async () => {
      await expect(
        applyCustomSupabaseEndpoint('https://privateproj123.supabase.co', 'sb_secret_forbidden_12345')
      ).rejects.toThrow();
      expect(isCustomSupabaseBackend()).toBe(false);

      const saved = await applyCustomSupabaseEndpoint(
        'https://privateproj123.supabase.co/',
        'sb_publishable_valid_custom_key_12345'
      );
      expect(saved.projectRef).toBe('privateproj123');
      expect(getSupabaseUrl()).toBe('https://privateproj123.supabase.co');
      expect(getSupabaseAnonKey()).toBe('sb_publishable_valid_custom_key_12345');
      expect(memoryStore.has(CUSTOM_SUPABASE_ENDPOINT_STORAGE_KEY)).toBe(true);

      // 驗證 forceReload 從儲存重新讀取仍為自建端點
      const reloaded = await initSupabaseEndpoint(true);
      expect(reloaded?.projectRef).toBe('privateproj123');
      expect(getActiveEndpointInfo().mode).toBe('custom');

      // 切回官方預設端點
      await resetToOfficialSupabaseEndpoint();
      expect(memoryStore.has(CUSTOM_SUPABASE_ENDPOINT_STORAGE_KEY)).toBe(false);
      expect(isCustomSupabaseBackend()).toBe(false);
      expect(getActiveEndpointInfo().mode).toBe('official');
    });
  });

  describe('5. testSupabaseConnection 連線與結構健檢', () => {
    it('當資料表與核心 RPC 皆存在時應回傳 schemaReady: true', async () => {
      globalThis.fetch = jest.fn(async (input: any) => {
        const url = String(input);
        if (url.includes('/rest/v1/ledgers')) {
          return { ok: true, status: 200, text: async () => '[]' } as any;
        }
        if (url.includes('/rest/v1/rpc/get_ledger_pin_status')) {
          return { ok: true, status: 200, text: async () => '{"has_pin":false}' } as any;
        }
        return { ok: false, status: 500, text: async () => '' } as any;
      }) as any;

      const res = await testSupabaseConnection(
        'https://mycustomdb.supabase.co',
        'sb_publishable_test_key_99999999'
      );
      expect(res.ok).toBe(true);
      expect(res.schemaReady).toBe(true);
      expect(res.projectRef).toBe('mycustomdb');
    });

    it('當 ledgers 資料表回傳 404 時應回報尚未建表 (schemaReady: false)', async () => {
      globalThis.fetch = jest.fn(async () => ({
        ok: false,
        status: 404,
        text: async () => 'Not found',
      })) as any;

      const res = await testSupabaseConnection(
        'https://mycustomdb.supabase.co',
        'sb_publishable_test_key_99999999'
      );
      expect(res.ok).toBe(true);
      expect(res.schemaReady).toBe(false);
      expect(res.message).toContain('supabase_schema.sql');
    });

    it('當 ledgers 正常但缺少核心 RPC 回傳 404 時應回報缺少預存程序', async () => {
      globalThis.fetch = jest.fn(async (input: any) => {
        const url = String(input);
        if (url.includes('/rest/v1/ledgers')) {
          return { ok: true, status: 200, text: async () => '[]' } as any;
        }
        return { ok: false, status: 404, text: async () => 'Could not find the function' } as any;
      }) as any;

      const res = await testSupabaseConnection(
        'https://mycustomdb.supabase.co',
        'sb_publishable_test_key_99999999'
      );
      expect(res.ok).toBe(true);
      expect(res.schemaReady).toBe(false);
      expect(res.message).toContain('supabase_schema.sql');
    });

    it('當回傳 401 Invalid API key 時應回報驗證未通過 (ok: false)', async () => {
      globalThis.fetch = jest.fn(async () => ({
        ok: false,
        status: 401,
        text: async () => '{"message":"Invalid API key"}',
      })) as any;

      const res = await testSupabaseConnection(
        'https://mycustomdb.supabase.co',
        'sb_publishable_wrong_key_12345'
      );
      expect(res.ok).toBe(false);
      expect(res.message).toContain('ANON Key');
    });
  });

  describe('6. offlineQueue 跨後端命名空間隔離', () => {
    it('官方與自建端點應維持各自獨立的離線待補傳佇列', async () => {
      await enqueueOfflineMutation({
        id: 'official-mut-1',
        type: 'insert_transaction',
        ledgerId: 'ledger-official-1',
        payload: { tx: { id: 'tx-official-1', amount: 100 } },
      });
      const officialQueueBeforeSwitch = await getOfflineQueue();
      expect(officialQueueBeforeSwitch.map((m) => m.id)).toEqual(['official-mut-1']);

      // 切換至自建雲端並重置記憶體佇列
      await applyCustomSupabaseEndpoint(
        'https://customqueue.supabase.co',
        'sb_publishable_custom_queue_key_1234'
      );
      const customQueueInitial = await resetOfflineQueueMemoryCache();
      expect(customQueueInitial).toEqual([]);

      await enqueueOfflineMutation({
        id: 'custom-mut-1',
        type: 'insert_transaction',
        ledgerId: 'ledger-custom-1',
        payload: { tx: { id: 'tx-custom-1', amount: 250 } },
      });
      expect((await getOfflineQueue()).map((m) => m.id)).toEqual(['custom-mut-1']);

      // 切回官方雲端後應完整保留原本的官方待補傳佇列
      await resetToOfficialSupabaseEndpoint();
      const restoredOfficialQueue = await resetOfflineQueueMemoryCache();
      expect(restoredOfficialQueue.map((m) => m.id)).toEqual(['official-mut-1']);
    });
  });

  describe('7. isOfficialSupabaseEndpoint 排除官方預設雲端誤輸入', () => {
    it('應辨識官方預設網址（含大小寫或帶路徑斜線）及官方預設公開金鑰', () => {
      const upperOfficialUrl = DEFAULT_SUPABASE_URL.toUpperCase();
      const urlWithPath = `${DEFAULT_SUPABASE_URL}/rest/v1/`;

      expect(isOfficialSupabaseEndpoint(DEFAULT_SUPABASE_URL, '')).toBe(true);
      expect(isOfficialSupabaseEndpoint(upperOfficialUrl, 'sb_publishable_custom_other_12345')).toBe(true);
      expect(isOfficialSupabaseEndpoint(urlWithPath, '')).toBe(true);
      expect(isOfficialSupabaseEndpoint('https://other-private-proj.supabase.co', DEFAULT_SUPABASE_ANON_KEY)).toBe(true);

      expect(
        isOfficialSupabaseEndpoint('https://other-private-proj.supabase.co', 'sb_publishable_custom_other_12345')
      ).toBe(false);
    });

    it('testSupabaseConnection 傳入官方端點或官方金鑰時應直接攔截且不呼叫 fetch', async () => {
      const fetchSpy = jest.fn();
      globalThis.fetch = fetchSpy as any;

      const byUrlRes = await testSupabaseConnection(
        `${DEFAULT_SUPABASE_URL.toUpperCase()}/rest/v1`,
        'sb_publishable_custom_other_12345'
      );
      expect(byUrlRes.ok).toBe(false);
      expect(byUrlRes.message).toContain('官方預設雲端');

      const byKeyRes = await testSupabaseConnection(
        'https://other-private-proj.supabase.co',
        DEFAULT_SUPABASE_ANON_KEY
      );
      expect(byKeyRes.ok).toBe(false);
      expect(byKeyRes.message).toContain('官方預設雲端');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('applyCustomSupabaseEndpoint 傳入官方端點變體或官方金鑰時應拋出錯誤並維持既有端點狀態', async () => {
      await applyCustomSupabaseEndpoint(
        'https://privateproj123.supabase.co',
        'sb_publishable_valid_custom_key_12345'
      );

      await expect(
        applyCustomSupabaseEndpoint(
          `${DEFAULT_SUPABASE_URL.toUpperCase()}/`,
          'sb_publishable_custom_other_12345'
        )
      ).rejects.toThrow('官方預設雲端');

      await expect(
        applyCustomSupabaseEndpoint('https://other-private-proj.supabase.co', DEFAULT_SUPABASE_ANON_KEY)
      ).rejects.toThrow('官方預設雲端');

      expect(getActiveEndpointInfo().projectRef).toBe('privateproj123');
      expect(isCustomSupabaseBackend()).toBe(true);
    });
  });
});
