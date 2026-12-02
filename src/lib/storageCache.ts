import AsyncStorage from '@react-native-async-storage/async-storage';

export const LEGACY_GLOBAL_TRANSACTIONS_KEY = '@family_ledger_transactions';
export const DEFAULT_TX_CACHE_LIMIT = 1000;
export const FALLBACK_TX_CACHE_LIMIT = 300;
export const PENDING_ONLY_TX_CACHE_LIMIT = 100;
export const MAX_CACHED_DATA_URI_LENGTH = 2048;

export interface StorageLike {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
  getAllKeys?: () => Promise<readonly string[]>;
  multiRemove?: (keys: string[]) => Promise<void>;
}

/**
 * 判斷錯誤是否屬於 SQLite / Web Storage 容量已滿或配額超限
 */
export const isStorageFullError = (err: unknown): boolean => {
  if (!err) return false;
  const msg = String((err as any)?.message || err).toLowerCase();
  return (
    msg.includes('sqlite_full') ||
    msg.includes('code 13') ||
    msg.includes('database or disk is full') ||
    msg.includes('quotaexceedederror') ||
    msg.includes('quota') ||
    msg.includes('out of space')
  );
};

/**
 * 將交易物件瘦身後再寫入本機快取：
 * - 剝離可由 categories / paymentAccounts / members 即時還原的冗餘巢狀物件
 * - 攔截超過 2KB 的 base64 data URI，避免單筆收據圖撐爆 6MB Android SQLite 空間
 */
export const compactTransactionForCache = <T extends Record<string, any>>(tx: T): T => {
  if (!tx || typeof tx !== 'object') return tx;
  const {
    category: _cat,
    payment_account: _acc,
    payer_profile: _payer,
    creator_profile: _creator,
    ...rest
  } = tx;

  if (
    typeof rest.image_url === 'string' &&
    rest.image_url.startsWith('data:') &&
    rest.image_url.length > MAX_CACHED_DATA_URI_LENGTH
  ) {
    delete rest.image_url;
  }

  return rest as T;
};

/**
 * 釋放舊版與非當前帳本的冗餘交易快取，保留當前使用中帳本與成員／設定等關鍵資料
 */
export const reclaimTransactionStorageSpace = async (
  activeLedgerId: string | null,
  storage: StorageLike = AsyncStorage
): Promise<string[]> => {
  const removedKeys: string[] = [];

  try {
    await storage.removeItem(LEGACY_GLOBAL_TRANSACTIONS_KEY);
    removedKeys.push(LEGACY_GLOBAL_TRANSACTIONS_KEY);
  } catch {}

  try {
    if (typeof storage.getAllKeys === 'function') {
      const allKeys = await storage.getAllKeys();
      const activeScopedKey = activeLedgerId
        ? `${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${activeLedgerId}`
        : null;
      const otherTxKeys = allKeys.filter(
        (key) =>
          key.startsWith(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_`) &&
          key !== activeScopedKey
      );

      if (otherTxKeys.length > 0) {
        if (typeof storage.multiRemove === 'function') {
          await storage.multiRemove(otherTxKeys);
        } else {
          for (const key of otherTxKeys) {
            await storage.removeItem(key).catch(() => {});
          }
        }
        removedKeys.push(...otherTxKeys);
      }
    }
  } catch (err) {
    console.warn('清理其他帳本交易快取時發生異常:', err);
  }

  return removedKeys;
};

/**
 * 安全將交易明細寫入當前帳本專屬本機快取（不再重複寫入全域舊鍵，遇 SQLITE_FULL 自動清空間並降級重試）
 */
export const persistTransactionsSafely = async <T extends Record<string, any>>(
  txList: T[],
  ledgerId: string,
  storage: StorageLike = AsyncStorage
): Promise<void> => {
  if (!ledgerId) return;
  const scopedKey = `${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${ledgerId}`;
  const compactedFull = (txList.length > DEFAULT_TX_CACHE_LIMIT
    ? txList.slice(0, DEFAULT_TX_CACHE_LIMIT)
    : txList
  ).map(compactTransactionForCache);

  try {
    await storage.setItem(scopedKey, JSON.stringify(compactedFull));
    // 移除舊版重複的全域交易快取，立刻釋放雙倍重複空間
    storage.removeItem(LEGACY_GLOBAL_TRANSACTIONS_KEY).catch(() => {});
  } catch (err) {
    if (!isStorageFullError(err)) {
      console.warn('本機交易快取寫入保護:', err);
      return;
    }

    console.warn('偵測到本機儲存空間已滿 (SQLITE_FULL)，自動執行瘦身與回收重試...');
    await reclaimTransactionStorageSpace(ledgerId, storage);

    try {
      const reduced = compactedFull.slice(0, FALLBACK_TX_CACHE_LIMIT);
      await storage.setItem(scopedKey, JSON.stringify(reduced));
      return;
    } catch (retryErr) {
      if (!isStorageFullError(retryErr)) {
        console.warn('降級寫入交易快取失敗:', retryErr);
        return;
      }
    }

    try {
      const pendingOnly = compactedFull
        .filter((tx) => Boolean(tx._isPendingSync))
        .slice(0, PENDING_ONLY_TX_CACHE_LIMIT);
      await storage.setItem(scopedKey, JSON.stringify(pendingOnly));
    } catch (finalErr) {
      console.warn('僅保存待同步交易快取仍失敗 (已安全略過，雲端與記憶體狀態不受影響):', finalErr);
    }
  }
};

/**
 * 讀取交易快取：優先讀取當前帳本專屬鍵，若無再相容回退讀取舊版全域鍵
 */
export const readCachedTransactionsRaw = async (
  ledgerId: string | null,
  storage: StorageLike = AsyncStorage
): Promise<string | null> => {
  if (ledgerId) {
    try {
      const scoped = await storage.getItem(`${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${ledgerId}`);
      if (scoped) return scoped;
    } catch {}
  }

  try {
    return await storage.getItem(LEGACY_GLOBAL_TRANSACTIONS_KEY);
  } catch {
    return null;
  }
};
