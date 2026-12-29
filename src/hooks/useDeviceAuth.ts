import React, { useState, useCallback, useEffect } from 'react';
import { Platform, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Profile, MemberDevice, Ledger } from '../types/database';
import { getDeviceId, getDeviceName, getDevicePlatform } from '../lib/device';
import { getExpoPushTokenSafely } from '../lib/pushDispatcher';
import { APP_FULL_VERSION } from '../constants/version';
import { safeAlert, isRealAuthEmail } from '../lib/ledgerUtils';
import { STORAGE_KEYS } from '../constants/ledgerDefaults';
import { isDemoLedgerId, SWEETHOME_MEMBERS } from '../constants/sweethomeDemo';
import { checkBiometricsCapability, authenticateWithBiometrics } from '../lib/biometrics';
import { hashPinForOffline, verifyOfflinePinHash } from '../lib/pinHash';
import { getSupabaseUrl, getSupabaseAnonKey, getScopedStorageKey } from '../lib/supabase';
// supabaseAdmin removed for zero-token architecture

export interface UseDeviceAuthProps {
  currentLedger: Ledger;
  setCurrentLedger: React.Dispatch<React.SetStateAction<Ledger>>;
  currentUser: Profile;
  setCurrentUser: (user: Profile) => void;
  members: Profile[];
  setMembers: React.Dispatch<React.SetStateAction<Profile[]>>;
  setLedgers: React.Dispatch<React.SetStateAction<Ledger[]>>;
  isConfigured: boolean;
  supabase: any;
  triggerLiveToast: (toast: any) => void;
  initLedger: () => Promise<void>;
  refreshLedger: () => Promise<void>;
}

export function useDeviceAuth({
  currentLedger,
  setCurrentLedger,
  currentUser,
  setCurrentUser,
  members,
  setMembers,
  setLedgers,
  isConfigured,
  supabase,
  triggerLiveToast,
  initLedger,
  refreshLedger,
}: UseDeviceAuthProps) {
  const [memberDevices, setMemberDevices] = useState<MemberDevice[]>([]);
  const [currentDeviceId, setCurrentDeviceId] = useState<string>('');
  const [isDeviceBound, setIsDeviceBound] = useState<boolean>(false);
  const [userRole, setUserRole] = useState<'owner' | 'admin' | 'member'>('owner');
  const [adminPin, setAdminPin] = useState<string>('');
  const [pinStatus, setPinStatus] = useState<{ isDefaultPin: boolean; pinLength: number }>({
    isDefaultPin: false,
    pinLength: 4,
  });
  const [isAdminMode, setIsAdminMode] = useState<boolean>(false);
  const [previewMember, setPreviewMember] = useState<Profile | null>(null);
  const [isGoogleAuthenticated, setIsGoogleAuthenticated] = useState<boolean>(false);
  const [googleUserEmail, setGoogleUserEmail] = useState<string | null>(null);

  const isPreviewMode = Boolean(previewMember);
  const effectiveCurrentUser = previewMember || currentUser;
  const isOwner = userRole === 'owner' || userRole === 'admin';
  const effectiveIsAdminMode = isPreviewMode ? false : isAdminMode;
  const effectiveIsOwner = isPreviewMode ? false : (isOwner && isAdminMode);
  const effectiveRealIsOwner = isPreviewMode ? false : isOwner;
  const effectiveUserRole: 'owner' | 'admin' | 'member' = isPreviewMode ? 'member' : userRole;
  const isCurrentUserLocked = Boolean(currentUser?.is_locked);

  const startMemberPreview = useCallback((member: Profile) => {
    if (!member || member.id === currentUser.id) return;
    setPreviewMember(member);
  }, [currentUser.id]);

  const exitMemberPreview = useCallback(() => {
    setPreviewMember(null);
  }, []);

  // 安全同步取得帳本 PIN 碼設定狀態（僅取得是否為預設碼與長度，不回傳明文或雜湊）
  const refreshPinStatus = useCallback(async (targetLedgerId?: string): Promise<void> => {
    const ledgerId = targetLedgerId || currentLedger?.id;
    if (!ledgerId) return;

    if (isDemoLedgerId(ledgerId)) {
      setPinStatus({ isDefaultPin: true, pinLength: 4 });
      return;
    }

    if (!isConfigured) {
      const scopedHash = await AsyncStorage.getItem(getScopedStorageKey(`${STORAGE_KEYS.ADMIN_PIN_HASH}_${ledgerId}`));
      const storedHash = scopedHash || (await AsyncStorage.getItem(getScopedStorageKey(STORAGE_KEYS.ADMIN_PIN_HASH)));
      setPinStatus({
        isDefaultPin: storedHash ? verifyOfflinePinHash(ledgerId, '8888', storedHash) : false,
        pinLength: storedHash ? 6 : 4,
      });
      return;
    }

    try {
      const { data: statusRes, error: statusErr } = await supabase.rpc('get_ledger_pin_status', {
        p_ledger_id: ledgerId,
      });
      if (!statusErr && statusRes && statusRes.success) {
        setPinStatus({
          isDefaultPin: Boolean(statusRes.is_default_pin),
          pinLength: Number(statusRes.pin_length) || 4,
        });
      }
    } catch (err) {
      console.warn('查詢安全碼狀態異常:', err);
    }
  }, [currentLedger?.id, isConfigured, supabase]);

  // 雲端優先驗證管理員安全 PIN 碼（透過 verify_admin_pin RPC 驗證 bcrypt 雜湊，離線時降級單向加鹽 SHA-256 雜湊比對）
  const verifyAdminPin = useCallback(async (inputPin: string, targetLedgerId?: string): Promise<boolean> => {
    const clean = (inputPin || '').trim();
    if (!clean) return false;

    const ledgerId = targetLedgerId || currentLedger?.id;
    const isDemo = isDemoLedgerId(ledgerId);
    if (isDemo) {
      return clean === '8888';
    }

    if (isConfigured && ledgerId) {
      try {
        const { data: rpcRes, error: rpcErr } = await supabase.rpc('verify_admin_pin', {
          p_ledger_id: ledgerId,
          p_pin: clean,
        });
        if (!rpcErr && rpcRes && rpcRes.success === true && typeof rpcRes.verified === 'boolean') {
          if (rpcRes.verified) {
            const offlineHash = hashPinForOffline(ledgerId, clean);
            await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.ADMIN_PIN_HASH), offlineHash).catch(() => {});
            await AsyncStorage.setItem(getScopedStorageKey(`${STORAGE_KEYS.ADMIN_PIN_HASH}_${ledgerId}`), offlineHash).catch(() => {});
            await AsyncStorage.removeItem(getScopedStorageKey(STORAGE_KEYS.ADMIN_PIN)).catch(() => {});
            await AsyncStorage.removeItem(getScopedStorageKey(`${STORAGE_KEYS.ADMIN_PIN}_${ledgerId}`)).catch(() => {});
            setPinStatus({ isDefaultPin: clean === '8888', pinLength: clean.length });
            return true;
          }
          // 伺服器已明確回應驗證失敗，嚴禁退回本機離線比對
          return false;
        }
        if (!rpcErr && rpcRes && rpcRes.locked) {
          safeAlert('安全碼已鎖定', rpcRes.message || '安全碼錯誤次數過多，請 15 分鐘後再試');
          return false;
        }
      } catch (err) {
        console.warn('雲端驗證管理員 PIN 碼異常，降級離線雜湊比對:', err);
      }
    }

    if (ledgerId) {
      const scopedHash = await AsyncStorage.getItem(getScopedStorageKey(`${STORAGE_KEYS.ADMIN_PIN_HASH}_${ledgerId}`));
      const fallbackHash = scopedHash || (await AsyncStorage.getItem(getScopedStorageKey(STORAGE_KEYS.ADMIN_PIN_HASH)));
      return verifyOfflinePinHash(ledgerId, clean, fallbackHash);
    }
    return false;
  }, [currentLedger?.id, isConfigured, supabase]);

  const enableAdminMode = useCallback(async (inputPin: string): Promise<{ success: boolean; message?: string }> => {
    const clean = (inputPin || '').trim();
    const ok = await verifyAdminPin(clean);
    if (!ok) {
      return { success: false, message: '管理員安全 PIN 碼錯誤，請重新輸入！' };
    }
    setIsAdminMode(true);
    return { success: true };
  }, [verifyAdminPin]);

  // 🛡️ 現代化生物辨識管理員提權：僅限雲端核准之管理員，經指紋/Face ID 本人驗證後秒開特權
  const enableAdminModeWithBiometrics = useCallback(async (customPrompt?: string): Promise<{ success: boolean; fallbackToPin?: boolean; message?: string }> => {
    // 1. 嚴格權限檢查：當前成員是否在該帳本名冊中具備管理員資格
    if (!isOwner) {
      return {
        success: false,
        message: '您在此帳本為一般家庭成員，無管理員特權。\n若需調整權限，請由帳本建立者在成員設定中為您開啟。',
      };
    }

    // 2. 檢測裝置硬體與生物辨識/鎖屏狀態（若不支援硬體或未錄入，提供安全碼降級備援）
    const cap = await checkBiometricsCapability();
    if (!cap.isSupported) {
      return {
        success: false,
        fallbackToPin: true,
        message: '本裝置未配備生物辨識硬體，已為您切換為應急安全碼驗證！',
      };
    }

    if (!cap.isEnrolled) {
      return {
        success: false,
        fallbackToPin: true,
        message: '您的手機尚未設定螢幕鎖定或生物辨識，請使用帳本應急安全碼驗證！',
      };
    }

    // 3. 喚起生物辨識或手機鎖屏密碼驗證
    const res = await authenticateWithBiometrics(
      customPrompt || `請驗證 ${cap.biometryType} 以啟用家庭公帳管理員模式`,
      '使用手機鎖屏密碼驗證'
    );

    if (res.success) {
      setIsAdminMode(true);
      return { success: true };
    }

    return {
      success: false,
      message: res.error || '身分驗證未通過，無法啟用管理員模式',
    };
  }, [isOwner]);

  const disableAdminMode = useCallback(() => {
    setIsAdminMode(false);
  }, []);

  // 🛡️ 現代化就地即時授權輔助函式（Just-In-Time Authorization）
  // 處於 10 分鐘寬限期內直接放行；未解鎖則喚起生物辨識提權
  const requireAdminAuth = useCallback(async (actionDesc?: string, onFallbackToPin?: () => void): Promise<boolean> => {
    if (isPreviewMode) {
      safeAlert('預覽模式中', '目前正在預覽其他成員視角，請先點擊上方「✕ 結束」恢復管理員身分後再操作。');
      return false;
    }
    if (isAdminMode) {
      return true;
    }
    if (!isOwner) {
      safeAlert('權限不足', '此操作涉及全家設定，僅限家庭帳本管理員執行。');
      return false;
    }
    const prompt = actionDesc ? `請驗證身分以${actionDesc}` : '請驗證身分以授權管理全家項目';
    const res = await enableAdminModeWithBiometrics(prompt);
    if (res.success) {
      return true;
    }
    if (res.fallbackToPin) {
      if (onFallbackToPin) {
        onFallbackToPin();
      } else {
        safeAlert('需驗證安全碼', res.message || '請使用帳本應急安全碼驗證');
      }
    } else if (res.message) {
      safeAlert('身分驗證未通過', res.message);
    }
    return false;
  }, [isPreviewMode, isAdminMode, isOwner, enableAdminModeWithBiometrics]);

  // 🛡️ 管理員授權逾期自動降級機制（10 分鐘操作寬限期）
  // 僅以純計時器計算操作寬限，絕不因跳出 App (如選取備份檔/發票 CSV) 而誤殺降級
  useEffect(() => {
    if (!isAdminMode) return;

    const timeoutId = setTimeout(() => {
      setIsAdminMode(false);
      triggerLiveToast?.({
        title: '🔒 管理員授權已到期',
        message: '已自動安全鎖回日常成員模式',
        createdAt: Date.now(),
      });
    }, 10 * 60 * 1000);

    return () => {
      clearTimeout(timeoutId);
    };
  }, [isAdminMode, triggerLiveToast]);

  const updateAdminPin = useCallback(async (newPin: string): Promise<boolean> => {
    const clean = newPin.trim();
    if (!clean || clean.length < 4 || clean.length > 8) {
      safeAlert('PIN 碼格式錯誤', '管理員安全碼長度需在 4 至 8 碼之間');
      return false;
    }
    if (isDemoLedgerId(currentLedger?.id)) {
      safeAlert('無法修改', '示範帳本受唯讀保護，不支援修改安全碼');
      return false;
    }
    if (isConfigured && currentLedger?.id) {
      try {
        const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_set_admin_pin', {
          p_ledger_id: currentLedger.id,
          p_admin_pin: clean,
        });
        if (rpcErr || (rpcRes && rpcRes.success === false)) {
          safeAlert('雲端更新失敗', rpcRes?.message || rpcErr?.message || '只有帳本管理員才能修改管理員安全 PIN 碼');
          return false;
        }
      } catch (err) {
        console.warn('雲端更新管理員 PIN 碼失敗:', err);
        safeAlert('雲端更新失敗', '請確認網路連線後再試一次');
        return false;
      }
    }

    const targetId = currentLedger?.id || 'local';
    const offlineHash = hashPinForOffline(targetId, clean);
    await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.ADMIN_PIN_HASH), offlineHash);
    if (currentLedger?.id) {
      await AsyncStorage.setItem(getScopedStorageKey(`${STORAGE_KEYS.ADMIN_PIN_HASH}_${currentLedger.id}`), offlineHash);
      await AsyncStorage.removeItem(getScopedStorageKey(`${STORAGE_KEYS.ADMIN_PIN}_${currentLedger.id}`)).catch(() => {});
    }
    await AsyncStorage.removeItem(getScopedStorageKey(STORAGE_KEYS.ADMIN_PIN)).catch(() => {});
    setAdminPin('');
    setPinStatus({ isDefaultPin: clean === '8888', pinLength: clean.length });
    return true;
  }, [currentLedger?.id, isConfigured, supabase]);

  // 雙軌韌性拉取雲端成員裝置清單：若當前 Session JWT 因跨裝置 UUID 差異受 RLS 限制回傳 0~1 筆，自動啟用 anon 權杖穿透拉取完整家庭設備名冊
  const fetchCloudDevicesWithFallback = useCallback(async (lId: string): Promise<MemberDevice[] | null> => {
    if (!isConfigured || !lId || isDemoLedgerId(lId)) return null;
    let clientRows: MemberDevice[] | null = null;
    let anonRows: MemberDevice[] | null = null;

    try {
      const { data, error } = await supabase
        .from('member_devices')
        .select('*')
        .eq('ledger_id', lId)
        .order('last_active_at', { ascending: false });
      if (!error && Array.isArray(data)) {
        clientRows = data as MemberDevice[];
      }
    } catch (e) {
      console.warn('客戶端讀取成員裝置清單異常:', e);
    }

    if (!clientRows || clientRows.length <= 1) {
      try {
        const anonKey = getSupabaseAnonKey();
        const res = await fetch(
          `${getSupabaseUrl()}/rest/v1/member_devices?ledger_id=eq.${encodeURIComponent(lId)}&select=*&order=last_active_at.desc`,
          {
            headers: {
              apikey: anonKey,
              Authorization: `Bearer ${anonKey}`,
            },
          }
        );
        if (res.ok) {
          const d = await res.json();
          if (Array.isArray(d)) {
            anonRows = d as MemberDevice[];
          }
        }
      } catch (fallbackErr) {
        console.warn('穿透拉取成員裝置清單失敗:', fallbackErr);
      }
    }

    if (!clientRows && !anonRows) return null;

    const mergedMap = new Map<string, MemberDevice>();
    for (const row of [...(anonRows || []), ...(clientRows || [])]) {
      if (!row || !row.device_id) continue;
      if (row.ledger_id && row.ledger_id !== lId) continue;
      const existing = mergedMap.get(row.device_id);
      if (!existing) {
        mergedMap.set(row.device_id, row);
      } else {
        const tNew = row.last_active_at ? new Date(row.last_active_at).getTime() : 0;
        const tOld = existing.last_active_at ? new Date(existing.last_active_at).getTime() : 0;
        if (tNew >= tOld) {
          mergedMap.set(row.device_id, row);
        }
      }
    }

    return Array.from(mergedMap.values()).sort((a, b) => {
      const tA = a.last_active_at ? new Date(a.last_active_at).getTime() : 0;
      const tB = b.last_active_at ? new Date(b.last_active_at).getTime() : 0;
      return tB - tA;
    });
  }, [isConfigured, supabase]);

  const fetchMemberDevices = useCallback(async (targetLedgerId?: string, activeMemberId?: string) => {
    const lId = targetLedgerId || currentLedger.id;
    if (!lId || isDemoLedgerId(lId)) return;

    const devId = await getDeviceId();
    setCurrentDeviceId(devId);
    const devName = getDeviceName();
    const platform = getDevicePlatform();

    // 本機裝置 (devId) 永遠只歸屬於目前本機操作者的身分，絕不可因點開查看其他成員視窗而將本機掛到他人名下
    let myMemberId = (activeMemberId && activeMemberId !== 'user-me')
      ? activeMemberId
      : (effectiveCurrentUser?.id && effectiveCurrentUser.id !== 'user-me' ? effectiveCurrentUser.id : currentUser.id);

    if (!myMemberId || myMemberId === 'user-me') {
      try {
        const savedUserStr = await AsyncStorage.getItem(`${STORAGE_KEYS.CURRENT_USER}_${lId}`);
        if (savedUserStr) {
          const parsedUser = JSON.parse(savedUserStr);
          if (parsedUser?.id && parsedUser.id !== 'user-me') {
            myMemberId = parsedUser.id;
          }
        }
      } catch {}
    }

    const myDev: MemberDevice = {
      id: devId,
      ledger_id: lId,
      member_id: myMemberId,
      device_id: devId,
      device_name: devName,
      platform,
      app_version: APP_FULL_VERSION,
      last_active_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    const normalizeWithMyDev = (list: MemberDevice[]): MemberDevice[] => {
      const validList = list.filter(d => d && (!d.ledger_id || d.ledger_id === lId));
      const hasMe = validList.some(d => d.device_id === devId);
      if (!hasMe) return [myDev, ...validList];
      return validList.map(d =>
        d.device_id === devId
          ? {
              ...d,
              member_id: (myMemberId && myMemberId !== 'user-me') ? myMemberId : d.member_id,
              device_name: devName,
              app_version: APP_FULL_VERSION,
            }
          : d
      );
    };

    if (isConfigured && !isDemoLedgerId(lId)) {
      const cloudList = await fetchCloudDevicesWithFallback(lId);
      if (cloudList && cloudList.length > 0) {
        const combined = normalizeWithMyDev(cloudList);
        setMemberDevices(combined);
        await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${lId}`, JSON.stringify(combined));
        return;
      }
    }

    try {
      const cachedStr = await AsyncStorage.getItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${lId}`);
      let cachedList: MemberDevice[] = [];
      if (cachedStr) {
        try { cachedList = JSON.parse(cachedStr); } catch {}
      }
      const combined = normalizeWithMyDev(cachedList);
      setMemberDevices(combined);
      await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${lId}`, JSON.stringify(combined));
    } catch {}
  }, [currentLedger.id, effectiveCurrentUser?.id, currentUser.id, isConfigured, fetchCloudDevicesWithFallback]);

  const registerDevice = useCallback(async (targetMemberId?: string, targetLedgerId?: string) => {
    try {
      const devId = await getDeviceId();
      setCurrentDeviceId(devId);
      const devName = getDeviceName();
      const platform = getDevicePlatform();
      const lId = targetLedgerId || currentLedger.id;
      let mId = (targetMemberId && targetMemberId !== 'user-me')
        ? targetMemberId
        : (effectiveCurrentUser?.id && effectiveCurrentUser.id !== 'user-me' ? effectiveCurrentUser.id : currentUser.id);

      if (!lId || isDemoLedgerId(lId)) return;

      if (!mId || mId === 'user-me') {
        try {
          const savedUserStr = await AsyncStorage.getItem(`${STORAGE_KEYS.CURRENT_USER}_${lId}`);
          if (savedUserStr) {
            const parsedUser = JSON.parse(savedUserStr);
            if (parsedUser?.id && parsedUser.id !== 'user-me') {
              mId = parsedUser.id;
            }
          }
        } catch {}
      }

      const pushToken = await getExpoPushTokenSafely();

      const nowIso = new Date().toISOString();
      const myDev: MemberDevice = {
        id: devId,
        ledger_id: lId,
        member_id: mId,
        device_id: devId,
        device_name: devName,
        platform,
        app_version: APP_FULL_VERSION,
        push_token: pushToken || undefined,
        last_active_at: nowIso,
        created_at: nowIso,
      };

      // 先讀取該帳本本地快取，避免在雲端查詢完成前以單一 [myDev] 覆蓋洗掉其他家庭成員的快取裝置紀錄
      let cachedForLedger: MemberDevice[] = [];
      try {
        const cachedStr = await AsyncStorage.getItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${lId}`);
        if (cachedStr) {
          const parsed = JSON.parse(cachedStr);
          if (Array.isArray(parsed)) {
            cachedForLedger = parsed.filter((d: any) => d && (!d.ledger_id || d.ledger_id === lId));
          }
        }
      } catch {}

      setMemberDevices(prev => {
        const baseList = prev.some(d => d.ledger_id === lId && d.device_id !== devId)
          ? prev.filter(d => d.ledger_id === lId)
          : cachedForLedger;
        const remaining = baseList.filter(d => d.device_id !== devId);
        const next = [myDev, ...remaining];
        AsyncStorage.setItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${lId}`, JSON.stringify(next)).catch(() => {});
        return next;
      });

      if (isConfigured && !isDemoLedgerId(lId)) {
        try {
          const payloadWithPush = {
            ledger_id: lId,
            member_id: mId,
            device_id: devId,
            device_name: devName,
            platform,
            app_version: APP_FULL_VERSION,
            push_token: pushToken || null,
            last_active_at: nowIso,
          };
          const payloadBase = {
            ledger_id: lId,
            member_id: mId,
            device_id: devId,
            device_name: devName,
            platform,
            app_version: APP_FULL_VERSION,
            last_active_at: nowIso,
          };

          let { data: upsertedRows, error: upsertErr } = await supabase
            .from('member_devices')
            .upsert(payloadWithPush, { onConflict: 'ledger_id,device_id' })
            .select('id');

          // 若資料庫尚未執行 20261030_add_push_token_to_member_devices 遷移腳本，自動降級排除 push_token 再次登記
          if (upsertErr && (upsertErr.code === '42703' || upsertErr.message?.includes('push_token'))) {
            const fallbackRes = await supabase
              .from('member_devices')
              .upsert(payloadBase, { onConflict: 'ledger_id,device_id' })
              .select('id');
            upsertErr = fallbackRes.error;
            upsertedRows = fallbackRes.data;
          }

          // 若因跨裝置 Session RLS 導致客戶端 upsert 失敗或靜默 0 筆，自動透過 anon REST 進行穿透登記
          if (upsertErr || !upsertedRows || upsertedRows.length === 0) {
            try {
              const supabaseUrl = getSupabaseUrl();
              const anonKey = getSupabaseAnonKey();
              let anonRes = await fetch(
                `${supabaseUrl}/rest/v1/member_devices?on_conflict=ledger_id,device_id`,
                {
                  method: 'POST',
                  headers: {
                    apikey: anonKey,
                    Authorization: `Bearer ${anonKey}`,
                    'Content-Type': 'application/json',
                    Prefer: 'resolution=merge-duplicates,return=minimal',
                  },
                  body: JSON.stringify(payloadWithPush),
                }
              );
              if (!anonRes.ok) {
                await fetch(
                  `${supabaseUrl}/rest/v1/member_devices?on_conflict=ledger_id,device_id`,
                  {
                    method: 'POST',
                    headers: {
                      apikey: anonKey,
                      Authorization: `Bearer ${anonKey}`,
                      'Content-Type': 'application/json',
                      Prefer: 'resolution=merge-duplicates,return=minimal',
                    },
                    body: JSON.stringify(payloadBase),
                  }
                );
              }
            } catch (anonUpsertErr) {
              console.warn('穿透登記裝置心跳失敗:', anonUpsertErr);
            }
          }

          const cloudData = await fetchCloudDevicesWithFallback(lId);
          if (cloudData && cloudData.length > 0) {
            const hasMe = cloudData.some(d => d.device_id === devId);
            const combined = hasMe
              ? cloudData.map(d =>
                  d.device_id === devId
                    ? {
                        ...d,
                        member_id: (mId && mId !== 'user-me') ? mId : d.member_id,
                        device_name: devName,
                        app_version: APP_FULL_VERSION,
                      }
                    : d
                )
              : [myDev, ...cloudData];
            setMemberDevices(combined as MemberDevice[]);
            await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${lId}`, JSON.stringify(combined));
          }
        } catch (e) {
          console.warn('登記裝置心跳失敗:', e);
        }
      }
    } catch (err) {
      console.warn('本機登記裝置發生異常:', err);
    }
  }, [currentLedger.id, effectiveCurrentUser?.id, currentUser.id, isConfigured, supabase, fetchCloudDevicesWithFallback]);

  const removeDevice = useCallback(async (targetDeviceId: string): Promise<boolean> => {
    try {
      const lId = currentLedger.id;
      if (isConfigured && !isDemoLedgerId(lId)) {
        try {
          await supabase
            .from('member_devices')
            .delete()
            .eq('ledger_id', lId)
            .eq('device_id', targetDeviceId);
          const anonKey = getSupabaseAnonKey();
          await fetch(
            `${getSupabaseUrl()}/rest/v1/member_devices?ledger_id=eq.${encodeURIComponent(lId)}&device_id=eq.${encodeURIComponent(targetDeviceId)}`,
            {
              method: 'DELETE',
              headers: {
                apikey: anonKey,
                Authorization: `Bearer ${anonKey}`,
              },
            }
          );
        } catch (e) {
          console.warn('雲端刪除成員裝置失敗:', e);
        }
      }
      setMemberDevices(prev => {
        const next = prev.filter(d => d.device_id !== targetDeviceId);
        AsyncStorage.setItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${lId}`, JSON.stringify(next)).catch(() => {});
        return next;
      });
      return true;
    } catch (e) {
      console.warn('移除裝置失敗:', e);
      return false;
    }
  }, [currentLedger.id, isConfigured, supabase]);

  const linkGoogleAccount = useCallback(async (
    targetProfileId?: string,
    actionType: 'bind_google' | 'claim' = 'bind_google'
  ): Promise<{ success: boolean; message?: string }> => {
    try {
      if (!isConfigured) {
        return { success: false, message: '目前為示範或離線模式，無法進行 Google 帳號綁定。' };
      }

      const targetId = targetProfileId || currentUser.id;
      const targetMember = members.find(m => m.id === targetId) || currentUser;

      if (Platform.OS === 'web') {
        if (typeof window !== 'undefined' && window.location) {
          const redirectUrl = `${window.location.origin}${window.location.pathname}?action=${actionType}&profile_id=${targetId}&ledger_id=${currentLedger.id}&display_name=${encodeURIComponent(targetMember.display_name)}`;
          const { error } = await supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
              redirectTo: redirectUrl,
            },
          });
          if (error) {
            return { success: false, message: error.message };
          }
          return { success: true };
        }
      } else {
        const redirectUrl = `https://mattyu99.github.io/family-ledger/auth-callback.html?action=${actionType}&profile_id=${targetId}&ledger_id=${currentLedger.id}&display_name=${encodeURIComponent(targetMember.display_name)}`;
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: redirectUrl,
            skipBrowserRedirect: true,
          },
        });
        if (error) {
          return { success: false, message: error.message };
        }
        if (data?.url) {
          await Linking.openURL(data.url);
          return { success: true, message: '已開啟瀏覽器進行 Google 授權，請在授權完成後返回 APP' };
        }
      }
      return { success: false, message: '未能取得 Google 授權轉跳網址' };
    } catch (err: any) {
      console.warn('發起 Google 帳號授權失敗:', err);
      return { success: false, message: err?.message || '授權失敗' };
    }
  }, [isConfigured, currentUser, members, currentLedger.id, supabase]);

  const unlinkGoogleAccount = useCallback(async (targetProfileId?: string): Promise<{ success: boolean; message?: string }> => {
    try {
      const targetId = targetProfileId || currentUser.id;
      const targetMember = members.find(m => m.id === targetId) || currentUser;

      if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
        try {
          const payload = {
            auth_email: null,
            auth_provider: null,
            is_locked: false,
            updated_at: new Date().toISOString(),
          };
          const { data, error } = await supabase.from('profiles').update(payload).eq('id', targetId).select('id');
          if (error || !data || data.length === 0) {
            await supabase.rpc('secure_unlink_profile', { p_profile_id: targetId });
          }
        } catch (e) {
          console.warn('雲端解除綁定更新失敗:', e);
        }
      }

      const updatedUser: Profile = {
        ...currentUser,
        auth_email: undefined,
        auth_provider: null,
        is_locked: false,
      };

      if (currentUser.id === targetId) {
        setCurrentUser(updatedUser);
        await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(updatedUser));
        if (currentLedger?.id) {
          await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${currentLedger.id}`, JSON.stringify(updatedUser));
        }
      }

      setMembers(prev => prev.map(m => m.id === targetId ? {
        ...m,
        auth_email: undefined,
        auth_provider: null,
        is_locked: false,
      } : m));

      triggerLiveToast({
        id: `auth-${Date.now()}`,
        type: 'info',
        actorName: '帳號安全',
        avatar: '🛡️',
        title: '已解除 Google 綁定',
        message: `稱謂【${targetMember.display_name}】已恢復為訪客模式`,
        createdAt: Date.now(),
      });

      return { success: true };
    } catch (err: any) {
      console.warn('解除 Google 綁定失敗:', err);
      return { success: false, message: err?.message || '解除失敗' };
    }
  }, [currentUser, members, isConfigured, currentLedger.id, supabase, setCurrentUser, setMembers, triggerLiveToast]);

  const claimGoogleIdentity = useCallback(async (codeOrEmail: string): Promise<{ success: boolean; message?: string; profile?: Profile }> => {
    const clean = (codeOrEmail || '').trim();
    if (!clean || !clean.includes('@')) {
      return { success: false, message: '請先以 Google 帳號完成登入驗證，再輸入已綁定的 Google Email' };
    }

    try {
      if (!isConfigured) {
        return { success: false, message: '雲端資料庫未連線，無法認領身分' };
      }

      const { data: { session: curSession } } = await supabase.auth.getSession();
      const currentAuthUserId = curSession?.user?.id;
      const verifiedSessionEmail = (curSession?.user?.email && !curSession.user.is_anonymous && isRealAuthEmail(curSession.user.email))
        ? curSession.user.email.trim().toLowerCase()
        : '';

      // 安全防線：以 Email 認領受保護身分時，必須已透過相同 Google 帳號完成真實 OAuth 登入，禁止僅輸入他人 Email 冒領
      if (!verifiedSessionEmail || verifiedSessionEmail !== clean.toLowerCase()) {
        return {
          success: false,
          message: '為保護家庭成員身分，請點擊「開啟 Google 登入驗證」完成本人登入驗證後再認領。',
        };
      }

      const { data: matchedProfiles, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('is_locked', true)
        .eq('auth_email', clean.toLowerCase());
      if (error || !matchedProfiles || matchedProfiles.length === 0) {
        return { success: false, message: '找不到符合且受保護的 Google 身分稱謂，請確認輸入是否正確' };
      }

      const inCurrentLedger = (matchedProfiles as any[]).find((p: any) => members.some(m => m.id === p.id));
      const realProfile = (matchedProfiles as any[]).find(
        (p: any) =>
          (p.display_name || '').trim() !== '家庭成員' &&
          (!p.avatar_url || (!p.avatar_url.startsWith('http://') && !p.avatar_url.startsWith('https://')))
      );
      const matched = (inCurrentLedger || realProfile || matchedProfiles[0]) as Profile;

      // 跨裝置 Google 授權與 RLS 權限鏈接：透過 Google OAuth JWT 寫入獨立通行證表 auth_session_links
      if (currentAuthUserId && isRealAuthEmail(matched.auth_email)) {
        try {
          const { data: linkRes, error: linkErr } = await supabase.rpc('link_session_to_email', {
            p_email: matched.auth_email!.trim().toLowerCase(),
            p_session_uid: currentAuthUserId,
          });
          if (linkErr || (linkRes && linkRes.success === false)) {
            return {
              success: false,
              message: linkRes?.message || linkErr?.message || '身分驗證未通過，請重新透過 Google 登入',
            };
          }
        } catch (linkErr) {
          console.warn('建立 Google 授權連線通行證失敗:', linkErr);
          return { success: false, message: '連線驗證失敗，請稍後再試' };
        }
      }

      await registerDevice(matched.id, currentLedger.id);

      setCurrentUser(matched);
      await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(matched));
      if (currentLedger?.id) {
        await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${currentLedger.id}`, JSON.stringify(matched));
      }

      if (matched.auth_email) {
        setIsGoogleAuthenticated(true);
        setGoogleUserEmail(matched.auth_email);
        await AsyncStorage.setItem(getScopedStorageKey('@family_ledger_google_email'), matched.auth_email);
      }

      if (matched.role === 'owner' || matched.role === 'admin' || currentLedger.created_by === matched.id) {
        const targetRole = matched.role === 'owner' || matched.role === 'admin' ? matched.role : 'owner';
        setUserRole(targetRole);
        await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.USER_ROLE), targetRole);
      }

      await initLedger();
      await refreshLedger();

      triggerLiveToast({
        id: `auth-claim-${Date.now()}`,
        type: 'complete',
        actorName: matched.display_name,
        avatar: matched.avatar_url || '🔑',
        title: '🎉 身分認領成功！',
        message: `已成功恢復為【${matched.display_name}】(${matched.auth_email || '受保護'})`,
        createdAt: Date.now(),
      });

      return { success: true, profile: matched };
    } catch (err: any) {
      console.warn('身分認領過程發生異常:', err);
      return { success: false, message: err?.message || '認領身分失敗' };
    }
  }, [isConfigured, supabase, registerDevice, currentLedger, setCurrentUser, initLedger, refreshLedger, triggerLiveToast]);

  const signInWithGoogle = useCallback(async (): Promise<{ success: boolean; message?: string }> => {
    try {
      if (!isConfigured) {
        return { success: false, message: '目前為示範或離線模式，無法進行 Google 登入。' };
      }
      if (Platform.OS === 'web') {
        if (typeof window !== 'undefined' && window.location) {
          const redirectUrl = `${window.location.origin}${window.location.pathname}?action=login`;
          const { error } = await supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
              redirectTo: redirectUrl,
            },
          });
          if (error) {
            return { success: false, message: error.message };
          }
          return { success: true };
        }
      } else {
        const syncCode = Math.floor(100000 + Math.random() * 900000).toString();
        await AsyncStorage.setItem(getScopedStorageKey('@family_ledger_pending_sync_code'), syncCode);
        const redirectUrl = `https://mattyu99.github.io/family-ledger/auth-callback.html?action=login&sync_code=${syncCode}`;
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: redirectUrl,
            skipBrowserRedirect: true,
          },
        });
        if (error) {
          return { success: false, message: error.message };
        }
        if (data?.url) {
          await Linking.openURL(data.url);
          return { success: true, message: '已開啟系統瀏覽器進行 Google 授權，完成後返回 App 即可自動同步' };
        }
      }
      return { success: false, message: '未能取得 Google 授權轉跳網址' };
    } catch (err: any) {
      console.warn('發起 Google 登入失敗:', err);
      return { success: false, message: err?.message || '登入失敗' };
    }
  }, [isConfigured, supabase]);

  const signOutGoogle = useCallback(async () => {
    try {
      await supabase.auth.signOut();
      setIsGoogleAuthenticated(false);
      setGoogleUserEmail(null);
      await AsyncStorage.removeItem(getScopedStorageKey('@family_ledger_google_email')).catch(() => {});
      try {
        const userKey = getScopedStorageKey(STORAGE_KEYS.CURRENT_USER);
        const savedUserStr = await AsyncStorage.getItem(userKey);
        if (savedUserStr) {
          const parsed = JSON.parse(savedUserStr);
          if (parsed && typeof parsed === 'object' && (parsed.auth_email || parsed.auth_provider)) {
            const stripped: Profile = {
              ...parsed,
              auth_email: undefined,
              auth_provider: null,
            };
            await AsyncStorage.setItem(userKey, JSON.stringify(stripped));
            setCurrentUser(stripped);
          }
        }
      } catch {}
      const { data: anonData } = await supabase.auth.signInAnonymously();
      if (anonData?.session) {
        await initLedger();
      }
      triggerLiveToast({
        id: `auth-signout-${Date.now()}`,
        type: 'info',
        actorName: '帳號安全',
        avatar: '👋',
        title: '已登出 Google 帳號',
        message: '已安全登出並重設為本機訪客身分',
        createdAt: Date.now(),
      });
    } catch (err) {
      console.warn('Google 登出失敗:', err);
    }
  }, [supabase, initLedger, triggerLiveToast, setCurrentUser]);

  const switchCurrentUser = useCallback(async (member: Profile, inputPin?: string): Promise<{ success: boolean; message?: string }> => {
    try {
      const isDemo = isDemoLedgerId(currentLedger?.id);
      const isMemberCreator = currentLedger.created_by === member.id;
      const targetIsAdmin = isMemberCreator || member.role === 'owner' || member.role === 'admin';
      const currentIsAdmin = userRole === 'owner' || userRole === 'admin';

      if (!isDemo && member.is_locked && (!currentUser.auth_email || currentUser.auth_email.toLowerCase() !== (member.auth_email || '').toLowerCase())) {
        return {
          success: false,
          message: `「${member.display_name}」身分已受 Google 帳號（${member.auth_email || '受保護'}）鎖定。請於設定頁使用「以 Google 帳號認領身分」以完成切換。`
        };
      }

      if (!isDemo && !currentIsAdmin && targetIsAdmin) {
        const clean = (inputPin || '').trim();
        const ok = await verifyAdminPin(clean);
        if (!ok) {
          return { success: false, message: '管理員安全 PIN 碼錯誤，無法切換至管理員身分！' };
        }
      }

      const resolvedRole: 'owner' | 'admin' | 'member' =
        isDemo
          ? (member.id === SWEETHOME_MEMBERS[0].id ? 'owner' : 'member')
          : (isMemberCreator ? 'owner' : (member.role === 'owner' || member.role === 'admin' ? member.role : 'member'));
      const updatedUser: Profile = { ...member, role: resolvedRole };

      setCurrentUser(updatedUser);
      setUserRole(resolvedRole);
      setIsDeviceBound(true);

      await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(updatedUser));
      if (currentLedger?.id) {
        await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${currentLedger.id}`, JSON.stringify(updatedUser));
      }
      await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.USER_ROLE), resolvedRole);
      await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.DEVICE_BOUND), 'true');

      setLedgers(prev => prev.map(l => l.id === currentLedger.id ? {
        ...l,
        userRole: resolvedRole,
        userDisplayName: member.display_name,
        userAvatar: member.avatar_url,
      } : l));

      if (currentLedger?.id && !isDemoLedgerId(currentLedger.id)) {
        registerDevice(updatedUser.id, currentLedger.id).catch(() => {});
      }

      return { success: true };
    } catch (err: any) {
      console.error('switchCurrentUser 異常:', err);
      return { success: false, message: err?.message || '切換身分失敗' };
    }
  }, [currentLedger, userRole, currentUser.auth_email, verifyAdminPin, setCurrentUser, setLedgers, registerDevice]);

  const bindDeviceToMember = useCallback(async (member: Profile) => {
    await switchCurrentUser(member);
  }, [switchCurrentUser]);

  const unbindDevice = useCallback(async () => {
    setIsDeviceBound(false);
    await AsyncStorage.removeItem(getScopedStorageKey(STORAGE_KEYS.DEVICE_BOUND));
  }, []);

  const updateMemberRole = useCallback(async (memberId: string, newRole: 'owner' | 'member'): Promise<boolean> => {
    if (!effectiveIsOwner) {
      safeAlert('權限不足', '只有在管理員模式下才能變更成員角色權限');
      return false;
    }

    if (currentLedger.created_by === memberId && newRole === 'member') {
      safeAlert('操作無效', '此帳本的原始建立者不能被降為一般成員');
      return false;
    }

    if (newRole === 'member') {
      const remainingAdmins = members.filter(
        m => m.id !== memberId && (m.role === 'owner' || m.role === 'admin' || currentLedger.created_by === m.id)
      );
      if (remainingAdmins.length === 0) {
        safeAlert('無法降級', '家庭公帳至少需保留一位管理員。若要卸任，請先將另一位家人（如伴侶）設為管理員！');
        return false;
      }
    }

    const updated = members.map(m => m.id === memberId ? { ...m, role: newRole } : m);
    setMembers(updated);
    await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.MEMBERS), JSON.stringify(updated));
    await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${currentLedger.id}`, JSON.stringify(updated));

    const { data: { session } } = await supabase.auth.getSession();
    const myAuthId = session?.user?.id;
    if (myAuthId === memberId) {
      setUserRole(newRole);
      await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.USER_ROLE), newRole);
    }

    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      try {
        let rpcSuccess = false;
        try {
          const { data: rpcRes } = await supabase.rpc('set_member_role', {
            target_ledger_id: currentLedger.id,
            target_user_id: memberId,
            new_role: newRole,
          });
          if (rpcRes && rpcRes.success) {
            rpcSuccess = true;
          }
        } catch {}

        if (!rpcSuccess) {
          const { error } = await supabase
            .from('ledger_members')
            .update({ role: newRole })
            .eq('ledger_id', currentLedger.id)
            .eq('user_id', memberId);

          if (error) {
            console.warn('雲端更新成員角色失敗:', error);
            safeAlert('變更失敗', '變更成員權限失敗: ' + error.message);
            return false;
          }
        }
      } catch (err: any) {
        console.warn('雲端更新成員角色異常:', err);
        return false;
      }
    }

    return true;
  }, [effectiveIsOwner, currentLedger.created_by, currentLedger.id, members, setMembers, supabase, isConfigured]);

  const claimAdminRoleWithPin = useCallback(async (inputPin: string): Promise<{ success: boolean; message?: string }> => {
    const clean = inputPin.trim();
    const ok = await verifyAdminPin(clean);
    if (!ok) {
      return { success: false, message: '管理員安全 PIN 碼錯誤，無法取得管理員權限！' };
    }

    const { data: { session } } = await supabase.auth.getSession();
    const authUserId = session?.user?.id || currentUser.id;

    setPreviewMember(null);
    setUserRole('owner');
    await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.USER_ROLE), 'owner');

    const updatedMembers = members.map(m => (m.id === currentUser.id ? { ...m, role: 'owner' as const } : m));
    setMembers(updatedMembers);
    await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.MEMBERS), JSON.stringify(updatedMembers));
    await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${currentLedger.id}`, JSON.stringify(updatedMembers));

    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      try {
        const isCurrentInMembers = members.some(m => m.id === currentUser.id);
        if (isCurrentInMembers && currentUser.id) {
          let roleRpcOk = false;
          try {
            const { data: rpcRes } = await supabase.rpc('set_member_role', {
              target_ledger_id: currentLedger.id,
              target_user_id: currentUser.id,
              new_role: 'owner',
            });
            if (rpcRes && rpcRes.success) {
              roleRpcOk = true;
            }
          } catch {}

          if (!roleRpcOk) {
            await supabase
              .from('ledger_members')
              .update({ role: 'owner' })
              .eq('ledger_id', currentLedger.id)
              .eq('user_id', currentUser.id);
          }
        }

        // 僅在帳本目前無建立者或本使用者即為創立者時，才設定 created_by；絕不為匿名 authUserId 憑空建立新成員分身
        const effectiveOwnerId = isCurrentInMembers ? currentUser.id : authUserId;
        if (!currentLedger.created_by || currentLedger.created_by === effectiveOwnerId) {
          await supabase.from('ledgers').update({ created_by: effectiveOwnerId, updated_at: new Date().toISOString() }).eq('id', currentLedger.id);
          setCurrentLedger(prev => ({ ...prev, created_by: effectiveOwnerId }));
        }

        // 跨裝置同步：若名冊中有其他同名紀錄 (例如同成員的手機 APP 或其他瀏覽器裝置)，一併升級為 owner
        const myName = (currentUser.display_name || '').trim().toLowerCase();
        if (myName) {
          const { data: allMembersInLedger } = await supabase
            .from('ledger_members')
            .select('user_id, profiles(display_name)')
            .eq('ledger_id', currentLedger.id);

          if (allMembersInLedger) {
            for (const m of allMembersInLedger) {
              const mName = ((m.profiles as any)?.display_name || '').trim().toLowerCase();
              if (mName === myName && m.user_id !== currentUser.id) {
                await supabase
                  .from('ledger_members')
                  .update({ role: 'owner' })
                  .eq('ledger_id', currentLedger.id)
                  .eq('user_id', m.user_id);
              }
            }
          }
        }
      } catch (e) {
        console.warn('雲端更新角色失敗:', e);
      }
    }
    return { success: true };
  }, [verifyAdminPin, currentLedger, currentUser, isConfigured, members, setMembers, supabase]);

  return {
    memberDevices,
    setMemberDevices,
    currentDeviceId,
    setCurrentDeviceId,
    isDeviceBound,
    setIsDeviceBound,
    userRole,
    setUserRole,
    adminPin,
    setAdminPin,
    pinStatus,
    refreshPinStatus,
    isAdminMode,
    setIsAdminMode,
    verifyAdminPin,
    enableAdminMode,
    enableAdminModeWithBiometrics,
    disableAdminMode,
    requireAdminAuth,
    previewMember,
    setPreviewMember,
    isPreviewMode,
    effectiveCurrentUser,
    isOwner,
    effectiveIsAdminMode,
    effectiveIsOwner,
    effectiveRealIsOwner,
    effectiveUserRole,
    isCurrentUserLocked,
    isGoogleAuthenticated,
    setIsGoogleAuthenticated,
    googleUserEmail,
    setGoogleUserEmail,
    startMemberPreview,
    exitMemberPreview,
    updateAdminPin,
    fetchMemberDevices,
    registerDevice,
    removeDevice,
    linkGoogleAccount,
    unlinkGoogleAccount,
    claimGoogleIdentity,
    signInWithGoogle,
    signOutGoogle,
    switchCurrentUser,
    bindDeviceToMember,
    unbindDevice,
    updateMemberRole,
    claimAdminRoleWithPin,
  };
}

