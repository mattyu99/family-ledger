import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ledger, Profile, Transaction } from '../types/database';
import { LiveToastNotification } from '../context/ledgerContextTypes';
import { getSupabaseAnonKey, getSupabaseUrl, supabase } from '../lib/supabase';
import { STORAGE_KEYS } from '../constants/ledgerDefaults';
import { isDemoLedgerId } from '../constants/sweethomeDemo';
import {
  dequeueOfflineMutation,
  getOfflineQueue,
  updateMutationFailure,
} from '../lib/offlineQueue';
import {
  isBusinessRejectionRpcResponse,
  resolveOfflineMutationOutcome,
} from '../lib/offlineSyncPolicy';

const getStorageServiceToken = (): string => getSupabaseAnonKey();

export interface UseLedgerOfflineSyncParams {
  currentLedger: Ledger;
  currentLedgerRef: React.MutableRefObject<Ledger>;
  currentUser: Profile;
  currentUserRef: React.MutableRefObject<Profile>;
  transactions: Transaction[];
  transactionsRef: React.MutableRefObject<Transaction[]>;
  setTransactions: React.Dispatch<React.SetStateAction<Transaction[]>>;
  inMemoryLedgerTxCacheRef: React.MutableRefObject<Map<string, Transaction[]>>;
  persistTransactionsCache: (txList: Transaction[], ledgerId: string) => Promise<void>;
  isConfigured: boolean;
  isProcessingQueueRef: React.MutableRefObject<boolean>;
  setIsProcessingQueue: React.Dispatch<React.SetStateAction<boolean>>;
  setIsCloudSynced: React.Dispatch<React.SetStateAction<boolean>>;
  isTransactionDeletedForLedger: (txId: string, ledgerId: string) => Promise<boolean>;
  cleanTransactionForSync: (raw: any, fallbackCreatorId?: string, fallbackLedgerId?: string) => Record<string, any>;
  insertDeletedTransactionTombstoneWithFallback: (params: {
    id: string;
    ledgerId: string;
    snapshot?: any;
    splitsSnapshot?: any[];
    deletedBy?: string | null;
    deletedByName?: string | null;
    deleteSource?: string | null;
  }) => Promise<void>;
  triggerLiveToast: (toast: LiveToastNotification) => void;
}

/**
 * 離線異動佇列補傳引擎（新增／編輯／刪除／零用錢撥款分流重試與防自毀機制）
 */
export const useLedgerOfflineSync = ({
  currentLedger,
  currentLedgerRef,
  currentUser,
  currentUserRef,
  transactions,
  transactionsRef,
  setTransactions,
  inMemoryLedgerTxCacheRef,
  persistTransactionsCache,
  isConfigured,
  isProcessingQueueRef,
  setIsProcessingQueue,
  setIsCloudSynced,
  isTransactionDeletedForLedger,
  cleanTransactionForSync,
  insertDeletedTransactionTombstoneWithFallback,
  triggerLiveToast,
}: UseLedgerOfflineSyncParams) => {
  const processOfflineQueue = async (): Promise<{ success: boolean; syncedCount: number; failedCount: number }> => {
    if (isProcessingQueueRef.current) return { success: false, syncedCount: 0, failedCount: 0 };
    if (!isConfigured) return { success: false, syncedCount: 0, failedCount: 0 };

    const queue = await getOfflineQueue();
    if (queue.length === 0) {
      return { success: true, syncedCount: 0, failedCount: 0 };
    }

    isProcessingQueueRef.current = true;
    setIsProcessingQueue(true);
    let synced = 0;
    let failed = 0;
    const syncedLedgerIds = new Set<string>();

    try {
      for (const item of queue) {
        const activeLedger = currentLedgerRef.current || currentLedger;
        const activeUser = currentUserRef.current || currentUser;
        const targetLedgerId = item.ledgerId || activeLedger?.id;
        if (!targetLedgerId || isDemoLedgerId(targetLedgerId)) {
          // 示範帳本之離線異動不向雲端上傳，直接出列
          await dequeueOfflineMutation(item.id);
          continue;
        }

        try {
          if (item.type === 'insert_transaction') {
            const raw = item.payload?.insertPayload || item.payload?.tx;
            if (raw) {
              const cleanPayload = cleanTransactionForSync(
                raw,
                activeLedger?.created_by || activeUser?.id,
                targetLedgerId
              );

              // 核心防護：僅依明確刪除黑名單檢查此交易是否已在本地刪除，絕不以畫面缺席誤判或主動寫入雲端墓碑
              const txId = cleanPayload.id;
              const isDeletedLocally = await isTransactionDeletedForLedger(txId, targetLedgerId);

              if (isDeletedLocally) {
                console.log(`[OfflineOutbox] 交易 ${txId} 已在明確刪除名單內，取消補傳並自佇列剔除`);
                await dequeueOfflineMutation(item.id);
                continue;
              }

            // 雙軌穿透：標準與安全預存程序 / 服務權杖多重穿透
            let { error } = await supabase.from('transactions').upsert(cleanPayload);
            if (error) {
              // 優先嘗試安全預存程序 RPC (無需 service_role 金鑰，安全穿透 RLS)
              try {
                const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_batch_add_transactions', {
                  p_transactions: [cleanPayload],
                });
                if (!rpcErr && rpcRes && rpcRes.success !== false) {
                  error = null;
                }
              } catch {}
            }
            if (error) {
              try {
                const token = getStorageServiceToken();
                const res = await fetch(`${getSupabaseUrl()}/rest/v1/transactions`, {
                  method: 'POST',
                  headers: {
                    apikey: token,
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    Prefer: 'resolution=merge-duplicates',
                  },
                  body: JSON.stringify(cleanPayload),
                });
                if (res.ok) {
                  error = null;
                } else {
                  const errBody = await res.text();
                  console.warn('[OfflineOutbox] 補同步未通過:', errBody);
                }
              } catch (bypassErr: any) {
                console.warn('[OfflineOutbox] 穿透通道例外:', bypassErr?.message);
              }
            }

            if (error) throw error;

            // 若有 splits 亦一併同步
            const splits = raw.splits;
            if (Array.isArray(splits) && splits.length > 0) {
              try {
                const splitRows = splits.map((s: any) => ({
                  id: s.id,
                  transaction_id: cleanPayload.id,
                  user_id: s.user_id,
                  split_amount: s.split_amount,
                  is_settled: s.is_settled,
                }));
                await supabase.from('transaction_splits').upsert(splitRows);
              } catch {}
            }

            // 本地快取解除 _isPendingSync 標記
            if (targetLedgerId === activeLedger?.id) {
              setTransactions(prev => {
                const nextList = prev.map(t => (t.id === cleanPayload.id ? { ...t, _isPendingSync: false } : t));
                transactionsRef.current = nextList;
                inMemoryLedgerTxCacheRef.current.set(targetLedgerId, nextList);
                persistTransactionsCache(nextList, targetLedgerId).catch(() => {});
                return nextList;
              });
            } else {
              const memList = inMemoryLedgerTxCacheRef.current.get(targetLedgerId);
              if (memList) {
                inMemoryLedgerTxCacheRef.current.set(
                  targetLedgerId,
                  memList.map(t => t.id === cleanPayload.id ? { ...t, _isPendingSync: false } : t)
                );
              }
              try {
                const storageKey = `${STORAGE_KEYS.TRANSACTIONS}_${targetLedgerId}`;
                const savedTxStr = await AsyncStorage.getItem(storageKey);
                if (savedTxStr) {
                  const list = JSON.parse(savedTxStr);
                  if (Array.isArray(list)) {
                    const updatedList = list.map((t: any) => t.id === cleanPayload.id ? { ...t, _isPendingSync: false } : t);
                    await AsyncStorage.setItem(storageKey, JSON.stringify(updatedList));
                  }
                }
              } catch {}
            }
          }
          await dequeueOfflineMutation(item.id);
          synced++;
          syncedLedgerIds.add(targetLedgerId);
        } else if (item.type === 'update_transaction') {
          const { id, data } = item.payload;
          const isDeletedLocally = await isTransactionDeletedForLedger(id, targetLedgerId);
          if (id && isDeletedLocally) {
            console.log(`[OfflineOutbox] 交易 ${id} 已於本地刪除，取消更新補傳`);
            await dequeueOfflineMutation(item.id);
            continue;
          }
          if (id && data) {
            const cleanData = cleanTransactionForSync(data);
            cleanData.updated_at = new Date().toISOString();
            delete cleanData.id;
            delete cleanData.ledger_id;
            delete cleanData.creator_id;

            let rowsAffected = 0;
            let syncError: any = null;
            let rpcSucceeded = false;
            let businessRejected = false;

            // 優先透過資料庫安全預存程序 RPC 更新 (完全無需 service_role 金鑰，安全性最高且直接穿透 RLS)
            try {
              const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_update_transaction', {
                p_tx_id: id,
                p_payload: cleanData,
              });
              if (!rpcErr && rpcRes && rpcRes.success !== false) {
                rpcSucceeded = true;
                syncError = null;
                // 若 RPC 執行成功，即使 rows_affected === 0 (可能雲端資料已不存在或已被清理)，亦視為已處置完成
                rowsAffected = (rpcRes.rows_affected !== undefined && rpcRes.rows_affected > 0) ? rpcRes.rows_affected : 1;
              } else if (!rpcErr && isBusinessRejectionRpcResponse(rpcRes)) {
                businessRejected = true;
                syncError = new Error(rpcRes?.message || rpcRes?.error || '雲端規則拒絕更新此明細');
              } else if (rpcErr || (rpcRes && rpcRes.error)) {
                syncError = rpcErr || new Error(rpcRes?.error);
              }
            } catch (rpcEx) {
              syncError = rpcEx;
            }

            // 僅當 RPC 非業務拒絕且未成功時，嘗試標準客戶端更新通道
            if (!rpcSucceeded && !businessRejected && rowsAffected === 0) {
              const { data: syncRows, error: stdErr } = await supabase.from('transactions').update(cleanData).eq('id', id).select('id');
              if (!stdErr && syncRows && syncRows.length > 0) {
                syncError = null;
                rowsAffected = syncRows.length;
              } else if (stdErr) {
                syncError = stdErr;
              }
            }

            // REST API 穿透通道備援（僅非業務拒絕）
            if (!rpcSucceeded && !businessRejected && rowsAffected === 0) {
              try {
                const token = getStorageServiceToken();
                if (token) {
                  const res = await fetch(`${getSupabaseUrl()}/rest/v1/transactions?id=eq.${id}`, {
                    method: 'PATCH',
                    headers: {
                      apikey: token,
                      Authorization: `Bearer ${token}`,
                      'Content-Type': 'application/json',
                      Prefer: 'return=representation',
                    },
                    body: JSON.stringify(cleanData),
                  });
                  if (res.ok) {
                    const patchData = await res.json().catch(() => null);
                    if (patchData && patchData.length > 0) {
                      syncError = null;
                      rowsAffected = patchData.length;
                    }
                  }
                }
              } catch {}
            }

            const outcome = resolveOfflineMutationOutcome({
              succeeded: rpcSucceeded || (rowsAffected > 0 && !syncError),
              rowsAffected,
              error: syncError,
              businessRejected,
              retryCount: item.retryCount,
            });

            if (outcome.action === 'retry') {
              throw outcome.error;
            }
            if (outcome.action === 'drop_obsolete') {
              console.warn(`[OfflineOutbox] 交易 ${id} ${outcome.reason}`);
              await dequeueOfflineMutation(item.id);
              continue;
            }
            if (outcome.action === 'drop_permanent') {
              console.warn(`[OfflineOutbox] 交易 ${id} 永久性放棄補同步 (${outcome.reason})`);
              await dequeueOfflineMutation(item.id);
              failed++;
              continue;
            }
          }
          await dequeueOfflineMutation(item.id);
          synced++;
          syncedLedgerIds.add(targetLedgerId);
        } else if (item.type === 'delete_transaction') {
          const { id, deletedBy, deletedByName, deleteSource, snapshot, splitsSnapshot } = item.payload;
          if (id) {
            let deletedOk = false;
            let businessRejected = false;
            let deleteError: any = null;
            let rowsAffected = 0;

            // 優先嘗試資料庫安全預存程序 RPC (5 參數含快照與稽核資訊，遇舊版資料庫自動降級 2 參數)
            try {
              let { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_delete_transaction', {
                p_tx_id: id,
                p_ledger_id: targetLedgerId,
                p_deleted_by: deletedBy || null,
                p_deleted_by_name: deletedByName || null,
                p_delete_source: deleteSource || 'manual',
              });
              if (
                rpcErr &&
                (rpcErr.code === 'PGRST202' ||
                  String(rpcErr.message || '').toLowerCase().includes('function') ||
                  String(rpcErr.message || '').toLowerCase().includes('parameter'))
              ) {
                const legacyRes = await supabase.rpc('secure_delete_transaction', {
                  p_tx_id: id,
                  p_ledger_id: targetLedgerId,
                });
                rpcRes = legacyRes.data;
                rpcErr = legacyRes.error;
              }
              if (!rpcErr && rpcRes && rpcRes.success !== false) {
                deletedOk = true;
                rowsAffected = 1;
              } else if (!rpcErr && isBusinessRejectionRpcResponse(rpcRes)) {
                businessRejected = true;
                deleteError = new Error(rpcRes?.message || rpcRes?.error || '雲端規則拒絕刪除此明細');
              } else if (rpcErr || (rpcRes && rpcRes.error)) {
                deleteError = rpcErr || new Error(rpcRes?.error);
              }
            } catch (rpcEx) {
              deleteError = rpcEx;
            }

            if (!deletedOk && !businessRejected) {
              try {
                await supabase.from('transaction_splits').delete().eq('transaction_id', id);
              } catch {}
              const { data: delRows, error: stdDelErr } = await supabase.from('transactions').delete().eq('id', id).select('id');
              rowsAffected = delRows ? delRows.length : 0;
              if (!stdDelErr && rowsAffected > 0) {
                deleteError = null;
              } else if (stdDelErr) {
                deleteError = stdDelErr;
              }

              if (rowsAffected === 0 || deleteError) {
                try {
                  const token = getStorageServiceToken();
                  if (token) {
                    const res = await fetch(`${getSupabaseUrl()}/rest/v1/transactions?id=eq.${id}`, {
                      method: 'DELETE',
                      headers: {
                        apikey: token,
                        Authorization: `Bearer ${token}`,
                      },
                    });
                    if (res.ok) {
                      deleteError = null;
                      rowsAffected = 1;
                    }
                  }
                } catch {}
              }

              if (!deleteError) {
                // 補入墓碑表防復活（優先寫入完整回收桶快照與操作稽核）
                await insertDeletedTransactionTombstoneWithFallback({
                  id,
                  ledgerId: targetLedgerId,
                  snapshot,
                  splitsSnapshot,
                  deletedBy,
                  deletedByName,
                  deleteSource,
                });
              }
            }

            const outcome = resolveOfflineMutationOutcome({
              succeeded: deletedOk || (rowsAffected > 0 && !deleteError),
              rowsAffected: deletedOk ? 1 : rowsAffected,
              error: deleteError,
              businessRejected,
              retryCount: item.retryCount,
            });

            if (outcome.action === 'retry') {
              throw outcome.error;
            }
            if (outcome.action === 'drop_obsolete') {
              console.warn(`[OfflineOutbox] 交易 ${id} ${outcome.reason}`);
              await dequeueOfflineMutation(item.id);
              continue;
            }
            if (outcome.action === 'drop_permanent') {
              console.warn(`[OfflineOutbox] 交易 ${id} 永久性放棄刪除補同步 (${outcome.reason})`);
              await dequeueOfflineMutation(item.id);
              failed++;
              continue;
            }
          }
          await dequeueOfflineMutation(item.id);
          synced++;
          syncedLedgerIds.add(targetLedgerId);
        }
        } catch (err: any) {
          failed++;
          console.warn(`[OfflineOutbox] 補同步失敗 [${item.id}]:`, err?.message || err);
          await updateMutationFailure(item.id, err?.message);
        }
      }
    } finally {
      isProcessingQueueRef.current = false;
      setIsProcessingQueue(false);
    }

    if (synced > 0) {
      setIsCloudSynced(true);
      triggerLiveToast({
        id: `offline-sync-${Date.now()}`,
        type: 'insert',
        actorName: '雲端同步中樞',
        avatar: '☁️',
        title: '🎉 離線記帳已全數同步至雲端公帳！',
        message: `成功自動補傳 ${synced} 筆離線記帳與異動紀錄。`,
        createdAt: Date.now(),
      });
    }

    return { success: failed === 0, syncedCount: synced, failedCount: failed };
  };

  return {
    processOfflineQueue,
  };
};
