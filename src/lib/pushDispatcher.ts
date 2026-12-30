import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { supabase, isSupabaseConfigured, getSupabaseUrl, getSupabaseAnonKey } from './supabase';
import { getDeviceId } from './device';

export const DEFAULT_ANDROID_NOTIFICATION_CHANNEL_ID = 'default';

let cachedPushToken: string | null = null;
let lastPushError: string | null = null;
let androidChannelInitialized = false;

/**
 * 確保 Android 預設高優先通知頻道已建立（沿用 'default' 以 100% 向下相容舊版 App）
 */
export async function ensureDefaultAndroidNotificationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(DEFAULT_ANDROID_NOTIFICATION_CHANNEL_ID, {
      name: '甜心生活待辦與記帳提醒',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'default',
      enableVibrate: true,
      vibrationPattern: [0, 250, 250, 250],
      enableLights: true,
      lightColor: '#F43F5E',
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
    androidChannelInitialized = true;
  } catch (err) {
    console.warn('[PushDispatcher] 建立 Android 預設通知頻道失敗:', err);
  }
}

/**
 * 安全獲取當前裝置之 Expo Push Token
 */
export async function getExpoPushTokenSafely(): Promise<string | null> {
  if (Platform.OS === 'web') return null;

  if (!androidChannelInitialized) {
    await ensureDefaultAndroidNotificationChannel();
  }

  if (cachedPushToken) return cachedPushToken;

  try {
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      status = requested.status;
    }
    if (status !== 'granted') {
      lastPushError = `通知權限未允許 (${status})`;
      return null;
    }

    const tokenData = await Notifications.getExpoPushTokenAsync({
      projectId: 'c85782b1-d64f-4182-a947-5d8363892f4c',
    });

    if (tokenData?.data) {
      cachedPushToken = tokenData.data;
      lastPushError = null;
      return tokenData.data;
    } else {
      lastPushError = 'Expo 未傳回有效之 Push Token 資料';
    }
  } catch (err: any) {
    lastPushError = err?.message || String(err);
    console.warn('[PushDispatcher] 獲取 Push Token 失敗或環境不支援:', err);
  }
  return null;
}

/**
 * 診斷當前裝置之推播權限與 Token 狀態
 */
export async function getPushDiagnostics(): Promise<{
  platform: string;
  permissionStatus: string;
  hasToken: boolean;
  pushToken: string | null;
  error?: string | null;
}> {
  if (Platform.OS === 'web') {
    return { platform: 'web', permissionStatus: 'n/a', hasToken: false, pushToken: null };
  }
  try {
    const { status } = await Notifications.getPermissionsAsync();
    const token = await getExpoPushTokenSafely();
    return {
      platform: Platform.OS,
      permissionStatus: status,
      hasToken: Boolean(token),
      pushToken: token,
      error: lastPushError,
    };
  } catch (e: any) {
    return {
      platform: Platform.OS,
      permissionStatus: 'error',
      hasToken: false,
      pushToken: null,
      error: e?.message || String(e),
    };
  }
}

/**
 * 測試發送本機即時通知（確認手機桌面/鎖屏下拉通知能正常彈出）
 */
export async function testLocalPushNotification(title: string, body: string): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    await ensureDefaultAndroidNotificationChannel();
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: 'default',
        priority: Notifications.AndroidNotificationPriority.HIGH,
      },
      trigger: null,
    });
    return true;
  } catch (err) {
    console.warn('[PushDispatcher] 測試本機推播失敗:', err);
    return false;
  }
}

export interface PushNotificationPayload {
  ledgerId: string;
  senderName: string;
  title: string;
  body: string;
  type:
    | 'memo_added'
    | 'memo_completed'
    | 'memo_updated'
    | 'transaction_added'
    | 'widget_sync'
    | 'timetable_pickup_changed';
  data?: Record<string, any>;
  isSilent?: boolean; // 若為 true 則不發出鈴聲，專用於靜默喚醒更新小工具
  targetMemberId?: string; // 🎯 精準推播：僅投遞給特定成員名下之連線裝置 (例如生活待辦辦妥僅通知紀錄者)
  targetMemberIds?: string[]; // 🎯 多人精準推播：僅投遞給指定成員陣列名下之連線裝置（查無裝置時絕不降級廣播給全員）
}

/**
 * 組裝送往 Expo Push API 之推播訊息陣列：
 * - 非靜默推播：明確指定高優先頻道 channelId: 'default'、priority: 'high' 與 sound: 'default'，確保 Android 背景會彈出上方懸浮視窗
 * - 靜默推播：絕不帶 channelId、sound、title 與 body，避免系統彈出可視通知
 */
export function buildExpoPushMessages(
  pushTokens: string[],
  payload: PushNotificationPayload
): Record<string, any>[] {
  const isSilentPush = Boolean(payload.isSilent) || payload.type === 'widget_sync';
  const timestamp = new Date().toISOString();

  return pushTokens.map(token => {
    const msg: Record<string, any> = {
      to: token,
      data: {
        type: payload.type,
        ledgerId: payload.ledgerId,
        senderName: payload.senderName,
        isSilent: isSilentPush,
        timestamp,
        ...(payload.data || {}),
      },
      priority: isSilentPush ? 'normal' : 'high',
      _contentAvailable: true, // 核心：喚醒背景以同步桌面小工具快照！
    };
    if (!isSilentPush) {
      msg.channelId = DEFAULT_ANDROID_NOTIFICATION_CHANNEL_ID;
      msg.sound = 'default';
      if (payload.title) msg.title = payload.title;
      if (payload.body) msg.body = payload.body;
    }
    return msg;
  });
}

/**
 * 發送家庭跨裝置即時推播（自動過濾發送者本機，向同帳本其他成員裝置發送）
 */
export async function sendFamilyPushNotification(payload: PushNotificationPayload): Promise<number> {
  if (!isSupabaseConfigured() || !payload.ledgerId) {
    return 0;
  }

  try {
    const currentDeviceId = await getDeviceId();

    // 1. 查詢該帳本名下所有其他成員的活躍裝置與 push_token (具備雙軌 anon 備援，防止跨裝置 Session RLS 回傳 0 筆而漏發推播)
    let devices: any[] | null = null;
    let query = supabase
      .from('member_devices')
      .select('device_id, push_token')
      .eq('ledger_id', payload.ledgerId)
      .neq('device_id', currentDeviceId)
      .not('push_token', 'is', null);

    const multiTargets = Array.isArray(payload.targetMemberIds)
      ? Array.from(new Set(payload.targetMemberIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)))
      : null;

    if (multiTargets && multiTargets.length > 0) {
      query = query.in('member_id', multiTargets);
    } else if (payload.targetMemberId) {
      query = query.eq('member_id', payload.targetMemberId);
    }

    const { data: clientDevs, error } = await query;

    if (!error && Array.isArray(clientDevs) && clientDevs.length > 0) {
      devices = clientDevs;
    } else {
      try {
        const anonKey = getSupabaseAnonKey();
        let anonUrl = `${getSupabaseUrl()}/rest/v1/member_devices?ledger_id=eq.${encodeURIComponent(payload.ledgerId)}&device_id=neq.${encodeURIComponent(currentDeviceId)}&push_token=not.is.null&select=device_id,push_token`;
        if (multiTargets && multiTargets.length > 0) {
          const encodedList = multiTargets.map(id => encodeURIComponent(id)).join(',');
          anonUrl += `&member_id=in.(${encodedList})`;
        } else if (payload.targetMemberId) {
          anonUrl += `&member_id=eq.${encodeURIComponent(payload.targetMemberId)}`;
        }
        const res = await fetch(
          anonUrl,
          {
            headers: {
              apikey: anonKey,
              Authorization: `Bearer ${anonKey}`,
            },
          }
        );
        if (res.ok) {
          const anonDevs = await res.json();
          if (Array.isArray(anonDevs)) {
            devices = anonDevs;
          }
        }
      } catch {}
    }

    // 僅對單一 targetMemberId (開團發起人) 允許降級查詢；多人指定對象 (targetMemberIds) 嚴格不降級廣播以免誤打擾非指定成員
    if ((!devices || devices.length === 0) && payload.targetMemberId && !(multiTargets && multiTargets.length > 0)) {
      try {
        const { data: fallbackDevs } = await supabase
          .from('member_devices')
          .select('device_id, push_token')
          .eq('ledger_id', payload.ledgerId)
          .neq('device_id', currentDeviceId)
          .not('push_token', 'is', null);

        if (Array.isArray(fallbackDevs) && fallbackDevs.length > 0) {
          devices = fallbackDevs;
        }
      } catch {}
    }

    if (!devices || devices.length === 0) {
      return 0;
    }

    const pushTokens = Array.from(
      new Set(
        devices
          .map(d => (d as any).push_token)
          .filter((t): t is string => typeof t === 'string' && t.startsWith('ExponentPushToken['))
      )
    );

    if (pushTokens.length === 0) {
      return 0;
    }

    // 2. 組裝 Expo Push API 訊息
    const messages = buildExpoPushMessages(pushTokens, payload);

    // 3. 發送至 Expo Push 閘道 (https://exp.host/--/api/v2/push/send)
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-Encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
    });

    if (!response.ok) {
      console.warn('[PushDispatcher] Expo Push API 回應異常:', response.status);
      return 0;
    }

    return messages.length;
  } catch (err) {
    console.warn('[PushDispatcher] 跨裝置推播發送失敗:', err);
    return 0;
  }
}

