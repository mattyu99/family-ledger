import AsyncStorage from '@react-native-async-storage/async-storage';
import { getScopedStorageKey } from './supabase';

export const OFFLINE_OUTBOX_STORAGE_KEY = '@family_ledger_offline_outbox';
const getScopedOutboxKey = (): string => getScopedStorageKey(OFFLINE_OUTBOX_STORAGE_KEY);

export type OfflineMutationType =
  | 'insert_transaction'
  | 'update_transaction'
  | 'delete_transaction'
  | 'toggle_memo_settled'
  | 'transfer_allowance';

export interface OfflineMutation {
  id: string;
  type: OfflineMutationType;
  ledgerId: string;
  payload: any;
  createdAt: number;
  retryCount: number;
  lastError?: string;
}

type QueueListener = (queue: OfflineMutation[]) => void;
const listeners = new Set<QueueListener>();

let memoryQueue: OfflineMutation[] | null = null;
let loadedOutboxKey: string | null = null;

/**
 * 切換雲端後端時重置記憶體快取，強制從新後端專屬的儲存鍵重新載入離線佇列
 */
export async function resetOfflineQueueMemoryCache(): Promise<OfflineMutation[]> {
  memoryQueue = null;
  loadedOutboxKey = null;
  const fresh = await getOfflineQueue();
  notifyListeners(fresh);
  return fresh;
}

const notifyListeners = (queue: OfflineMutation[]) => {
  listeners.forEach((listener) => {
    try {
      listener(queue);
    } catch (e) {
      console.warn('OfflineQueue listener error:', e);
    }
  });
};

/**
 * 訂閱離線佇列變更事件
 */
export function subscribeOfflineQueue(listener: QueueListener): () => void {
  listeners.add(listener);
  if (memoryQueue !== null) {
    listener(memoryQueue);
  } else {
    getOfflineQueue().then((q) => listener(q));
  }
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 讀取本機全部離線排隊操作
 */
export async function getOfflineQueue(): Promise<OfflineMutation[]> {
  const storageKey = getScopedOutboxKey();
  if (memoryQueue !== null && loadedOutboxKey === storageKey) {
    return memoryQueue;
  }
  try {
    const raw = await AsyncStorage.getItem(storageKey);
    loadedOutboxKey = storageKey;
    if (!raw) {
      memoryQueue = [];
      return [];
    }
    const parsed = JSON.parse(raw);
    memoryQueue = Array.isArray(parsed) ? parsed : [];
    return memoryQueue;
  } catch (e) {
    console.warn('讀取離線佇列失敗:', e);
    loadedOutboxKey = storageKey;
    memoryQueue = [];
    return [];
  }
}

/**
 * 儲存離線佇列至 AsyncStorage
 */
async function saveOfflineQueue(queue: OfflineMutation[]): Promise<void> {
  const storageKey = getScopedOutboxKey();
  memoryQueue = queue;
  loadedOutboxKey = storageKey;
  notifyListeners(queue);
  try {
    await AsyncStorage.setItem(storageKey, JSON.stringify(queue));
  } catch (e) {
    console.warn('儲存離線佇列失敗:', e);
  }
}

/**
 * 取消並自離線隊列中移除特定交易 ID 的所有待補操作 (如 insert_transaction / update_transaction / delete_transaction)
 * 當使用者在本機刪除一筆交易時，若該交易仍在佇列中待補傳，立即完全撤回，防止後續補傳將已刪除交易復活上傳至雲端！
 */
export async function cancelOfflineMutationByTxId(txId: string): Promise<number> {
  if (!txId) return 0;
  const current = await getOfflineQueue();
  const next = current.filter((m) => {
    const targetId = m.payload?.tx?.id || m.payload?.id || m.payload?.transaction_id;
    return targetId !== txId;
  });
  const removedCount = current.length - next.length;
  if (removedCount > 0) {
    await saveOfflineQueue(next);
  }
  return removedCount;
}

/**
 * 排入一筆離線變更至隊列末端 (若存在相同 id 的相同類型操作則自動合併更新)
 */
export async function enqueueOfflineMutation(
  mutation: Omit<OfflineMutation, 'id' | 'createdAt' | 'retryCount'> & { id?: string }
): Promise<OfflineMutation> {
  const current = await getOfflineQueue();
  const mutationId = mutation.id || `mut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const targetTxId =
    mutation.payload?.tx?.id ||
    mutation.payload?.id ||
    mutation.payload?.transaction_id;

  // 若為針對同一筆 transaction 的操作，替換為最新 payload
  let updatedQueue: OfflineMutation[];
  const existingIdx = current.findIndex((m) => {
    if (m.type !== mutation.type) return false;
    const mTxId = m.payload?.tx?.id || m.payload?.id || m.payload?.transaction_id;
    return mTxId && targetTxId && mTxId === targetTxId;
  });

  const newEntry: OfflineMutation = {
    id: mutationId,
    type: mutation.type,
    ledgerId: mutation.ledgerId,
    payload: mutation.payload,
    createdAt: Date.now(),
    retryCount: 0,
  };

  if (existingIdx >= 0) {
    updatedQueue = [...current];
    updatedQueue[existingIdx] = newEntry;
  } else {
    updatedQueue = [...current, newEntry];
  }

  await saveOfflineQueue(updatedQueue);
  return newEntry;
}

/**
 * 當某筆操作成功同步至雲端後，移出佇列
 */
export async function dequeueOfflineMutation(mutationId: string): Promise<void> {
  const current = await getOfflineQueue();
  const next = current.filter((m) => m.id !== mutationId);
  await saveOfflineQueue(next);
}

/**
 * 記錄某筆操作重試失敗訊息與遞增重試計數
 */
export async function updateMutationFailure(mutationId: string, errorMsg?: string): Promise<void> {
  const current = await getOfflineQueue();
  const next = current.map((m) => {
    if (m.id === mutationId) {
      return {
        ...m,
        retryCount: (m.retryCount || 0) + 1,
        lastError: errorMsg || '連線逾時',
      };
    }
    return m;
  });
  await saveOfflineQueue(next);
}

/**
 * 清空佇列
 */
export async function clearOfflineQueue(): Promise<void> {
  await saveOfflineQueue([]);
}

/**
 * 嚴格依「明確刪除名單」判定交易是否已被刪除（僅認記憶體 Set 與本機持久化刪除黑名單），
 * 絕不因目前畫面清單尚未載入或過期閉包找不到該筆 ID 就誤判為已刪除。
 */
export function isTransactionExplicitlyDeleted(
  txId: string,
  memoryDeletedIds?: Set<string> | null,
  persistedDeletedIdsList?: Array<string | string[] | null | undefined>
): boolean {
  if (!txId) return false;
  if (memoryDeletedIds && memoryDeletedIds.has(txId)) return true;

  if (Array.isArray(persistedDeletedIdsList)) {
    for (const entry of persistedDeletedIdsList) {
      if (!entry) continue;
      if (Array.isArray(entry)) {
        if (entry.includes(txId)) return true;
      } else if (typeof entry === 'string') {
        try {
          const parsed = JSON.parse(entry);
          if (Array.isArray(parsed) && parsed.includes(txId)) return true;
        } catch {}
      }
    }
  }

  return false;
}

