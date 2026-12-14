import {
  LEGACY_GLOBAL_TRANSACTIONS_KEY,
  DEFAULT_TX_CACHE_LIMIT,
  FALLBACK_TX_CACHE_LIMIT,
  isStorageFullError,
  compactTransactionForCache,
  reclaimTransactionStorageSpace,
  reclaimTransactionStorageSpaceWithStats,
  measureTransactionCacheBytes,
  estimateUtf8ByteSize,
  formatStorageBytes,
  persistTransactionsSafely,
  readCachedTransactionsRaw,
  multiGetAsMap,
  StorageLike,
} from '../storageCache';
import { createSafeAuthStorage } from '../supabase';

declare const require: (id: string) => any;

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const storage: StorageLike & { store: Map<string, string> } = {
    store,
    getItem: jest.fn(async (key: string) => store.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      store.delete(key);
    }),
    getAllKeys: jest.fn(async () => Array.from(store.keys())),
    multiRemove: jest.fn(async (keys: string[]) => {
      for (const k of keys) store.delete(k);
    }),
  };
  return storage;
}

describe('本機快取瘦身與 SQLITE_FULL 滿載防禦 (storageCache)', () => {
  test('isStorageFullError 可精準辨識 SQLite 與瀏覽器配額滿載錯誤', () => {
    expect(isStorageFullError(new Error('database or disk is full (code 13 SQLITE_FULL)'))).toBe(true);
    expect(isStorageFullError({ message: 'QuotaExceededError: storage quota exceeded' })).toBe(true);
    expect(isStorageFullError(new Error('Network request failed'))).toBe(false);
    expect(isStorageFullError(null)).toBe(false);
  });

  test('compactTransactionForCache 剝離冗餘巢狀物件與超大 data URI，保留正常 URL 與必要欄位', () => {
    const hugeBase64 = `data:image/jpeg;base64,${'A'.repeat(3000)}`;
    const normalUrl = 'https://example.com/receipt.jpg';

    const compactedHuge = compactTransactionForCache({
      id: 'tx-1',
      amount: 100,
      note: '備註',
      image_url: hugeBase64,
      category: { id: 'c1', name: '餐飲' },
      payment_account: { id: 'a1', name: '郵局' },
      payer_profile: { id: 'u1', display_name: '智爸' },
      creator_profile: { id: 'u1', display_name: '智爸' },
    });

    expect(compactedHuge).toEqual({
      id: 'tx-1',
      amount: 100,
      note: '備註',
    });

    const compactedUrl = compactTransactionForCache({
      id: 'tx-2',
      amount: 200,
      image_url: normalUrl,
      category: { id: 'c1', name: '餐飲' },
    });

    expect(compactedUrl).toEqual({
      id: 'tx-2',
      amount: 200,
      image_url: normalUrl,
    });
  });

  test('persistTransactionsSafely 僅寫帳本專屬鍵並移除冗餘全域舊鍵，且上限裁切為 1000 筆', async () => {
    const ledgerId = '11111111-1111-4111-8111-111111111111';
    const storage = createMemoryStorage({
      [LEGACY_GLOBAL_TRANSACTIONS_KEY]: '[{"id":"legacy"}]',
    });

    const largeList = Array.from({ length: DEFAULT_TX_CACHE_LIMIT + 50 }, (_, i) => ({
      id: `tx-${i}`,
      ledger_id: ledgerId,
      amount: i + 1,
      category: { id: 'c1', name: '冗餘分類' },
    }));

    await persistTransactionsSafely(largeList, ledgerId, storage);

    const scopedRaw = storage.store.get(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${ledgerId}`);
    expect(scopedRaw).toBeTruthy();
    const parsed = JSON.parse(scopedRaw!);
    expect(parsed).toHaveLength(DEFAULT_TX_CACHE_LIMIT);
    expect(parsed[0].category).toBeUndefined();
    expect(storage.store.has(LEGACY_GLOBAL_TRANSACTIONS_KEY)).toBe(false);
  });

  test('遇 SQLITE_FULL (code 13) 時自動清除其他帳本快取與全域舊鍵，並縮減為 300 筆重試成功', async () => {
    const activeLedgerId = '11111111-1111-4111-8111-111111111111';
    const otherLedgerId = '22222222-2222-4222-8222-222222222222';
    const storage = createMemoryStorage({
      [LEGACY_GLOBAL_TRANSACTIONS_KEY]: '[{"id":"old-global"}]',
      [`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${otherLedgerId}`]: '[{"id":"other-ledger"}]',
      '@family_ledger_theme_mode': 'dark',
    });

    let failFirstWrite = true;
    const origSetItem = storage.setItem;
    storage.setItem = jest.fn(async (key: string, value: string) => {
      if (failFirstWrite) {
        failFirstWrite = false;
        throw new Error('database or disk is full (code 13 SQLITE_FULL)');
      }
      return origSetItem(key, value);
    });

    const list = Array.from({ length: 450 }, (_, i) => ({
      id: `tx-${i}`,
      ledger_id: activeLedgerId,
      amount: 100,
    }));

    await expect(persistTransactionsSafely(list, activeLedgerId, storage)).resolves.toBeUndefined();

    // 全域舊鍵與其他帳本快取應被清除，但不誤刪非交易設定鍵
    expect(storage.store.has(LEGACY_GLOBAL_TRANSACTIONS_KEY)).toBe(false);
    expect(storage.store.has(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${otherLedgerId}`)).toBe(false);
    expect(storage.store.get('@family_ledger_theme_mode')).toBe('dark');

    // 重試降級為 300 筆成功寫入
    const saved = JSON.parse(storage.store.get(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${activeLedgerId}`)!);
    expect(saved).toHaveLength(FALLBACK_TX_CACHE_LIMIT);
  });

  test('極端滿載時降級僅保留 _isPendingSync 待同步交易，若仍失敗亦不拋錯', async () => {
    const ledgerId = '11111111-1111-4111-8111-111111111111';
    const storage = createMemoryStorage();
    let attempt = 0;
    storage.setItem = jest.fn(async (key: string, value: string) => {
      attempt += 1;
      if (attempt <= 2) {
        throw new Error('SQLITE_FULL: database or disk is full');
      }
      storage.store.set(key, value);
    });

    const list = [
      { id: 'pending-1', amount: 1357, _isPendingSync: true },
      { id: 'synced-1', amount: 500 },
    ];

    await persistTransactionsSafely(list, ledgerId, storage);

    const saved = JSON.parse(storage.store.get(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${ledgerId}`)!);
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe('pending-1');

    // 若全部寫入皆滿載仍不應拋錯中斷主流程
    storage.setItem = jest.fn(async () => {
      throw new Error('database or disk is full (code 13 SQLITE_FULL)');
    });
    await expect(persistTransactionsSafely(list, ledgerId, storage)).resolves.toBeUndefined();
  });

  test('readCachedTransactionsRaw 優先讀取帳本專屬鍵並相容回退全域舊鍵', async () => {
    const ledgerId = '11111111-1111-4111-8111-111111111111';
    const storage = createMemoryStorage({
      [LEGACY_GLOBAL_TRANSACTIONS_KEY]: '[{"id":"legacy"}]',
    });

    expect(await readCachedTransactionsRaw(ledgerId, storage)).toBe('[{"id":"legacy"}]');

    await storage.setItem(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${ledgerId}`, '[{"id":"scoped"}]');
    expect(await readCachedTransactionsRaw(ledgerId, storage)).toBe('[{"id":"scoped"}]');
  });

  test('reclaimTransactionStorageSpace 回傳清除清單並保留當前帳本快取', async () => {
    const activeId = 'aaa';
    const otherId = 'bbb';
    const storage = createMemoryStorage({
      [LEGACY_GLOBAL_TRANSACTIONS_KEY]: '[]',
      [`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${activeId}`]: '[{"id":"keep"}]',
      [`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${otherId}`]: '[{"id":"drop"}]',
    });

    const removed = await reclaimTransactionStorageSpace(activeId, storage);
    expect(removed).toContain(LEGACY_GLOBAL_TRANSACTIONS_KEY);
    expect(removed).toContain(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${otherId}`);
    expect(storage.store.has(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${activeId}`)).toBe(true);
    expect(storage.store.has(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${otherId}`)).toBe(false);
  });

  test('createSafeAuthStorage 遇 SQLITE_FULL 會清理全域舊鍵並安全降級至記憶體不拋錯', async () => {
    const storage = createMemoryStorage({
      [LEGACY_GLOBAL_TRANSACTIONS_KEY]: '[{"id":"bloat"}]',
    });
    let failFirst = true;
    const origSet = storage.setItem;
    storage.setItem = jest.fn(async (k: string, v: string) => {
      if (failFirst) {
        failFirst = false;
        throw new Error('database or disk is full (code 13 SQLITE_FULL)');
      }
      return origSet(k, v);
    });

    const authStorage = createSafeAuthStorage(storage);
    await expect(authStorage.setItem('sb-auth-token', '{"access_token":"abc"}')).resolves.toBeUndefined();
    expect(storage.store.has(LEGACY_GLOBAL_TRANSACTIONS_KEY)).toBe(false);
    expect(await authStorage.getItem('sb-auth-token')).toBe('{"access_token":"abc"}');

    // 即使磁碟持續滿載，仍能寫入並從記憶體讀回，不會拋出錯誤中斷轉帳
    storage.setItem = jest.fn(async () => {
      throw new Error('database or disk is full (code 13 SQLITE_FULL)');
    });
    await expect(authStorage.setItem('sb-auth-token', '{"access_token":"mem-only"}')).resolves.toBeUndefined();
    expect(await authStorage.getItem('sb-auth-token')).toBe('{"access_token":"mem-only"}');
  });

  test('withAsyncStorageSize Config Plugin 正確注入並去重 AsyncStorage_db_size_in_MB=50', async () => {
    const withAsyncStorageSize = require('../../../plugins/withAsyncStorageSize');

    const baseConfig = {
      name: '甜心記帳本',
      slug: 'family-ledger',
      _internal: {},
      mods: {},
    };
    const configured = withAsyncStorageSize(baseConfig, { sizeInMB: 50 });
    const gradleMod = configured.mods?.android?.gradleProperties;
    expect(gradleMod).toBeDefined();

    const modRes = await gradleMod({
      ...configured,
      modRequest: {},
      modResults: [
        { type: 'property', key: 'org.gradle.jvmargs', value: '-Xmx2048m' },
        { type: 'property', key: 'AsyncStorage_db_size_in_MB', value: '6' },
      ],
    });

    const sizeProps = modRes.modResults.filter(
      (item: any) => item.type === 'property' && item.key === 'AsyncStorage_db_size_in_MB'
    );
    expect(sizeProps).toEqual([
      { type: 'property', key: 'AsyncStorage_db_size_in_MB', value: '50' },
    ]);
  });

  test('estimateUtf8ByteSize 與 formatStorageBytes 正確計算 UTF-8 位元組並格式化為 B / KB / MB', () => {
    expect(estimateUtf8ByteSize('')).toBe(0);
    expect(estimateUtf8ByteSize('abc')).toBe(3);
    expect(estimateUtf8ByteSize('手續費')).toBe(9);
    expect(formatStorageBytes(0)).toBe('0 B');
    expect(formatStorageBytes(512)).toBe('512 B');
    expect(formatStorageBytes(1536)).toBe('1.5 KB');
    expect(formatStorageBytes(2.5 * 1024 * 1024)).toBe('2.50 MB');
  });

  test('measureTransactionCacheBytes 僅統計交易快取鍵並排除其他系統設定鍵', async () => {
    const ledgerA = '11111111-1111-4111-8111-111111111111';
    const ledgerB = '22222222-2222-4222-8222-222222222222';
    const strGlobal = '[{"id":"g"}]';
    const strA = '[{"id":"a","note":"早餐"}]';
    const storage = createMemoryStorage({
      [LEGACY_GLOBAL_TRANSACTIONS_KEY]: strGlobal,
      [`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${ledgerA}`]: strA,
      [`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${ledgerB}`]: '',
      '@family_ledger_theme_mode': 'dark',
    });

    const stats = await measureTransactionCacheBytes(storage);
    expect(stats.keyCount).toBe(2);
    expect(stats.totalBytes).toBe(estimateUtf8ByteSize(strGlobal) + estimateUtf8ByteSize(strA));
  });

  test('reclaimTransactionStorageSpaceWithStats 累加釋放位元組並跳過有離線待同步紀錄的保護帳本', async () => {
    const activeId = '11111111-1111-4111-8111-111111111111';
    const cleanOtherId = '22222222-2222-4222-8222-222222222222';
    const dirtyOtherId = '33333333-3333-4333-8333-333333333333';

    const legacyVal = '[{"id":"old-global","note":"冗餘全域"}]';
    const cleanOtherVal = '[{"id":"clean","note":"可清理舊帳本"}]';
    const dirtyOtherVal = '[{"id":"dirty","note":"離線待同步保護"}]';

    const storage = createMemoryStorage({
      [LEGACY_GLOBAL_TRANSACTIONS_KEY]: legacyVal,
      [`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${activeId}`]: '[{"id":"keep-active"}]',
      [`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${cleanOtherId}`]: cleanOtherVal,
      [`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${dirtyOtherId}`]: dirtyOtherVal,
    });

    const res = await reclaimTransactionStorageSpaceWithStats(activeId, storage, [dirtyOtherId]);

    expect(res.removedKeys).toEqual([
      LEGACY_GLOBAL_TRANSACTIONS_KEY,
      `${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${cleanOtherId}`,
    ]);
    expect(res.removedBytes).toBe(
      estimateUtf8ByteSize(legacyVal) + estimateUtf8ByteSize(cleanOtherVal)
    );
    expect(res.skippedProtectedLedgerIds).toEqual([dirtyOtherId]);
    expect(storage.store.has(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${activeId}`)).toBe(true);
    expect(storage.store.has(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${dirtyOtherId}`)).toBe(true);
    expect(storage.store.has(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${cleanOtherId}`)).toBe(false);
    expect(storage.store.has(LEGACY_GLOBAL_TRANSACTIONS_KEY)).toBe(false);
  });

  test('multiGetAsMap 可透過 multiGet 批次讀取並自動去重與過濾空鍵', async () => {
    const storage = createMemoryStorage({
      k1: 'v1',
      k2: 'v2',
    });
    const multiGetMock = jest.fn(async (keys: readonly string[]) =>
      keys.map((k) => [k, storage.store.get(k) ?? null] as const)
    );
    storage.multiGet = multiGetMock;

    const map = await multiGetAsMap(['k1', '', 'k2', 'k1', 'missing'], storage);

    expect(multiGetMock).toHaveBeenCalledTimes(1);
    expect(multiGetMock).toHaveBeenCalledWith(['k1', 'k2', 'missing']);
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(map).toEqual({
      k1: 'v1',
      k2: 'v2',
      missing: null,
    });
    expect(await multiGetAsMap([''], storage)).toEqual({});
  });

  test('multiGetAsMap 在未實作 multiGet 時可降級為並行 getItem', async () => {
    const storage = createMemoryStorage({
      a: 'alpha',
      b: 'beta',
    });

    const map = await multiGetAsMap(['a', 'b', 'c'], storage);

    expect(storage.getItem).toHaveBeenCalledTimes(3);
    expect(map).toEqual({
      a: 'alpha',
      b: 'beta',
      c: null,
    });
  });

  test('multiGetAsMap 在 multiGet 拋錯與單鍵 getItem 失敗時仍可容錯回傳其餘鍵值', async () => {
    const storage = createMemoryStorage({
      ok: 'good',
      broken: 'value',
    });
    storage.multiGet = jest.fn(async () => {
      throw new Error('multiGet failed');
    });
    storage.getItem = jest.fn(async (key: string) => {
      if (key === 'broken') throw new Error('corrupted row');
      return storage.store.get(key) ?? null;
    });

    const map = await multiGetAsMap(['ok', 'broken', 'absent'], storage);

    expect(map).toEqual({
      ok: 'good',
      broken: null,
      absent: null,
    });
  });
});
