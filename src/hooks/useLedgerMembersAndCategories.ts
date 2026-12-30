import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Category,
  CategoryType,
  Ledger,
  PaymentAccount,
  Profile,
  RecurringRule,
  Transaction,
} from '../types/database';
import { getScopedStorageKey, supabase } from '../lib/supabase';
import { STORAGE_KEYS } from '../constants/ledgerDefaults';
import { isDemoLedgerId } from '../constants/sweethomeDemo';
import { generateUUID } from '../lib/uuid';
import { safeAlert } from '../lib/ledgerUtils';
import { normalizeCategoryKey } from '../lib/categoryUtils';
import { executeCloudRemoveMember } from '../lib/memberRemoval';
import { executeCloudWrite } from '../lib/cloudWritePolicy';

const scopedKey = (key: string): string => getScopedStorageKey(key);

export interface UseLedgerMembersAndCategoriesParams {
  currentLedger: Ledger;
  currentUser: Profile;
  members: Profile[];
  setMembers: React.Dispatch<React.SetStateAction<Profile[]>>;
  setCurrentUser: React.Dispatch<React.SetStateAction<Profile>>;
  categories: Category[];
  setCategories: React.Dispatch<React.SetStateAction<Category[]>>;
  applyCategoriesList: (rows: Category[], ledgerId?: string | null) => Category[];
  transactions: Transaction[];
  setTransactions: React.Dispatch<React.SetStateAction<Transaction[]>>;
  saveTransactionsToStorage: (newTx: Transaction[]) => Promise<void>;
  paymentAccounts: PaymentAccount[];
  setPaymentAccounts: React.Dispatch<React.SetStateAction<PaymentAccount[]>>;
  recurringRules: RecurringRule[];
  setRecurringRules: React.Dispatch<React.SetStateAction<RecurringRule[]>>;
  isConfigured: boolean;
  isOwner: boolean;
  effectiveIsOwner: boolean;
}

/**
 * 家庭成員名冊（新增／修改稱謂／移除與資料移轉）與記帳分類 CRUD 管理
 */
export const useLedgerMembersAndCategories = ({
  currentLedger,
  currentUser,
  members,
  setMembers,
  setCurrentUser,
  categories,
  setCategories,
  applyCategoriesList,
  transactions,
  setTransactions,
  saveTransactionsToStorage,
  paymentAccounts,
  setPaymentAccounts,
  recurringRules,
  setRecurringRules,
  isConfigured,
  isOwner,
  effectiveIsOwner,
}: UseLedgerMembersAndCategoriesParams) => {
  // 新增家庭成員 (僅在管理員模式下可操作)
  const addMember = async (name: string, avatar: string = '😊') => {
    if (!effectiveIsOwner) {
      safeAlert('權限不足', '只有在管理員模式下才能新增家庭成員');
      return;
    }

    let newMemberId = generateUUID();
    let newMember: Profile = {
      id: newMemberId,
      display_name: name,
      avatar_url: avatar,
    };

    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      const cloudRes = await executeCloudWrite({
        callRpc: () =>
          supabase.rpc('add_family_member', {
            target_ledger_id: currentLedger.id,
            member_name: name,
            member_avatar: avatar,
          }),
        runFallback: async () => {
          const { error: profErr } = await supabase.from('profiles').upsert(newMember);
          if (profErr) return { ok: false, error: profErr.message };
          const { error: memErr } = await supabase.from('ledger_members').insert({
            ledger_id: currentLedger.id,
            user_id: newMember.id,
            role: 'member',
            custom_name: name,
            custom_avatar: avatar,
          });
          if (memErr) return { ok: false, error: memErr.message };
          return { ok: true, data: { member: newMember } };
        },
        defaultErrorMessage: '雲端新增成員失敗，請稍後再試',
      });

      if (!cloudRes.ok) {
        safeAlert('新增成員失敗', cloudRes.message || '雲端新增成員失敗');
        return;
      }

      if (cloudRes.data?.member) {
        newMember = {
          id: cloudRes.data.member.id,
          display_name: cloudRes.data.member.display_name,
          avatar_url: cloudRes.data.member.avatar_url,
          custom_name: cloudRes.data.member.display_name,
          custom_avatar: cloudRes.data.member.avatar_url,
        };
      }
    }

    const updated = [...members.filter(m => m.id !== newMember.id), newMember];
    setMembers(updated);
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(updated));
    if (currentLedger?.id) {
      await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${currentLedger.id}`, JSON.stringify(updated));
    }
  };

  // 編輯成員資料 (名稱與頭像)
  const updateMember = async (id: string, name: string, avatar: string): Promise<boolean> => {
    const cleanName = name.trim();
    if (!cleanName) return false;

    const oldMember = members.find(m => m.id === id);
    const oldName = oldMember?.display_name;

    // 只有本機上的成員才允許編輯稱謂，其他非本機成員不允許，但以管理員身分登入的成員例外
    const isCurrent = currentUser.id === id || (!!oldName && !!currentUser.display_name && currentUser.display_name === oldName);
    if (!isCurrent && !isOwner) {
      safeAlert('提示', '只有本機成員或帳本管理員可以修改此成員稱謂');
      return false;
    }

    // Google 電子鎖保護：若成員已鎖定且非本人修改，全面阻斷竄改
    if (oldMember?.is_locked && !isCurrent) {
      safeAlert('身分受保護', `「${oldName}」已受 Google 帳號電子鎖保護（${oldMember.auth_email || '已加密保護'}），無法由其他裝置直接修改其稱謂。`);
      return false;
    }

    // 1. 本地更新
    const updated = members.map(m => (m.id === id ? { ...m, display_name: cleanName, avatar_url: avatar, custom_name: cleanName, custom_avatar: avatar } : m));
    setMembers(updated);

    // 若修改的是目前使用中的成員身分，同步更新 currentUser
    if (currentUser.id === id || (oldName && currentUser.display_name === oldName)) {
      const updatedMe: Profile = {
        ...currentUser,
        display_name: cleanName,
        avatar_url: avatar,
        custom_name: cleanName,
        custom_avatar: avatar,
      };
      setCurrentUser(updatedMe);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(updatedMe));
      if (currentLedger?.id) {
        await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${currentLedger.id}`, JSON.stringify(updatedMe));
      }
    }

    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(updated));
    await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${currentLedger.id}`, JSON.stringify(updated));

    // 2. 雲端同步更新 (優先更新此帳本專屬的 custom_name，避免污染其他帳本稱謂)
    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      try {
        const { error: lmErr } = await supabase
          .from('ledger_members')
          .update({ custom_name: cleanName, custom_avatar: avatar })
          .eq('ledger_id', currentLedger.id)
          .eq('user_id', id);

        if (lmErr && lmErr.message?.includes('custom_name')) {
          await supabase
            .from('profiles')
            .update({ display_name: cleanName, avatar_url: avatar, updated_at: new Date().toISOString() })
            .eq('id', id);
        }
      } catch (err) {
        console.warn('雲端更新成員資料失敗:', err);
      }
    }

    return true;
  };

  // 刪除家庭成員 (僅在管理員模式下可操作，支援一鍵移轉帳目)
  const deleteMember = async (id: string, transferToId?: string): Promise<boolean> => {
    if (members.length <= 1) {
      safeAlert('無法刪除', '家庭至少需保留一位成員');
      return false;
    }

    if (!effectiveIsOwner) {
      safeAlert('權限不足', '只有在管理員模式下才能移除家庭成員');
      return false;
    }

    const targetMember = members.find(m => m.id === id);
    const isDeletingSelf = currentUser.id === id || (targetMember && currentUser.display_name === targetMember.display_name);
    if (isDeletingSelf) {
      safeAlert('無法刪除', '無法移除自己正在使用的身分，若要離開此帳本請使用「退出帳本」功能');
      return false;
    }

    // 管理員可自本公帳名冊中移除成員關係 (僅解除此帳本之 ledger_members 關聯，絕不抹除其全域 Profile 或 Google 帳號)

    // 檢查是否有「該成員實際付款」且金額大於 0 的紀錄
    const paidTxs = transactions.filter(t => t.paid_by === id);
    const paidTotal = paidTxs.reduce((sum, t) => sum + Number(t.amount || 0), 0);
    if (paidTotal > 0 && !transferToId) {
      safeAlert('無法刪除成員', `該成員尚有 ${paidTxs.length} 筆付款紀錄（合計 NT$ ${paidTotal.toLocaleString()}）。為確保帳目歷史準確，無法直接刪除。若要清理，請先將這些紀錄的付款人變更為其他成員。`);
      return false;
    }

    const finalTransferToId = transferToId || currentUser.id;

    // 先執行雲端移除（確認成功才更新本機狀態與快取，避免業務拒絕或斷網失敗時本機資料提前受損）
    if (isConfigured && currentLedger?.id && !isDemoLedgerId(currentLedger.id)) {
      const ledgerId = currentLedger.id;
      const cloudRes = await executeCloudRemoveMember({
        callRpc: async () =>
          supabase.rpc('secure_remove_member', {
            p_ledger_id: ledgerId,
            p_user_id: id,
            p_transfer_to_id: finalTransferToId,
            p_operator_id: currentUser?.id,
            p_admin_pin: undefined,
          }),
        runFallback: async () => {
          try {
            const { error: txCreatorErr } = await supabase
              .from('transactions')
              .update({ creator_id: finalTransferToId })
              .eq('ledger_id', ledgerId)
              .eq('creator_id', id);
            if (txCreatorErr) return { ok: false, error: txCreatorErr.message };

            const { error: txPaidByErr } = await supabase
              .from('transactions')
              .update({ paid_by: finalTransferToId })
              .eq('ledger_id', ledgerId)
              .eq('paid_by', id);
            if (txPaidByErr) return { ok: false, error: txPaidByErr.message };

            const { error: accountErr } = await supabase
              .from('payment_accounts')
              .update({ user_id: finalTransferToId })
              .eq('ledger_id', ledgerId)
              .eq('user_id', id);
            if (accountErr) return { ok: false, error: accountErr.message };

            const { error: recurringErr } = await supabase
              .from('recurring_rules')
              .update({ paid_by: finalTransferToId })
              .eq('ledger_id', ledgerId)
              .eq('paid_by', id);
            if (recurringErr) return { ok: false, error: recurringErr.message };

            const { error: memberErr } = await supabase
              .from('ledger_members')
              .delete()
              .eq('ledger_id', ledgerId)
              .eq('user_id', id);
            if (memberErr) return { ok: false, error: memberErr.message };

            const { error: deviceErr } = await supabase
              .from('member_devices')
              .delete()
              .eq('ledger_id', ledgerId)
              .eq('member_id', id);
            if (deviceErr) {
              console.warn('雲端清理成員裝置失敗:', deviceErr);
            }

            return { ok: true };
          } catch (err: any) {
            return { ok: false, error: err?.message || '雲端移除成員失敗，請稍後再試' };
          }
        },
      });

      if (!cloudRes.ok) {
        safeAlert('無法刪除成員', cloudRes.message || '雲端移除成員失敗，請稍後再試');
        return false;
      }
    }

    // 雲端確認成功（或離線／示範帳本）後，同步更新本機交易、卡片帳戶、週期帳單與成員名冊
    const cleanTxs = transactions.map(t => {
      let updated = { ...t };
      if (t.creator_id === id) updated.creator_id = finalTransferToId;
      if (t.paid_by === id) updated.paid_by = finalTransferToId;
      return updated;
    });
    setTransactions(cleanTxs);
    await saveTransactionsToStorage(cleanTxs);

    const cleanAccounts = (paymentAccounts || []).map(a =>
      a.ledger_id === currentLedger?.id && a.user_id === id
        ? { ...a, user_id: finalTransferToId }
        : a
    );
    setPaymentAccounts(cleanAccounts);
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.PAYMENT_ACCOUNTS), JSON.stringify(cleanAccounts));
    if (currentLedger?.id) {
      await AsyncStorage.setItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${currentLedger.id}`, JSON.stringify(cleanAccounts));
    }

    const cleanRules = (recurringRules || []).map(r =>
      r.ledger_id === currentLedger?.id && r.paid_by === id
        ? { ...r, paid_by: finalTransferToId }
        : r
    );
    setRecurringRules(cleanRules);
    if (currentLedger?.id) {
      await AsyncStorage.setItem(`${STORAGE_KEYS.RECURRING_RULES}_${currentLedger.id}`, JSON.stringify(cleanRules));
    }

    const updated = members.filter(m => m.id !== id);
    setMembers(updated);
    if (currentUser.id === id) {
      setCurrentUser(updated[0]);
    }
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(updated));
    if (currentLedger?.id) {
      await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${currentLedger.id}`, JSON.stringify(updated));
    }

    return true;
  };

  // 新增記帳分類 (僅管理員權限呼叫)
  const addCategory = async (data: {
    name: string;
    icon: string;
    color: string;
    type: CategoryType;
  }): Promise<boolean> => {
    try {
      const trimmedName = data.name.trim();
      if (!trimmedName) return false;

      const targetKey = normalizeCategoryKey(data.type, trimmedName);
      if (categories.some(c => normalizeCategoryKey(c.type, c.name) === targetKey)) {
        return false;
      }

      const newCatId = generateUUID();
      const newCat: Category = {
        id: newCatId,
        ledger_id: currentLedger.id,
        name: trimmedName,
        icon: data.icon.trim() || '📝',
        color: data.color || '#4F46E5',
        type: data.type,
        sort_order: categories.length + 1,
      };

      const prevCategories = categories;
      const updated = applyCategoriesList([...categories, newCat], currentLedger.id);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(updated));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(updated));

      if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
        const catPayload = {
          id: newCat.id,
          ledger_id: currentLedger.id,
          name: newCat.name,
          icon: newCat.icon,
          color: newCat.color,
          type: newCat.type,
          sort_order: newCat.sort_order,
        };
        const cloudRes = await executeCloudWrite({
          callRpc: () => supabase.rpc('secure_add_category', { p_category: catPayload }),
          runFallback: async () => {
            const { error } = await supabase.from('categories').insert(catPayload);
            if (error) return { ok: false, error: error.message };
            return { ok: true };
          },
          defaultErrorMessage: '雲端新增分類失敗',
        });
        if (!cloudRes.ok) {
          console.warn('雲端新增分類失敗:', cloudRes.message);
          applyCategoriesList(prevCategories, currentLedger.id);
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(prevCategories));
          await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(prevCategories));
          return false;
        }
      }
      return true;
    } catch (err) {
      console.error('新增分類發生異常:', err);
      return false;
    }
  };

  // 修改編輯記帳分類 (僅管理員權限呼叫)
  const updateCategory = async (
    id: string,
    data: {
      name?: string;
      icon?: string;
      color?: string;
      type?: CategoryType;
    }
  ): Promise<boolean> => {
    try {
      const prevCategories = categories;
      const prevTransactions = transactions;
      const updated = categories.map((c) =>
        c.id === id
          ? {
              ...c,
              ...data,
              name: data.name !== undefined ? data.name.trim() : c.name,
              icon: data.icon !== undefined ? data.icon.trim() : c.icon,
            }
          : c
      );
      setCategories(updated);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(updated));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(updated));

      // 同步更新當前交易中的 category 引用
      const targetCat = updated.find((c) => c.id === id);
      if (targetCat) {
        setTransactions((prev) =>
          prev.map((t) => (t.category_id === id ? { ...t, category: targetCat } : t))
        );
      }

      if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
        const updatePayload: any = {};
        if (data.name !== undefined) updatePayload.name = data.name.trim();
        if (data.icon !== undefined) updatePayload.icon = data.icon.trim();
        if (data.color !== undefined) updatePayload.color = data.color;
        if (data.type !== undefined) updatePayload.type = data.type;

        const cloudRes = await executeCloudWrite({
          callRpc: () =>
            supabase.rpc('secure_update_category', {
              p_cat_id: id,
              p_payload: updatePayload,
            }),
          runFallback: async () => {
            const { data: updRows, error } = await supabase
              .from('categories')
              .update(updatePayload)
              .eq('id', id)
              .select('id');
            if (error) return { ok: false, error: error.message };
            if (!updRows || updRows.length === 0) return { ok: false, error: '找不到可更新的分類' };
            return { ok: true };
          },
          defaultErrorMessage: '雲端更新分類失敗',
        });
        if (!cloudRes.ok) {
          console.warn('雲端更新分類失敗:', cloudRes.message);
          setCategories(prevCategories);
          setTransactions(prevTransactions);
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(prevCategories));
          await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(prevCategories));
          return false;
        }
      }
      return true;
    } catch (err) {
      console.error('更新分類發生異常:', err);
      return false;
    }
  };

  // 刪除記帳分類 (僅管理員權限呼叫)
  const deleteCategory = async (id: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const prevCategories = categories;
      const prevTransactions = transactions;
      const updated = categories.filter((c) => c.id !== id);
      setCategories(updated);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(updated));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(updated));

      // 更新現有交易中指向此分類的項目為 fallback 分類
      setTransactions((prev) =>
        prev.map((t) =>
          t.category_id === id
            ? {
                ...t,
                category: {
                  id,
                  name: '其他',
                  icon: '📝',
                  color: '#6B7280',
                  type: t.type === 'income' ? 'income' : 'expense',
                  sort_order: 99,
                },
              }
            : t
        )
      );

      if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
        const cloudRes = await executeCloudWrite({
          callRpc: () => supabase.rpc('secure_delete_category', { p_cat_id: id }),
          runFallback: async () => {
            const { data: delRows, error } = await supabase
              .from('categories')
              .delete()
              .eq('id', id)
              .select('id');
            if (error) return { ok: false, error: error.message };
            if (!delRows || delRows.length === 0) return { ok: false, error: '找不到可刪除的分類' };
            return { ok: true };
          },
          defaultErrorMessage: '刪除分類失敗',
        });
        if (!cloudRes.ok) {
          const errMsg = cloudRes.message || '刪除分類失敗';
          console.warn('雲端刪除分類失敗:', errMsg);
          setCategories(prevCategories);
          setTransactions(prevTransactions);
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(prevCategories));
          await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(prevCategories));
          return { success: false, error: errMsg };
        }
      }
      return { success: true };
    } catch (err: any) {
      console.error('刪除分類發生異常:', err);
      return { success: false, error: err.message || '刪除分類失敗' };
    }
  };

  return {
    addMember,
    updateMember,
    deleteMember,
    addCategory,
    updateCategory,
    deleteCategory,
  };
};
