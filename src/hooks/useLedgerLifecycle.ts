import React from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Category,
  CustomPaymentMethod,
  Ledger,
  PaymentAccount,
  Profile,
  RecurringRule,
  Transaction,
} from '../types/database';
import { InviteCodeOptions, InviteMeta } from '../context/ledgerContextTypes';
import {
  getScopedStorageKey,
  isCustomSupabaseBackend,
  supabase,
} from '../lib/supabase';
import {
  DEFAULT_CATEGORIES,
  STORAGE_KEYS,
  isValidUUID,
} from '../constants/ledgerDefaults';
import {
  SWEETHOME_ACCOUNTS,
  SWEETHOME_INVITE_CODE,
  SWEETHOME_LEDGER,
  SWEETHOME_LEDGER_ID,
  SWEETHOME_MEMBERS,
  isDemoLedgerId,
  sanitizeSweethomeMembers,
} from '../constants/sweethomeDemo';
import { DEFAULT_PAYMENT_METHODS } from '../lib/payment';
import { generateUUID } from '../lib/uuid';
import { generateRandomPin, hashPinForOffline } from '../lib/pinHash';
import { getDeviceId } from '../lib/device';
import {
  deduplicateMembers,
  mergeLedgerListSafely,
  safeAlert,
} from '../lib/ledgerUtils';
import { recordDemoTryoutSafely } from '../lib/demoAnalytics';
import {
  executeCloudWrite,
  shouldPreserveCloudMembershipOnLeave,
} from '../lib/cloudWritePolicy';

const scopedKey = (key: string): string => getScopedStorageKey(key);

export interface UseLedgerLifecycleParams {
  currentLedger: Ledger;
  setCurrentLedger: React.Dispatch<React.SetStateAction<Ledger>>;
  ledgers: Ledger[];
  setLedgers: React.Dispatch<React.SetStateAction<Ledger[]>>;
  currentUser: Profile;
  setCurrentUser: React.Dispatch<React.SetStateAction<Profile>>;
  members: Profile[];
  setMembers: React.Dispatch<React.SetStateAction<Profile[]>>;
  setMemberAliasMap: React.Dispatch<React.SetStateAction<Record<string, Profile>>>;
  categories: Category[];
  applyCategoriesList: (rows: Category[], ledgerId?: string | null) => Category[];
  setTransactions: React.Dispatch<React.SetStateAction<Transaction[]>>;
  transactionsRef: React.MutableRefObject<Transaction[]>;
  inMemoryLedgerTxCacheRef: React.MutableRefObject<Map<string, Transaction[]>>;
  setPaymentAccounts: React.Dispatch<React.SetStateAction<PaymentAccount[]>>;
  setPaymentMethods: React.Dispatch<React.SetStateAction<CustomPaymentMethod[]>>;
  setRecurringRules: React.Dispatch<React.SetStateAction<RecurringRule[]>>;
  setHasJoinedLedger: React.Dispatch<React.SetStateAction<boolean>>;
  setUnreadLedgerMap: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  inviteCode: string;
  setInviteCode: React.Dispatch<React.SetStateAction<string>>;
  setInviteMeta: React.Dispatch<React.SetStateAction<InviteMeta>>;
  pendingInviteCode: string | null;
  setPendingInviteCode: React.Dispatch<React.SetStateAction<string | null>>;
  isConfigured: boolean;
  isOwner: boolean;
  isAdminMode: boolean;
  setIsAdminMode: React.Dispatch<React.SetStateAction<boolean>>;
  userRole: 'owner' | 'admin' | 'member';
  setUserRole: React.Dispatch<React.SetStateAction<'owner' | 'admin' | 'member'>>;
  refreshPinStatus: (ledgerId?: string) => Promise<void>;
  loadLedgerData: (targetLedger: Ledger, authUserId: string, verifiedGoogleEmail?: string | null) => Promise<void>;
  setupRealtimeSubscription: (ledgerId: string) => void;
  getLatestCreatedAtForLedger: (txList: Transaction[], ledgerId: string) => string | undefined;
  touchLedgerLastVisited: (ledgerId?: string | null, candidateTimestamps?: Array<string | null | undefined>) => Promise<void>;
  processOfflineQueueRef: React.MutableRefObject<() => Promise<{ success: boolean; syncedCount: number; failedCount: number }>>;
  unclaimedAlertedLedgerIdRef: React.MutableRefObject<string | null>;
}

/**
 * 家庭帳本生命週期管理（建立／加入／預覽邀請碼／切換／退出／唯讀／門禁與邀請碼設定）
 */
export const useLedgerLifecycle = ({
  currentLedger,
  setCurrentLedger,
  ledgers,
  setLedgers,
  currentUser,
  setCurrentUser,
  members,
  setMembers,
  setMemberAliasMap,
  categories,
  applyCategoriesList,
  setTransactions,
  transactionsRef,
  inMemoryLedgerTxCacheRef,
  setPaymentAccounts,
  setPaymentMethods,
  setRecurringRules,
  setHasJoinedLedger,
  setUnreadLedgerMap,
  inviteCode,
  setInviteCode,
  setInviteMeta,
  pendingInviteCode,
  setPendingInviteCode,
  isConfigured,
  isOwner,
  isAdminMode,
  setIsAdminMode,
  userRole,
  setUserRole,
  refreshPinStatus,
  loadLedgerData,
  setupRealtimeSubscription,
  getLatestCreatedAtForLedger,
  touchLedgerLastVisited,
  processOfflineQueueRef,
  unclaimedAlertedLedgerIdRef,
}: UseLedgerLifecycleParams) => {
  // 建立新的家庭公帳 (Owner 發起，高效標準客戶端驗證秒開架構，並啟用單向雜湊安全碼)
  const createLedger = async (
    name: string = '幸福家庭帳本',
    creatorName?: string,
    avatar?: string,
    isReadOnly: boolean = false,
    initialAdminPin?: string
  ): Promise<string | void> => {
    try {
      let { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        const { data: anonData } = await supabase.auth.signInAnonymously();
        session = anonData?.session || null;
      }
      const authUserId = session?.user?.id;
      const newLedgerId = generateUUID();
      const newCode = 'FAM-' + Math.floor(1000 + Math.random() * 9000);
      const finalPin = (initialAdminPin || '').trim() || generateRandomPin(6);

      // 若有登入使用者，created_by 優先使用 authUserId 以符合 Supabase RLS (auth.uid() = created_by)
      const creatorProfileId = authUserId || generateUUID();
      const chosenName = creatorName?.trim() || '爸爸 (我)';
      const chosenAvatar = avatar || '👨';

      const isFromDemoUser = isDemoLedgerId(currentLedger?.id) || SWEETHOME_MEMBERS.some(sm => sm.id === currentUser?.id);
      const userGoogleEmail = (!isFromDemoUser ? currentUser?.auth_email : undefined) || (session?.user?.email && !session.user.email.endsWith('@family.local') ? session.user.email : null);

      const newLedger: Ledger = {
        id: newLedgerId,
        name: name.trim() || '幸福家庭帳本',
        description: isReadOnly ? '[READ_ONLY] 全家共享日常開銷帳本' : '全家共享日常開銷帳本',
        currency: 'TWD',
        created_by: creatorProfileId,
        created_at: new Date().toISOString(),
        is_read_only: isReadOnly,
        allow_new_members: true,
      };

      const catsToInsert = DEFAULT_CATEGORIES.map(c => ({
        id: generateUUID(),
        ledger_id: newLedger.id,
        name: c.name,
        icon: c.icon,
        color: c.color,
        type: c.type,
        sort_order: c.sort_order,
      }));

      if (isConfigured) {
        // 步驟 1：建立/更新 Profile (若此 Profile 已存在則不覆寫 display_name，避免污染其他帳本稱謂)
        const { data: existingProf } = await supabase
          .from('profiles')
          .select('id, display_name, is_locked')
          .eq('id', creatorProfileId)
          .maybeSingle();

        if (!existingProf) {
          const profilePayload: Record<string, any> = {
            id: creatorProfileId,
            display_name: chosenName,
            avatar_url: chosenAvatar,
          };
          if (userGoogleEmail) {
            profilePayload.auth_email = userGoogleEmail;
            profilePayload.auth_provider = 'google';
            profilePayload.is_locked = true;
          }
          await supabase.from('profiles').upsert(profilePayload, { onConflict: 'id' });
        } else if (userGoogleEmail && !existingProf.is_locked) {
          await supabase.from('profiles').update({
            auth_email: userGoogleEmail,
            auth_provider: 'google',
            is_locked: true,
          }).eq('id', creatorProfileId);
        }

        // 步驟 2：透過標準 Supabase 客戶端建立 Ledger 主檔（不再寫入明文 admin_pin）
        const { error: lErr } = await supabase.from('ledgers').insert({
          id: newLedger.id,
          name: newLedger.name,
          description: newLedger.description,
          currency: newLedger.currency,
          created_by: creatorProfileId,
          allow_new_members: true,
          is_read_only: isReadOnly,
        });

        if (lErr) {
          console.error('建立帳本雲端主檔失敗:', lErr);
          throw new Error('建立雲端帳本失敗: ' + (lErr.message || 'RLS 權限檢查不通過'));
        }

        // 步驟 3：並行寫入 Owner 成員（帶入此帳本專屬稱謂與頭像）、邀請碼與預設分類
        await Promise.all([
          supabase.from('ledger_members').insert({
            ledger_id: newLedger.id,
            user_id: creatorProfileId,
            role: 'owner',
            custom_name: chosenName,
            custom_avatar: chosenAvatar,
          }).then(res => {
            // 若雲端資料庫尚未遷移 custom_name 欄位，自動降級為標準 insert
            if (res.error && res.error.message?.includes('custom_name')) {
              return supabase.from('ledger_members').insert({
                ledger_id: newLedger.id,
                user_id: creatorProfileId,
                role: 'owner',
              });
            }
            return res;
          }),
          supabase.from('ledger_invites').insert({
            ledger_id: newLedger.id,
            invite_code: newCode,
            created_by: creatorProfileId,
            expires_at: new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString(),
            max_uses: null,
          }),
          supabase.from('categories').insert(catsToInsert),
        ]);

        // 步驟 3.1：建立管理員記錄後，透過安全 RPC 將應急安全碼單向雜湊寫入 ledger_secrets
        try {
          const { error: pinErr } = await supabase.rpc('secure_set_admin_pin', {
            p_ledger_id: newLedger.id,
            p_admin_pin: finalPin,
          });
          if (pinErr) {
            console.warn('雲端設定新建帳本安全碼失敗:', pinErr);
          }
        } catch (pinRpcErr) {
          console.warn('雲端設定新建帳本安全碼異常:', pinRpcErr);
        }
      }

      // 步驟 4：本地狀態與快取秒開初始化（0ms 極速切換，離線驗證改存單向 SHA-256 雜湊）
      setUserRole('owner');
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.USER_ROLE), 'owner');
      setInviteCode(newCode);
      setInviteMeta({
        expiresAt: new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString(),
        maxUses: null,
        usedCount: 0,
      });
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), newCode);
      const offlineHash = hashPinForOffline(newLedger.id, finalPin);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.ADMIN_PIN_HASH), offlineHash);
      await AsyncStorage.setItem(`${STORAGE_KEYS.ADMIN_PIN_HASH}_${newLedger.id}`, offlineHash);
      await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.ADMIN_PIN)).catch(() => {});
      await AsyncStorage.removeItem(`${STORAGE_KEYS.ADMIN_PIN}_${newLedger.id}`).catch(() => {});
      await refreshPinStatus(newLedger.id);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.HAS_JOINED), 'true');
      setHasJoinedLedger(true);
      await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_READ_ONLY}_${newLedger.id}`, String(isReadOnly));
      await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_ALLOW_NEW_MEMBERS}_${newLedger.id}`, 'true');

      // 關鍵：全新帳本明細、卡片帳戶與週期規則 100% 清零，並清除全域遺留快取
      setTransactions([]);
      inMemoryLedgerTxCacheRef.current.set(newLedger.id, []);
      await AsyncStorage.setItem(`${STORAGE_KEYS.TRANSACTIONS}_${newLedger.id}`, '[]');
      AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.TRANSACTIONS)).catch(() => {});

      setPaymentAccounts([]);
      await AsyncStorage.setItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${newLedger.id}`, '[]');
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.PAYMENT_ACCOUNTS), '[]');
      await AsyncStorage.setItem(`${STORAGE_KEYS.ACCOUNTS_INITIALIZED}_${newLedger.id}`, 'true');

      setRecurringRules([]);
      await AsyncStorage.setItem(`${STORAGE_KEYS.RECURRING_RULES}_${newLedger.id}`, '[]');
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.RECURRING_RULES), '[]');

      setPaymentMethods(DEFAULT_PAYMENT_METHODS);
      await AsyncStorage.setItem(`${STORAGE_KEYS.PAYMENT_METHODS}_${newLedger.id}`, JSON.stringify(DEFAULT_PAYMENT_METHODS));
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.PAYMENT_METHODS), JSON.stringify(DEFAULT_PAYMENT_METHODS));

      const cleanNewCats = applyCategoriesList(catsToInsert, newLedger.id);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(cleanNewCats));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${newLedger.id}`, JSON.stringify(cleanNewCats));

      const updatedMe: Profile = {
        id: creatorProfileId,
        display_name: chosenName,
        avatar_url: chosenAvatar,
        custom_name: chosenName,
        custom_avatar: chosenAvatar,
        role: 'owner',
        auth_email: userGoogleEmail || undefined,
        is_locked: Boolean(userGoogleEmail),
      };
      setCurrentUser(updatedMe);
      setMembers([updatedMe]);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(updatedMe));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${newLedger.id}`, JSON.stringify(updatedMe));
      await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${newLedger.id}`, JSON.stringify([updatedMe]));

      setCurrentLedger(newLedger);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(newLedger));

      const updatedLedgerItem = {
        ...newLedger,
        userRole: 'owner' as const,
        userDisplayName: chosenName,
        userAvatar: chosenAvatar,
      };

      setLedgers(prev => {
        const nextList = [
          updatedLedgerItem,
          ...(prev || []).filter(l => l.id !== newLedger.id),
        ];
        AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(nextList)).catch(() => {});
        return nextList;
      });

      // 背景接力建立 Realtime 訂閱，不阻擋介面響應
      setupRealtimeSubscription(newLedger.id);
      return newLedger.id;
    } catch (err: any) {
      console.warn('建立帳本失敗:', err);
      safeAlert('建立失敗', '建立帳本時發生錯誤: ' + (err.message || '請檢查網路連線'));
      throw err;
    }
  };

  // 切換指定帳本之唯讀鎖定保護模式 (防止意外異動與歷史歸檔)
  const toggleLedgerReadOnly = async (ledgerId: string, readOnly?: boolean): Promise<boolean> => {
    try {
      const target = ledgers.find(l => l.id === ledgerId) || (currentLedger.id === ledgerId ? currentLedger : null);
      if (!target) return false;
      const prevLedgers = ledgers;
      const prevCurrentLedger = currentLedger;
      const prevReadOnly = Boolean(target.is_read_only);
      const nextVal = readOnly !== undefined ? readOnly : !target.is_read_only;

      const updatedLedgers = ledgers.map(l => l.id === ledgerId ? { ...l, is_read_only: nextVal } : l);
      setLedgers(updatedLedgers);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(updatedLedgers));
      await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_READ_ONLY}_${ledgerId}`, String(nextVal));

      if (currentLedger.id === ledgerId) {
        const updatedCur = { ...currentLedger, is_read_only: nextVal };
        setCurrentLedger(updatedCur);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(updatedCur));
      }

      if (isConfigured && !isDemoLedgerId(ledgerId)) {
        const currentDesc = target.description || '';
        let newDesc = currentDesc;
        if (nextVal) {
          if (!newDesc.includes('[READ_ONLY]')) {
            newDesc = `[READ_ONLY] ${newDesc}`.trim();
          }
        } else {
          newDesc = newDesc.replace(/\[READ_ONLY\]\s*/g, '').trim();
        }
        const cloudRes = await executeCloudWrite({
          callRpc: () =>
            supabase.rpc('secure_update_ledger', {
              p_ledger_id: ledgerId,
              p_payload: { is_read_only: nextVal, description: newDesc },
              p_operator_id: currentUser?.id,
              p_admin_pin: undefined,
            }),
          runFallback: async () => {
            const { error } = await supabase
              .from('ledgers')
              .update({
                description: newDesc,
                is_read_only: nextVal,
                updated_at: new Date().toISOString(),
              })
              .eq('id', ledgerId);
            if (error) return { ok: false, error: error.message };
            return { ok: true };
          },
          defaultErrorMessage: '切換唯讀鎖定失敗，請稍後再試',
        });

        if (!cloudRes.ok) {
          setLedgers(prevLedgers);
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(prevLedgers));
          await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_READ_ONLY}_${ledgerId}`, String(prevReadOnly));
          if (prevCurrentLedger.id === ledgerId) {
            setCurrentLedger(prevCurrentLedger);
            await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(prevCurrentLedger));
          }
          safeAlert('設定失敗', cloudRes.message || '切換唯讀鎖定失敗');
          return false;
        }
      }
      return true;
    } catch (err) {
      console.error('toggleLedgerReadOnly 失敗:', err);
      return false;
    }
  };

  // 切換家庭門禁安全鎖 (僅限 Owner/Admin 操作，關閉時阻斷新成員加入)
  const updateAllowNewMembers = async (allowed: boolean, targetLedgerId?: string): Promise<{ success: boolean; message?: string }> => {
    try {
      const targetId = targetLedgerId || currentLedger.id;
      if (isDemoLedgerId(targetId)) {
        if (targetId === currentLedger.id) {
          const updated = { ...currentLedger, allow_new_members: allowed };
          setCurrentLedger(updated);
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(updated));
        }
        await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_ALLOW_NEW_MEMBERS}_${targetId}`, String(allowed));
        return { success: true };
      }

      if (isConfigured) {
        const cloudRes = await executeCloudWrite({
          callRpc: () =>
            supabase.rpc('secure_update_ledger', {
              p_ledger_id: targetId,
              p_payload: { allow_new_members: allowed },
              p_operator_id: currentUser?.id,
              p_admin_pin: undefined,
            }),
          runFallback: async () => {
            const { error } = await supabase
              .from('ledgers')
              .update({ allow_new_members: allowed, updated_at: new Date().toISOString() })
              .eq('id', targetId);
            if (error) return { ok: false, error: error.message };
            return { ok: true };
          },
          defaultErrorMessage: '切換家庭門禁失敗，請稍後再試',
        });

        if (!cloudRes.ok) {
          return { success: false, message: cloudRes.message || '切換家庭門禁失敗' };
        }
      }

      if (targetId === currentLedger.id) {
        const updated = { ...currentLedger, allow_new_members: allowed };
        setCurrentLedger(updated);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(updated));
      }
      setLedgers(prev => prev.map(l => (l.id === targetId ? { ...l, allow_new_members: allowed } : l)));
      await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_ALLOW_NEW_MEMBERS}_${targetId}`, String(allowed));
      return { success: true };
    } catch (err: any) {
      console.warn('切換家庭門禁安全鎖出錯:', err);
      return { success: false, message: err?.message || '操作失敗，請稍後重試' };
    }
  };

  // 修改家庭公帳名稱 (管理員專屬)
  const updateLedgerName = async (newName: string): Promise<boolean> => {
    const clean = newName.trim();
    if (!clean) {
      safeAlert('提示', '帳本名稱不能為空');
      return false;
    }
    const prevCurrentLedger = currentLedger;
    const prevLedgers = ledgers;
    const updatedLedger = { ...currentLedger, name: clean };
    setCurrentLedger(updatedLedger);
    setLedgers(prev => prev.map(l => (l.id === currentLedger.id ? { ...l, name: clean } : l)));
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(updatedLedger));

    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      const cloudRes = await executeCloudWrite({
        callRpc: () =>
          supabase.rpc('secure_update_ledger', {
            p_ledger_id: currentLedger.id,
            p_payload: { name: clean },
            p_operator_id: currentUser?.id,
            p_admin_pin: undefined,
          }),
        runFallback: async () => {
          const { error } = await supabase
            .from('ledgers')
            .update({ name: clean, updated_at: new Date().toISOString() })
            .eq('id', currentLedger.id);
          if (error) return { ok: false, error: error.message };
          return { ok: true };
        },
        defaultErrorMessage: '修改帳本名稱失敗，請稍後再試',
      });

      if (!cloudRes.ok) {
        setCurrentLedger(prevCurrentLedger);
        setLedgers(prevLedgers);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(prevCurrentLedger));
        safeAlert('修改失敗', cloudRes.message || '修改帳本名稱失敗');
        return false;
      }
    }
    return true;
  };

  // 透過邀請碼或專屬連結加入帳本 (家人加入或認領既有身分，支援管理員 PIN 碼驗證)
  const joinLedgerByCode = async (
    codeOrUrl: string,
    memberName?: string,
    avatar?: string,
    claimedMember?: Profile,
    adminPinInput?: string
  ): Promise<{ success: boolean; message?: string }> => {
    try {
      if (!codeOrUrl || !codeOrUrl.trim()) {
        return { success: false, message: '請輸入有效的邀請碼或邀請連結' };
      }

      let code = codeOrUrl.trim();
      let extractedJoinId = '';

      if (code.includes('http://') || code.includes('https://') || code.includes('?')) {
        try {
          const urlObj = new URL(code.startsWith('http') ? code : `https://dummy.com/${code}`);
          const pInvite = urlObj.searchParams.get('invite');
          const pJoin = urlObj.searchParams.get('join') || urlObj.searchParams.get('ledger');
          if (pInvite) code = pInvite.trim();
          if (pJoin) extractedJoinId = pJoin.trim();
        } catch {
          // ignore parsing error
        }
      }

      // 🎮 官方示範體驗帳本 (SWEETHOME)：100% 純本機沙盒加入，絕不觸碰雲端表單（自建雲端不啟用）
      if (
        code.toUpperCase() === SWEETHOME_INVITE_CODE ||
        isDemoLedgerId(code) ||
        isDemoLedgerId(extractedJoinId)
      ) {
        if (isCustomSupabaseBackend()) {
          return {
            success: false,
            message: '目前為自建私有雲端模式，未提供官方示範帳本，請輸入家庭邀請碼或建立新帳本。',
          };
        }
        const demoUser = claimedMember || SWEETHOME_MEMBERS[0];
        const demoRole: 'owner' | 'admin' | 'member' =
          demoUser.id === SWEETHOME_MEMBERS[0].id ? 'owner' : 'member';
        setCurrentUser(demoUser);
        setMembers(SWEETHOME_MEMBERS);
        setUserRole(demoRole);
        setInviteCode(SWEETHOME_INVITE_CODE);
        setPendingInviteCode(null);
        setHasJoinedLedger(true);
        // 示範沙盒僅寫入 SWEETHOME 專屬記憶快取，絕不覆寫真實帳本共用的全域 CURRENT_USER
        await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${SWEETHOME_LEDGER_ID}`, JSON.stringify(demoUser));
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.USER_ROLE), demoRole);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), SWEETHOME_INVITE_CODE);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.HAS_JOINED), 'true');
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(SWEETHOME_LEDGER));
        await loadLedgerData(SWEETHOME_LEDGER, demoUser.id);

        // 🎮 匿名訪客試玩打點統計（三層白名單嚴格排除智爸、家人與開發環境）
        recordDemoTryoutSafely({
          userEmail: currentUser?.email,
          authEmail: currentUser?.auth_email,
          currentLedgerId: currentLedger?.id,
          inAdminMode: Boolean(isAdminMode || isOwner),
        }).catch(() => {});

        return { success: true };
      }

      let { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        const { data: anonData } = await supabase.auth.signInAnonymously();
        session = anonData?.session || null;
      }
      const authUserId = session?.user?.id || generateUUID();

      let targetLedger: Ledger | null = null;
      let targetLedgerId = extractedJoinId;

      const targetRole = claimedMember?.role || undefined;
      const isClaimingAdmin = claimedMember?.role === 'owner' || claimedMember?.role === 'admin';

      // Google 電子鎖保護：若欲認領之成員已鎖定，禁止一般邀請碼直接冒名認領
      if (claimedMember?.is_locked) {
        if (!currentUser.auth_email || currentUser.auth_email.toLowerCase() !== (claimedMember.auth_email || '').toLowerCase()) {
          return {
            success: false,
            message: `「${claimedMember.display_name}」身分已受 Google 帳號鎖定保護，無法直接透過邀請碼認領。請在加入後使用「以 Google 帳號認領身分」！`
          };
        }
      }

      // 嚴格門禁防護：絕不允許未選身分且未填寫暱稱時，在背景自動以「家庭成員」假人新增成員
      if (!claimedMember && (!memberName || !memberName.trim() || memberName.trim() === '家庭成員')) {
        return {
          success: false,
          message: '請選擇您在家庭中的稱謂或輸入您的專屬暱稱，無法建立空白或匿名成員。',
        };
      }

      const initialDisplayName = claimedMember
        ? claimedMember.display_name
        : (memberName?.trim() || '新成員');
      const initialAvatar = claimedMember
        ? claimedMember.avatar_url
        : (avatar || '👤');

      if (isConfigured && authUserId) {
        // 先將當前裝置 Session 的 Profile 稱謂對齊 (無論是認領身分或新建暱稱，杜絕在資料庫以預設「家庭成員」被插入)
        await supabase.from('profiles').upsert({
          id: authUserId,
          display_name: initialDisplayName,
          avatar_url: initialAvatar,
          updated_at: new Date().toISOString(),
        });
      }

      // 1. 優先使用 SECURITY DEFINER 的 join_ledger_by_invite 函式以邀請碼加入 (自動驗證 PIN 與繞過 RLS 限制)
      if (code) {
        try {
          const { data: rpcRes } = await supabase.rpc('join_ledger_by_invite', {
            invite_code_input: code,
            claimed_role: targetRole,
            admin_pin_input: adminPinInput?.trim() || null,
          });

          if (rpcRes) {
            if (!rpcRes.success) {
              return { success: false, message: rpcRes.message || '加入帳本失敗' };
            }
            if (rpcRes.ledger_id) {
              targetLedgerId = rpcRes.ledger_id;
            }
          }
        } catch (rpcE) {
          console.warn('RPC 加入帳本嘗試失敗，改用備用邏輯:', rpcE);
        }
      }

      // 2. 獲取帳本實體
      if (isValidUUID(targetLedgerId)) {
        const { data: lData } = await supabase.from('ledgers').select('*').eq('id', targetLedgerId).maybeSingle();
        if (lData) targetLedger = lData as unknown as Ledger;
      }

      if (!targetLedger) {
        const { data: invRow } = await supabase
          .from('ledger_invites')
          .select('ledger_id, invite_code, ledgers(*)')
          .ilike('invite_code', code)
          .maybeSingle();

        if (invRow && invRow.ledgers) {
          targetLedger = invRow.ledgers as unknown as Ledger;
          targetLedgerId = targetLedger.id;
        }
      }

      if (!targetLedger && isValidUUID(code)) {
        const { data: lData } = await supabase.from('ledgers').select('*').eq('id', code).maybeSingle();
        if (lData) {
          targetLedger = lData as unknown as Ledger;
          targetLedgerId = lData.id;
        }
      }

      if (!targetLedger) {
        return { success: false, message: '找不到此邀請碼對應的帳本，請確認代碼是否正確！' };
      }

      const isCreator = targetLedger.created_by === authUserId;

      // 門禁安全鎖檢查：若帳本已關閉新成員加入，且呼叫者既非建立者也非現有成員，則阻斷加入
      if (targetLedger.allow_new_members === false) {
        let isExistingMember = false;
        if (isConfigured) {
          const { data: memCheck } = await supabase
            .from('ledger_members')
            .select('user_id')
            .eq('ledger_id', targetLedger.id)
            .eq('user_id', authUserId)
            .maybeSingle();
          if (memCheck) isExistingMember = true;

          // 跨裝置 Google 身分穿透辨識：若該裝置的 Google 綁定信箱已屬於該帳本成員（例如瑩媽），視為合法家庭成員放行
          if (!isExistingMember) {
            const checkEmail = (session?.user?.email && !session.user.email.endsWith('@family.local'))
              ? session.user.email
              : (currentUser.auth_email || currentUser.email || null);
            if (checkEmail) {
              const { data: boundInLedger } = await supabase
                .from('ledger_members')
                .select('user_id, profiles!inner(auth_email)')
                .eq('ledger_id', targetLedger.id)
                .ilike('profiles.auth_email', checkEmail);
              if (boundInLedger && boundInLedger.length > 0) {
                isExistingMember = true;
              }
            }
          }
        }
        if (!isCreator && !isExistingMember) {
          return {
            success: false,
            message: '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！',
          };
        }
      }

      // 若非原始建立者，但試圖認領管理員身分，改由雲端安全碼雜湊 RPC 核對（不再於前端比對明文）
      if (!isCreator && isClaimingAdmin) {
        const cleanInputPin = adminPinInput?.trim() || '';
        if (!cleanInputPin) {
          return {
            success: false,
            message: '請輸入管理員安全碼！若您是一般家庭成員，請直接點選其他家庭成員稱謂或建立新身分。',
          };
        }
        if (isConfigured && !isDemoLedgerId(targetLedger.id)) {
          const { data: verifyRes, error: verifyErr } = await supabase.rpc('verify_admin_pin', {
            p_ledger_id: targetLedger.id,
            p_pin: cleanInputPin,
          });
          if (verifyErr || !verifyRes?.verified) {
            return {
              success: false,
              message:
                verifyRes?.message ||
                '管理員安全 PIN 碼錯誤！若您是一般家庭成員，請直接點選其他家庭成員稱謂或建立新身分。',
            };
          }
        }
      }

      const assignedRole: 'owner' | 'admin' | 'member' = isCreator
        ? 'owner'
        : (isClaimingAdmin ? (claimedMember?.role === 'admin' ? 'admin' : 'owner') : 'member');

      const finalDisplayName = claimedMember
        ? claimedMember.display_name
        : (memberName?.trim() || (isCreator ? '爸爸 (我)' : '新成員'));
      const finalAvatar = claimedMember
        ? claimedMember.avatar_url
        : (avatar || (isCreator ? '👨' : '👩'));

      if (isConfigured) {
        // 1. 同步當前裝置 Session 在 profiles 中的稱謂與頭像 (無論新成員或認領，Profile 始終對齊真實稱謂，杜絕預設「家庭成員」殘留)
        await supabase.from('profiles').upsert({
          id: authUserId,
          display_name: finalDisplayName,
          avatar_url: finalAvatar,
          updated_at: new Date().toISOString(),
        });

        // 2. 寫入 ledger_members 表
        await supabase.from('ledger_members').upsert({
          ledger_id: targetLedger.id,
          user_id: authUserId,
          role: assignedRole,
        }, { onConflict: 'ledger_id,user_id' });
      }

      // 決定本機裝置上活躍的成員 Profile (若認領既有身分，本機身分即為該成員)
      const updatedMe: Profile = claimedMember ? {
        ...claimedMember,
        role: assignedRole,
      } : {
        id: authUserId,
        display_name: finalDisplayName,
        avatar_url: finalAvatar,
        role: assignedRole,
      };

      setCurrentUser(updatedMe);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(updatedMe));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${targetLedger.id}`, JSON.stringify(updatedMe));

      setUserRole(assignedRole);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.USER_ROLE), assignedRole);
      setInviteCode(code);
      setPendingInviteCode(null);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), code);

      const cleanedInputPin = adminPinInput?.trim();
      if (cleanedInputPin && (isCreator || isClaimingAdmin)) {
        const offlineHash = hashPinForOffline(targetLedger.id, cleanedInputPin);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.ADMIN_PIN_HASH), offlineHash);
        await AsyncStorage.setItem(`${STORAGE_KEYS.ADMIN_PIN_HASH}_${targetLedger.id}`, offlineHash);
      }
      await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.ADMIN_PIN)).catch(() => {});
      await AsyncStorage.removeItem(`${STORAGE_KEYS.ADMIN_PIN}_${targetLedger.id}`).catch(() => {});
      await refreshPinStatus(targetLedger.id);

      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.HAS_JOINED), 'true');
      setHasJoinedLedger(true);
      setLedgers(prev => {
        const nextList = mergeLedgerListSafely(prev, [
          { ...targetLedger, userRole: assignedRole, userDisplayName: finalDisplayName, userAvatar: finalAvatar },
        ]);
        const sorted = [
          nextList.find(l => l.id === targetLedger.id)!,
          ...nextList.filter(l => l.id !== targetLedger.id),
        ];
        AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(sorted)).catch(() => {});
        return sorted;
      });

      await loadLedgerData(targetLedger, authUserId);
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.history) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      return { success: true };
    } catch (err: any) {
      console.warn('加入帳本時出錯:', err);
      return { success: false, message: err.message || '加入帳本失敗，請稍後重試' };
    }
  };

  // 預覽邀請碼對應的帳本與既有成員名單（供認領身分使用）
  const previewInvite = async (
    codeOrUrl: string
  ): Promise<{
    success: boolean;
    ledgerId?: string;
    ledgerName?: string;
    members?: Profile[];
    message?: string;
    isGateLocked?: boolean;
  }> => {
    try {
      if (!codeOrUrl || !codeOrUrl.trim()) {
        return { success: false, message: '請輸入有效的邀請碼或邀請連結' };
      }

      let code = codeOrUrl.trim();
      let extractedJoinId = '';

      if (code.includes('http://') || code.includes('https://') || code.includes('?')) {
        try {
          const urlObj = new URL(code.startsWith('http') ? code : `https://dummy.com/${code}`);
          const pInvite = urlObj.searchParams.get('invite');
          const pJoin = urlObj.searchParams.get('join') || urlObj.searchParams.get('ledger');
          if (pInvite) code = pInvite.trim();
          if (pJoin) extractedJoinId = pJoin.trim();
        } catch {
          // ignore parsing error
        }
      }

      const lookupCode = code || extractedJoinId;

      // 🎮 官方示範體驗帳本 (SWEETHOME)：本機即刻預覽 4 位示範成員（自建雲端不啟用）
      if (
        lookupCode.toUpperCase() === SWEETHOME_INVITE_CODE ||
        isDemoLedgerId(lookupCode) ||
        isDemoLedgerId(extractedJoinId)
      ) {
        if (isCustomSupabaseBackend()) {
          return {
            success: false,
            message: '目前為自建私有雲端模式，未提供官方示範帳本。',
          };
        }
        return {
          success: true,
          ledgerId: SWEETHOME_LEDGER_ID,
          ledgerName: SWEETHOME_LEDGER.name,
          members: SWEETHOME_MEMBERS,
        };
      }

      // 1. 優先嘗試 RPC 獲取預覽 (SECURITY DEFINER 供訪客查詢成員與帳本名稱)
      if (isConfigured) {
        try {
          const { data: rpcRes, error: rpcErr } = await supabase.rpc('get_ledger_invite_preview', {
            invite_code_input: lookupCode,
          });

          if (!rpcErr && rpcRes && rpcRes.success) {
            const rawMems: Profile[] = (rpcRes.members || []).map((m: any) => ({
              id: m.id,
              display_name: m.display_name,
              avatar_url: m.avatar_url,
              role: m.role || 'member',
            }));
            return {
              success: true,
              ledgerId: rpcRes.ledger_id,
              ledgerName: rpcRes.ledger_name,
              members: deduplicateMembers(rawMems),
            };
          } else if (rpcRes && !rpcRes.success && (rpcRes.is_gate_locked || rpcRes.message?.includes('門禁') || rpcRes.message?.includes('關閉'))) {
            return {
              success: false,
              isGateLocked: true,
              message: rpcRes.message || '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！',
            };
          } else if (
            rpcRes &&
            !rpcRes.success &&
            (rpcRes.error === 'invite_expired' ||
              rpcRes.error === 'invite_max_uses_reached' ||
              rpcRes.error === 'invite_lookup_locked' ||
              rpcRes.is_expired ||
              rpcRes.is_max_uses_reached)
          ) {
            return {
              success: false,
              message: rpcRes.message || '此邀請碼已過期或已達使用次數上限，請聯繫帳本管理員重新產生',
            };
          }
        } catch (rpcErr) {
          console.warn('RPC 預覽邀請碼失敗，改用備用查詢:', rpcErr);
        }

        // 2. 備用查詢（若尚未在 Supabase 執行新 RPC 腳本）
        let targetLedgerId = extractedJoinId;
        let targetLedgerName = '';

        if (!targetLedgerId && lookupCode) {
          const { data: invRow } = await supabase
            .from('ledger_invites')
            .select('ledger_id, ledgers(id, name, created_by, allow_new_members)')
            .ilike('invite_code', lookupCode)
            .maybeSingle();

          if (invRow) {
            targetLedgerId = invRow.ledger_id;
            targetLedgerName = (invRow.ledgers as any)?.name || '';
            const ledgerMeta = invRow.ledgers as any;
            if (ledgerMeta && ledgerMeta.allow_new_members === false) {
              const { data: { session } } = await supabase.auth.getSession();
              const uid = session?.user?.id || currentUser.id;
              const isCreator = ledgerMeta.created_by === uid;
              const { data: existingMem } = await supabase
                .from('ledger_members')
                .select('user_id')
                .eq('ledger_id', targetLedgerId)
                .eq('user_id', uid)
                .maybeSingle();

              let isBoundFamilyMember = false;
              const checkEmail = (session?.user?.email && !session.user.email.endsWith('@family.local'))
                ? session.user.email
                : (currentUser.auth_email || currentUser.email || null);
              if (checkEmail && isConfigured) {
                try {
                  const { data: boundInLedger } = await supabase
                    .from('ledger_members')
                    .select('user_id, profiles!inner(auth_email)')
                    .eq('ledger_id', targetLedgerId)
                    .ilike('profiles.auth_email', checkEmail);
                  if (boundInLedger && boundInLedger.length > 0) {
                    isBoundFamilyMember = true;
                  }
                } catch {}
              }

              if (!isCreator && !existingMem && !isBoundFamilyMember) {
                return {
                  success: false,
                  isGateLocked: true,
                  message: '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！',
                };
              }
            }
          }
        }

        if (targetLedgerId) {
          if (!targetLedgerName) {
            const { data: lData } = await supabase
              .from('ledgers')
              .select('id, name, created_by, allow_new_members')
              .eq('id', targetLedgerId)
              .maybeSingle();
            if (lData) {
              targetLedgerName = lData.name;
              if (lData.allow_new_members === false) {
                const { data: { session } } = await supabase.auth.getSession();
                const uid = session?.user?.id || currentUser.id;
                const isCreator = lData.created_by === uid;
                const { data: existingMem } = await supabase
                  .from('ledger_members')
                  .select('user_id')
                  .eq('ledger_id', targetLedgerId)
                  .eq('user_id', uid)
                  .maybeSingle();

                let isBoundFamilyMember = false;
                const checkEmail = (session?.user?.email && !session.user.email.endsWith('@family.local'))
                  ? session.user.email
                  : (currentUser.auth_email || currentUser.email || null);
                if (checkEmail && isConfigured) {
                  try {
                    const { data: boundInLedger } = await supabase
                      .from('ledger_members')
                      .select('user_id, profiles!inner(auth_email)')
                      .eq('ledger_id', targetLedgerId)
                      .ilike('profiles.auth_email', checkEmail);
                    if (boundInLedger && boundInLedger.length > 0) {
                      isBoundFamilyMember = true;
                    }
                  } catch {}
                }

                if (!isCreator && !existingMem && !isBoundFamilyMember) {
                  return {
                    success: false,
                    isGateLocked: true,
                    message: '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！',
                  };
                }
              }
            }
          }

          const { data: memRows } = await supabase
            .from('ledger_members')
            .select('user_id, role, profiles(*)')
            .eq('ledger_id', targetLedgerId);

          const foundMembers: Profile[] = (memRows || [])
            .map((r: any) => {
              if (!r.profiles) return null;
              return {
                ...r.profiles,
                role: r.role || 'member',
              };
            })
            .filter(Boolean);

          return {
            success: true,
            ledgerId: targetLedgerId,
            ledgerName: targetLedgerName || '家庭共享帳本',
            members: deduplicateMembers(foundMembers),
          };
        }
      }

      return { success: false, message: '找不到此邀請碼對應的帳本或邀請已失效' };
    } catch (e: any) {
      return { success: false, message: e.message || '查詢邀請失敗' };
    }
  };

  // 重新產生邀請碼 (Owner 專屬，舊代碼作廢，支援可選效期與次數上限)
  const regenerateInviteCode = async (options?: InviteCodeOptions): Promise<string> => {
    const newCode = 'FAM-' + Math.floor(1000 + Math.random() * 9000);
    const expiresInDays = options?.expiresInDays === undefined ? 365 : options.expiresInDays;
    const maxUses = options?.maxUses === undefined ? null : options.maxUses;
    let resolvedExpiresAt: string | null =
      expiresInDays === null || expiresInDays <= 0
        ? null
        : new Date(Date.now() + expiresInDays * 24 * 3600 * 1000).toISOString();

    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id || currentUser.id;

      const cloudRes = await executeCloudWrite({
        callRpc: () =>
          supabase.rpc('secure_set_invite_code', {
            p_ledger_id: currentLedger.id,
            p_invite_code: newCode,
            p_operator_id: uid,
            p_admin_pin: undefined,
            p_expires_in_days: expiresInDays,
            p_max_uses: maxUses,
          }),
        runFallback: async () => {
          const { error: delErr } = await supabase
            .from('ledger_invites')
            .delete()
            .eq('ledger_id', currentLedger.id);
          if (delErr) return { ok: false, error: delErr.message };

          const { error: insErr } = await supabase.from('ledger_invites').insert({
            ledger_id: currentLedger.id,
            invite_code: newCode,
            created_by: uid,
            expires_at: resolvedExpiresAt,
            max_uses: maxUses,
            used_count: 0,
          });
          if (insErr) return { ok: false, error: insErr.message };
          return { ok: true };
        },
        defaultErrorMessage: '雲端更新邀請碼失敗，請稍後再試',
      });

      if (!cloudRes.ok) {
        safeAlert('產生邀請碼失敗', cloudRes.message || '雲端更新邀請碼失敗');
        return inviteCode;
      }

      if (cloudRes.data && 'expires_at' in cloudRes.data) {
        resolvedExpiresAt = cloudRes.data.expires_at ?? null;
      }
    }

    setInviteCode(newCode);
    setInviteMeta({
      expiresAt: resolvedExpiresAt,
      maxUses: maxUses && maxUses > 0 ? maxUses : null,
      usedCount: 0,
    });
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), newCode);
    return newCode;
  };

  // 自訂邀請碼 (Owner 專屬，支援設定有效期限與使用次數上限)
  const updateInviteCode = async (customCode: string, options?: InviteCodeOptions): Promise<boolean> => {
    const clean = customCode.trim().toUpperCase();
    if (clean.length < 3 || clean.length > 15) {
      safeAlert('邀請碼設定', '邀請碼長度需在 3 至 15 個字元之間');
      return false;
    }

    const expiresInDays = options?.expiresInDays === undefined ? 365 : options.expiresInDays;
    const maxUses = options?.maxUses === undefined ? null : options.maxUses;
    let resolvedExpiresAt: string | null =
      expiresInDays === null || expiresInDays <= 0
        ? null
        : new Date(Date.now() + expiresInDays * 24 * 3600 * 1000).toISOString();

    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const uid = session?.user?.id || currentUser.id;

        // 1. 優先嘗試零金鑰安全預存程序 secure_set_invite_code
        let rpcHandled = false;
        try {
          const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_set_invite_code', {
            p_ledger_id: currentLedger.id,
            p_invite_code: clean,
            p_operator_id: uid,
            p_admin_pin: undefined,
            p_expires_in_days: expiresInDays,
            p_max_uses: maxUses,
          });
          if (!rpcErr && rpcRes) {
            rpcHandled = true;
            if (rpcRes.success === false) {
              safeAlert('邀請碼設定', rpcRes.message || '此自訂代碼已被其他家庭使用，請換一個！');
              return false;
            }
            if ('expires_at' in rpcRes) {
              resolvedExpiresAt = rpcRes.expires_at ?? null;
            }
          }
        } catch {}

        if (!rpcHandled) {
          // 檢查此代碼是否已被「其他家庭」使用
          const { data: existing } = await supabase
            .from('ledger_invites')
            .select('id, ledger_id')
            .ilike('invite_code', clean)
            .maybeSingle();

          if (existing && existing.ledger_id !== currentLedger.id) {
            safeAlert('邀請碼設定', '此自訂代碼已被其他家庭使用，請換一個！');
            return false;
          }

          await supabase.from('ledger_invites').delete().eq('ledger_id', currentLedger.id);
          const { error } = await supabase.from('ledger_invites').insert({
            ledger_id: currentLedger.id,
            invite_code: clean,
            created_by: uid,
            expires_at: resolvedExpiresAt,
            max_uses: maxUses,
            used_count: 0,
          });
          if (error) {
            safeAlert('邀請碼設定', '此自訂代碼已被其他家庭使用，請換一個！');
            return false;
          }
        }
      } catch (e) {
        console.warn('自訂邀請碼時發生錯誤:', e);
        safeAlert('邀請碼設定', '變更邀請碼失敗，請稍後再試');
        return false;
      }
    }

    setInviteCode(clean);
    setInviteMeta({
      expiresAt: resolvedExpiresAt,
      maxUses: maxUses && maxUses > 0 ? maxUses : null,
      usedCount: 0,
    });
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), clean);
    return true;
  };

  // 自訂管理員安全 PIN 碼 (Owner 專屬)
  const getInviteLink = (): string => {
    let base = 'https://mattyu99.github.io/family-ledger/';
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
      base = window.location.origin + window.location.pathname;
    }
    if (currentLedger.id === SWEETHOME_LEDGER_ID || isDemoLedgerId(currentLedger.id)) {
      return `${base}?invite=${SWEETHOME_INVITE_CODE}`;
    }
    return `${base}?invite=${inviteCode}&join=${currentLedger.id}`;
  };

  // 確認切換至新邀請碼帳本
  const confirmPendingInvite = async (name?: string, avatar?: string, claimedMember?: Profile) => {
    if (pendingInviteCode) {
      const joinName = name || (currentUser.display_name !== '家庭成員' ? currentUser.display_name : '媽媽');
      const joinAvatar = avatar || currentUser.avatar_url || '👩';
      await joinLedgerByCode(pendingInviteCode, joinName, joinAvatar, claimedMember);
      setPendingInviteCode(null);
    }
  };

  // 取消切換
  const cancelPendingInvite = () => {
    setPendingInviteCode(null);
  };

  // 離開當前帳本 (回到冷啟動首頁，並從雲端解除成員綁定)
  const leaveCurrentLedger = async () => {
    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const myAuthId = session?.user?.id;
        const userIdsToRemove = Array.from(new Set([myAuthId, currentUser?.id].filter(Boolean) as string[]));
        const leaveGuard = shouldPreserveCloudMembershipOnLeave({
          ledgerCreatedBy: currentLedger.created_by,
          userIdsToRemove,
          members,
        });
        if (!leaveGuard.preserveCloudMembership && userIdsToRemove.length > 0) {
          await supabase
            .from('ledger_members')
            .delete()
            .eq('ledger_id', currentLedger.id)
            .in('user_id', userIdsToRemove);
        }
        // 清除此裝置在該帳本的註冊記錄
        const devId = await getDeviceId();
        await supabase
          .from('member_devices')
          .delete()
          .eq('ledger_id', currentLedger.id)
          .eq('device_id', devId);
      } catch (e) {
        console.warn('雲端退出帳本失敗:', e);
      }
    }

    // 清理此帳本的本地專屬身分與快取記錄
    await AsyncStorage.removeItem(`${STORAGE_KEYS.CURRENT_USER}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.MEMBERS}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.TRANSACTIONS}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.PAYMENT_METHODS}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.RECURRING_RULES}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.BUDGET}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.LAST_VISITED_PREFIX}${currentLedger.id}`);

    // 徹底清除全域交易與快取，避免殘留孤兒明細污染下一本帳本或重新加入時膨脹
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.TRANSACTIONS));
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.MEMBERS));
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.PAYMENT_ACCOUNTS));
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.ALIAS_MAP));
    inMemoryLedgerTxCacheRef.current.clear();
    setTransactions([]);
    setMembers([]);
    setPaymentAccounts([]);
    setMemberAliasMap({});

    // 重要：自帳本清單中移除當前帳本，避免切換清單殘留幽靈帳本
    setLedgers(prev => prev.filter(l => l.id !== currentLedger.id));

    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.HAS_JOINED), 'false');
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.LEDGER));
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.USER_ROLE));
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.INVITE_CODE));
    setUserRole('member');
    setIsAdminMode(false);
    unclaimedAlertedLedgerIdRef.current = null;
    setHasJoinedLedger(false);
  };

  // 依帳本 ID 直接在使用者已加入的帳本間無縫切換
  const switchLedgerById = async (targetLedgerId: string) => {
    try {
      // 離開當前帳本前先更新其最後造訪時間，避免停留期間已看過的新記帳在切走後又誤亮紅點
      if (currentLedger?.id && currentLedger.id !== targetLedgerId) {
        const latestCurCreatedAt = getLatestCreatedAtForLedger(transactionsRef.current || [], currentLedger.id);
        await touchLedgerLastVisited(
          currentLedger.id,
          latestCurCreatedAt ? [latestCurCreatedAt] : undefined
        );
      }
      setIsAdminMode(false);
      setRecurringRules(prev => prev.filter(r => r.ledger_id === targetLedgerId));
      setPaymentAccounts(prev => prev.filter(a => a.ledger_id === targetLedgerId));
      const { data: { session } } = await supabase.auth.getSession();
      const authUserId = session?.user?.id || (isDemoLedgerId(targetLedgerId) ? SWEETHOME_MEMBERS[0].id : undefined);
      if (!authUserId) return;

      // 優先從現有 ledgers 狀態中尋找目標帳本
      let targetLedger =
        targetLedgerId === SWEETHOME_LEDGER_ID
          ? SWEETHOME_LEDGER
          : ledgers.find(l => l.id === targetLedgerId);
      let targetRole = targetLedger?.userRole || 'member';

      if (!targetLedger && isConfigured && !isDemoLedgerId(targetLedgerId)) {
        const { data: lData } = await supabase
          .from('ledgers')
          .select('*')
          .eq('id', targetLedgerId)
          .maybeSingle();
        if (lData) {
          targetLedger = lData as unknown as Ledger;
        }
      }

      if (targetLedger) {
        const isCreator = targetLedger.created_by === authUserId || targetLedgerId === SWEETHOME_LEDGER_ID;
        if (isCreator) {
          targetRole = 'owner';
        } else if (isConfigured && !isDemoLedgerId(targetLedgerId)) {
          const { data: memberRow } = await supabase
            .from('ledger_members')
            .select('role')
            .eq('ledger_id', targetLedgerId)
            .eq('user_id', authUserId)
            .maybeSingle();
          if (memberRow?.role) targetRole = memberRow.role as any;
        }

        const validRole: 'owner' | 'admin' | 'member' =
          (targetRole === 'owner' || targetRole === 'admin') ? targetRole : 'member';
        setUserRole(validRole);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.USER_ROLE), validRole);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(targetLedger));

        // 關鍵防閃爍機制：切換前立即預載目標帳本之專屬使用者身分與成員快取
        // 確保 currentLedger 與 currentUser 同步切換，絕不殘留上一本帳本之稱謂 (避免「倉鼠」短暫閃爍為「智爸」)
        let targetUser: Profile | null = null;
        try {
          const savedUserStr = await AsyncStorage.getItem(`${STORAGE_KEYS.CURRENT_USER}_${targetLedgerId}`);
          if (savedUserStr) {
            targetUser = JSON.parse(savedUserStr);
          }
        } catch {}

        if (targetUser && targetUser.display_name) {
          setCurrentUser(targetUser);
        } else if (targetLedgerId === SWEETHOME_LEDGER_ID) {
          setCurrentUser(SWEETHOME_MEMBERS[0]);
        } else if (targetLedger?.userDisplayName) {
          setCurrentUser(prev => ({
            ...prev,
            display_name: targetLedger!.userDisplayName!,
            avatar_url: targetLedger!.userAvatar || prev.avatar_url,
            role: validRole,
          }));
        }

        try {
          const savedMembersStr = await AsyncStorage.getItem(`${STORAGE_KEYS.MEMBERS}_${targetLedgerId}`);
          if (savedMembersStr) {
            const parsedMems = JSON.parse(savedMembersStr);
            if (Array.isArray(parsedMems) && parsedMems.length > 0) {
              if (isDemoLedgerId(targetLedgerId)) {
                const sanitizedDemoMembers = sanitizeSweethomeMembers(parsedMems);
                setMembers(sanitizedDemoMembers);
                if (
                  parsedMems.length !== SWEETHOME_MEMBERS.length ||
                  parsedMems.some((m: any) => !m || !SWEETHOME_MEMBERS.some(sm => sm.id === m.id))
                ) {
                  AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${targetLedgerId}`, JSON.stringify(sanitizedDemoMembers)).catch(() => {});
                  AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(sanitizedDemoMembers)).catch(() => {});
                }
              } else {
                setMembers(parsedMems);
              }
            }
          } else if (isDemoLedgerId(targetLedgerId)) {
            setMembers(SWEETHOME_MEMBERS);
          }
        } catch {}

        try {
          const savedAccountsStr = await AsyncStorage.getItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${targetLedgerId}`);
          if (savedAccountsStr) {
            const parsedAccs = JSON.parse(savedAccountsStr);
            const matchingAccs = Array.isArray(parsedAccs) ? parsedAccs.filter(a => a && a.ledger_id === targetLedgerId) : [];
            if (matchingAccs.length > 0) {
              setPaymentAccounts(matchingAccs);
            } else if (targetLedgerId === SWEETHOME_LEDGER_ID) {
              setPaymentAccounts(SWEETHOME_ACCOUNTS);
            } else {
              setPaymentAccounts([]);
            }
          } else if (targetLedgerId === SWEETHOME_LEDGER_ID) {
            setPaymentAccounts(SWEETHOME_ACCOUNTS);
          } else {
            setPaymentAccounts([]);
          }
        } catch {}

        await loadLedgerData(targetLedger, authUserId);
        processOfflineQueueRef.current().catch(() => {});
      }
    } catch (e) {
      console.warn('切換帳本失敗:', e);
    }
  };

  // 退出指定帳本（從雲端 ledger_members 徹底刪除關係）
  const leaveLedgerById = async (targetLedgerId: string) => {
    try {
      let authUserId: string | undefined;
      if (isConfigured && !isDemoLedgerId(targetLedgerId)) {
        const { data: { session } } = await supabase.auth.getSession();
        authUserId = session?.user?.id;
        const userIdsToRemove = Array.from(new Set([authUserId, currentUser?.id].filter(Boolean) as string[]));
        const targetLedgerMeta =
          ledgers.find(l => l.id === targetLedgerId) ||
          (currentLedger.id === targetLedgerId ? currentLedger : undefined);
        const leaveGuard = shouldPreserveCloudMembershipOnLeave({
          ledgerCreatedBy: targetLedgerMeta?.created_by,
          userIdsToRemove,
          members: targetLedgerId === currentLedger.id ? members : [],
        });
        if (!leaveGuard.preserveCloudMembership && userIdsToRemove.length > 0) {
          await supabase
            .from('ledger_members')
            .delete()
            .eq('ledger_id', targetLedgerId)
            .in('user_id', userIdsToRemove);
        }

        const devId = await getDeviceId();
        await supabase
          .from('member_devices')
          .delete()
          .eq('ledger_id', targetLedgerId)
          .eq('device_id', devId);
      }

      await AsyncStorage.removeItem(`${STORAGE_KEYS.CURRENT_USER}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.MEMBERS}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.TRANSACTIONS}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.PAYMENT_METHODS}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.RECURRING_RULES}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.BUDGET}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.LAST_VISITED_PREFIX}${targetLedgerId}`);
      inMemoryLedgerTxCacheRef.current.delete(targetLedgerId);
      setUnreadLedgerMap(prev => {
        if (!prev[targetLedgerId]) return prev;
        const next = { ...prev };
        delete next[targetLedgerId];
        return next;
      });

      const remainingLedgers = ledgers.filter(l => l.id !== targetLedgerId);
      setLedgers(remainingLedgers);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(remainingLedgers));

      // 若退出的是目前正在使用的帳本，自動切換至其他已加入帳本或返回首頁
      if (currentLedger.id === targetLedgerId) {
        if (remainingLedgers.length > 0 && authUserId) {
          const nextLedger = remainingLedgers[0];
          await switchLedgerById(nextLedger.id);
        } else {
          await leaveCurrentLedger();
        }
      }
    } catch (err) {
      console.warn('退出特定帳本失敗:', err);
    }
  };

  return {
    createLedger,
    toggleLedgerReadOnly,
    updateAllowNewMembers,
    updateLedgerName,
    joinLedgerByCode,
    previewInvite,
    regenerateInviteCode,
    updateInviteCode,
    getInviteLink,
    confirmPendingInvite,
    cancelPendingInvite,
    leaveCurrentLedger,
    switchLedgerById,
    leaveLedgerById,
  };
};
