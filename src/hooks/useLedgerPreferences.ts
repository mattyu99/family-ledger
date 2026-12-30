import React, { useState, useEffect, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ledger, Profile, Transaction } from '../types/database';
import { getScopedStorageKey } from '../lib/supabase';
import { DEFAULT_POPULAR_MERCHANTS, STORAGE_KEYS } from '../constants/ledgerDefaults';
import { DEFAULT_MEMO_QUICK_TAGS, isMemoActionTag, isValidMerchantName } from '../lib/memo';
import { decodeInvoiceTag } from '../lib/invoice';
import {
  buildDuplicatePairKey,
  canModifyTransactionInCurrentMode,
  extractCloudDismissedDuplicatePairKeys,
  mergeDismissedDuplicatePairKeys,
} from '../lib/cloudInvoiceSync';

const scopedKey = (key: string): string => getScopedStorageKey(key);

export interface UseLedgerPreferencesParams {
  currentLedger: Ledger;
  transactions: Transaction[];
  transactionsRef: React.MutableRefObject<Transaction[]>;
  effectiveCurrentUser: Profile;
  effectiveIsAdminMode: boolean;
  effectiveIsOwner: boolean;
  getMemberById: (id?: string) => Profile | undefined;
  updateTransaction: (id: string, data: any) => Promise<boolean>;
}

/**
 * 常用店家、統一編號對照、常用生活記事標籤、接力提示略過與疑似重複配對偏好管理
 */
export const useLedgerPreferences = ({
  currentLedger,
  transactions,
  transactionsRef,
  effectiveCurrentUser,
  effectiveIsAdminMode,
  effectiveIsOwner,
  getMemberById,
  updateTransaction,
}: UseLedgerPreferencesParams) => {
  const [recentMerchants, setRecentMerchants] = useState<string[]>(DEFAULT_POPULAR_MERCHANTS);
  const [recentMemoTags, setRecentMemoTags] = useState<string[]>(DEFAULT_MEMO_QUICK_TAGS);
  const [dismissedMemoTags, setDismissedMemoTags] = useState<string[]>([]);
  const [dismissedRelayPromptIds, setDismissedRelayPromptIds] = useState<string[]>([]);
  const [localDismissedDuplicatePairs, setLocalDismissedDuplicatePairs] = useState<string[]>([]);
  const dismissedMemoTagsRef = useRef<Set<string>>(new Set());

  const recordMerchant = React.useCallback(async (m: string) => {
    const clean = (m || '').trim();
    if (!clean || !isValidMerchantName(clean)) return;
    setRecentMerchants(prev => {
      const filtered = prev.filter(item => item.toLowerCase() !== clean.toLowerCase() && isValidMerchantName(item));
      const updated = [clean, ...filtered].slice(0, 50);
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.RECENT_MERCHANTS), JSON.stringify(updated)).catch(() => {});
      return updated;
    });
  }, []);

  const [taxIdMerchantMap, setTaxIdMerchantMap] = useState<Record<string, string>>({});

  const recordTaxIdMerchant = React.useCallback(async (taxId: string, merchantName: string) => {
    const cleanId = (taxId || '').trim();
    const cleanName = (merchantName || '').trim();
    if (!cleanId || !cleanName) return;

    setTaxIdMerchantMap(prev => {
      const updated = { ...prev, [cleanId]: cleanName };
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.TAX_ID_MERCHANTS), JSON.stringify(updated)).catch(() => {});
      return updated;
    });
  }, []);

  const recordMemoTag = React.useCallback(async (tag: string, isManual = false) => {
    const clean = (tag || '').trim();
    if (!clean) return;
    if (isMemoActionTag(clean)) return;
    const lower = clean.toLowerCase();

    // 若非使用者手動點擊/輸入，且已被使用者主動移除過，嚴格阻絕歷史交易載入時自動加回
    if (!isManual && dismissedMemoTagsRef.current.has(lower)) {
      return;
    }

    // 若為使用者手動套用，視為使用者解除移除狀態
    if (isManual && dismissedMemoTagsRef.current.has(lower)) {
      dismissedMemoTagsRef.current.delete(lower);
      setDismissedMemoTags(prev => {
        const next = prev.filter(t => t.toLowerCase() !== lower);
        AsyncStorage.setItem(scopedKey(STORAGE_KEYS.DISMISSED_MEMO_TAGS), JSON.stringify(next)).catch(() => {});
        return next;
      });
    }

    setRecentMemoTags(prev => {
      const filtered = prev.filter(item => item.toLowerCase() !== lower);
      const updated = [clean, ...filtered].slice(0, 30);
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.RECENT_MEMO_TAGS), JSON.stringify(updated)).catch(() => {});
      return updated;
    });
  }, []);

  const removeRecentMemoTag = React.useCallback(async (tag: string) => {
    const clean = (tag || '').trim();
    if (!clean) return;
    const lower = clean.toLowerCase();

    // 1. 登記到被主動移除的黑名單中並持久化，確保跨同步與重載時絕不再自動跑出
    dismissedMemoTagsRef.current.add(lower);
    setDismissedMemoTags(prev => {
      if (prev.some(t => t.toLowerCase() === lower)) return prev;
      const updated = [...prev, clean];
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.DISMISSED_MEMO_TAGS), JSON.stringify(updated)).catch(() => {});
      return updated;
    });

    // 2. 從常用標籤清單中移除
    setRecentMemoTags(prev => {
      const updated = prev.filter(item => item.toLowerCase() !== lower);
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.RECENT_MEMO_TAGS), JSON.stringify(updated)).catch(() => {});
      return updated;
    });
  }, []);

  // 依當前帳本讀取單則記事已略過的「智慧接力提示」ID 清單
  useEffect(() => {
    const ledgerId = currentLedger?.id;
    if (!ledgerId) {
      setDismissedRelayPromptIds([]);
      return;
    }
    let cancelled = false;
    AsyncStorage.getItem(`${STORAGE_KEYS.DISMISSED_RELAY_PROMPTS}_${ledgerId}`)
      .then((raw) => {
        if (cancelled) return;
        if (!raw) {
          setDismissedRelayPromptIds([]);
          return;
        }
        try {
          const parsed = JSON.parse(raw);
          setDismissedRelayPromptIds(
            Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0) : []
          );
        } catch {
          setDismissedRelayPromptIds([]);
        }
      })
      .catch(() => {
        if (!cancelled) setDismissedRelayPromptIds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [currentLedger?.id]);

  // 永久略過特定記事卡片上的「智慧接力提示條」（寫入本機帳本隔離快取，最多保留 200 筆）
  const dismissRelayPrompt = React.useCallback((transactionId: string) => {
    const cleanId = (transactionId || '').trim();
    const ledgerId = currentLedger?.id;
    if (!cleanId || !ledgerId) return;
    setDismissedRelayPromptIds((prev) => {
      if (prev.includes(cleanId)) return prev;
      const next = [...prev, cleanId].slice(-200);
      AsyncStorage.setItem(`${STORAGE_KEYS.DISMISSED_RELAY_PROMPTS}_${ledgerId}`, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, [currentLedger?.id]);

  // 依當前帳本讀取本機暫存之已忽略重複消費配對清單（並與雲端發票標籤中之跨裝置清單整合）
  useEffect(() => {
    const ledgerId = currentLedger?.id;
    if (!ledgerId) {
      setLocalDismissedDuplicatePairs([]);
      return;
    }
    let cancelled = false;
    AsyncStorage.getItem(`${STORAGE_KEYS.DISMISSED_DUPLICATE_PAIRS}_${ledgerId}`)
      .then((raw) => {
        if (cancelled) return;
        if (!raw) {
          setLocalDismissedDuplicatePairs([]);
          return;
        }
        try {
          const parsed = JSON.parse(raw);
          setLocalDismissedDuplicatePairs(
            Array.isArray(parsed)
              ? parsed.filter((k): k is string => typeof k === 'string' && k.includes('|'))
              : []
          );
        } catch {
          setLocalDismissedDuplicatePairs([]);
        }
      })
      .catch(() => {
        if (!cancelled) setLocalDismissedDuplicatePairs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [currentLedger?.id]);

  const cloudDismissedDuplicatePairs = React.useMemo(
    () => extractCloudDismissedDuplicatePairKeys(transactions),
    [transactions]
  );

  const dismissedDuplicatePairs = React.useMemo(
    () => mergeDismissedDuplicatePairKeys(cloudDismissedDuplicatePairs, localDismissedDuplicatePairs),
    [cloudDismissedDuplicatePairs, localDismissedDuplicatePairs]
  );

  // 永久記住特定兩筆交易「不是同一筆」：
  // 具編輯權限時優先透過發票隱藏標籤靜默同步至雲端（全家裝置即時互通）；否則寫入本機暫存
  const dismissDuplicatePair = React.useCallback((txIdA: string, txIdB: string) => {
    const ledgerId = currentLedger?.id;
    if (!ledgerId || !txIdA || !txIdB) return;

    const pool = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
    const txA = pool.find((t) => t.id === txIdA);
    const txB = pool.find((t) => t.id === txIdB);
    const invoiceTx = txA?.invoice_number ? txA : (txB?.invoice_number ? txB : undefined);
    const partnerTx = invoiceTx ? (invoiceTx.id === txA?.id ? txB : txA) : undefined;
    const inAdmin = Boolean(effectiveIsAdminMode || effectiveIsOwner);
    const ledgerReadOnly = Boolean(currentLedger?.is_read_only);

    if (
      !ledgerReadOnly &&
      invoiceTx &&
      partnerTx &&
      canModifyTransactionInCurrentMode(
        invoiceTx,
        effectiveCurrentUser,
        inAdmin,
        getMemberById(invoiceTx.paid_by)
      )
    ) {
      const existingIds =
        invoiceTx.invoice_dismissed_dup_ids ||
        decodeInvoiceTag(invoiceTx.note)?.dismissedDupIds ||
        [];
      if (!existingIds.includes(partnerTx.id)) {
        const nextIds = [...existingIds, partnerTx.id].slice(-20);
        updateTransaction(invoiceTx.id, {
          invoice_dismissed_dup_ids: nextIds,
          silentSync: true,
        }).catch(() => {});
      }
      return;
    }

    const key = buildDuplicatePairKey(txIdA, txIdB);
    setLocalDismissedDuplicatePairs((prev) => {
      if (prev.includes(key)) return prev;
      const next = [...prev, key].slice(-300);
      AsyncStorage.setItem(`${STORAGE_KEYS.DISMISSED_DUPLICATE_PAIRS}_${ledgerId}`, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, [currentLedger?.id, currentLedger?.is_read_only, transactions, transactionsRef, effectiveIsAdminMode, effectiveIsOwner, effectiveCurrentUser, getMemberById, updateTransaction]);

  // 還原單筆已略過之疑似重複配對（同時清理本機與雲端發票隱藏標籤）
  const restoreDismissedDuplicatePair = React.useCallback((pairKey: string) => {
    const ledgerId = currentLedger?.id;
    if (!ledgerId || !pairKey) return;

    setLocalDismissedDuplicatePairs((prev) => {
      if (!prev.includes(pairKey)) return prev;
      const next = prev.filter((k) => k !== pairKey);
      AsyncStorage.setItem(`${STORAGE_KEYS.DISMISSED_DUPLICATE_PAIRS}_${ledgerId}`, JSON.stringify(next)).catch(() => {});
      return next;
    });

    const parts = pairKey.split('|');
    if (parts.length !== 2 || currentLedger?.is_read_only) return;
    const [id1, id2] = parts;
    const pool = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
    const tx1 = pool.find((t) => t.id === id1);
    const tx2 = pool.find((t) => t.id === id2);
    const inAdmin = Boolean(effectiveIsAdminMode || effectiveIsOwner);

    for (const [candidate, otherId] of [[tx1, id2], [tx2, id1]] as const) {
      if (!candidate || !candidate.invoice_number) continue;
      const existingIds =
        candidate.invoice_dismissed_dup_ids ||
        decodeInvoiceTag(candidate.note)?.dismissedDupIds ||
        [];
      if (!existingIds.includes(otherId)) continue;
      if (
        !canModifyTransactionInCurrentMode(
          candidate,
          effectiveCurrentUser,
          inAdmin,
          getMemberById(candidate.paid_by)
        )
      ) {
        continue;
      }
      const nextIds = existingIds.filter((id) => id !== otherId);
      updateTransaction(candidate.id, {
        invoice_dismissed_dup_ids: nextIds,
        silentSync: true,
      }).catch(() => {});
    }
  }, [currentLedger?.id, currentLedger?.is_read_only, transactions, transactionsRef, effectiveIsAdminMode, effectiveIsOwner, effectiveCurrentUser, getMemberById, updateTransaction]);

  // 一次還原當前帳本全部已略過之疑似重複配對（清空本機與可編輯之雲端發票標籤）
  const restoreAllDismissedDuplicatePairs = React.useCallback(() => {
    const ledgerId = currentLedger?.id;
    if (!ledgerId) return;
    setLocalDismissedDuplicatePairs([]);
    AsyncStorage.removeItem(`${STORAGE_KEYS.DISMISSED_DUPLICATE_PAIRS}_${ledgerId}`).catch(() => {});

    if (currentLedger?.is_read_only) return;
    const pool = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
    const inAdmin = Boolean(effectiveIsAdminMode || effectiveIsOwner);

    for (const tx of pool) {
      if (!tx || !tx.invoice_number) continue;
      const existingIds =
        tx.invoice_dismissed_dup_ids ||
        decodeInvoiceTag(tx.note)?.dismissedDupIds ||
        [];
      if (existingIds.length === 0) continue;
      if (
        !canModifyTransactionInCurrentMode(
          tx,
          effectiveCurrentUser,
          inAdmin,
          getMemberById(tx.paid_by)
        )
      ) {
        continue;
      }
      updateTransaction(tx.id, {
        invoice_dismissed_dup_ids: [],
        silentSync: true,
      }).catch(() => {});
    }
  }, [currentLedger?.id, currentLedger?.is_read_only, transactions, transactionsRef, effectiveIsAdminMode, effectiveIsOwner, effectiveCurrentUser, getMemberById, updateTransaction]);

  return {
    recentMerchants,
    setRecentMerchants,
    recordMerchant,
    taxIdMerchantMap,
    setTaxIdMerchantMap,
    recordTaxIdMerchant,
    recentMemoTags,
    setRecentMemoTags,
    recordMemoTag,
    removeRecentMemoTag,
    dismissedMemoTags,
    setDismissedMemoTags,
    dismissedMemoTagsRef,
    dismissedRelayPromptIds,
    dismissRelayPrompt,
    dismissedDuplicatePairs,
    dismissDuplicatePair,
    restoreDismissedDuplicatePair,
    restoreAllDismissedDuplicatePairs,
  };
};
