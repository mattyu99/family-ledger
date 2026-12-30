const mockSetNotificationChannelAsync = jest.fn().mockResolvedValue(null);

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
}));

jest.mock('expo-notifications', () => ({
  setNotificationChannelAsync: (...args: any[]) => mockSetNotificationChannelAsync(...args),
  getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  requestPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  getExpoPushTokenAsync: jest.fn().mockResolvedValue({ data: 'ExponentPushToken[test]' }),
  scheduleNotificationAsync: jest.fn().mockResolvedValue('notif-id'),
  AndroidImportance: {
    MAX: 7,
    HIGH: 6,
    DEFAULT: 5,
  },
  AndroidNotificationPriority: {
    HIGH: 'high',
  },
  AndroidNotificationVisibility: {
    PUBLIC: 1,
    PRIVATE: 2,
    SECRET: 3,
  },
}));

jest.mock('../supabase', () => ({
  supabase: {},
  isSupabaseConfigured: () => false,
  getSupabaseUrl: () => 'https://example.supabase.co',
  getSupabaseAnonKey: () => 'anon-key',
}));

jest.mock('../device', () => ({
  getDeviceId: jest.fn().mockResolvedValue('device-test-1'),
}));

import {
  DEFAULT_ANDROID_NOTIFICATION_CHANNEL_ID,
  ensureDefaultAndroidNotificationChannel,
  buildExpoPushMessages,
} from '../pushDispatcher';

describe('pushDispatcher Android 背景高優先頻道與推播封包', () => {
  beforeEach(() => {
    mockSetNotificationChannelAsync.mockClear();
  });

  it('ensureDefaultAndroidNotificationChannel 以 MAX 重要度與公開鎖定畫面屬性建立 default 頻道', async () => {
    await ensureDefaultAndroidNotificationChannel();

    expect(mockSetNotificationChannelAsync).toHaveBeenCalledTimes(1);
    expect(mockSetNotificationChannelAsync).toHaveBeenCalledWith(
      DEFAULT_ANDROID_NOTIFICATION_CHANNEL_ID,
      {
        name: '甜心生活待辦與記帳提醒',
        importance: 7,
        sound: 'default',
        enableVibrate: true,
        vibrationPattern: [0, 250, 250, 250],
        enableLights: true,
        lightColor: '#F43F5E',
        lockscreenVisibility: 1,
      }
    );
    expect(DEFAULT_ANDROID_NOTIFICATION_CHANNEL_ID).toBe('default');
  });

  it('buildExpoPushMessages 為非靜默推播帶入 channelId: default、high 優先級與音效', () => {
    const messages = buildExpoPushMessages(
      ['ExponentPushToken[abc]', 'ExponentPushToken[def]'],
      {
        ledgerId: 'ledger-1',
        senderName: '瑩媽',
        title: '🚨 瑩媽 發佈重要家庭留言',
        body: '今晚不開伙',
        type: 'memo_added',
        data: { id: 'tx-1', mode: 'notice' },
      }
    );

    expect(messages).toHaveLength(2);
    for (const msg of messages) {
      expect(msg.channelId).toBe('default');
      expect(msg.priority).toBe('high');
      expect(msg.sound).toBe('default');
      expect(msg.title).toBe('🚨 瑩媽 發佈重要家庭留言');
      expect(msg.body).toBe('今晚不開伙');
      expect(msg._contentAvailable).toBe(true);
      expect(msg.data.isSilent).toBe(false);
    }
  });

  it('buildExpoPushMessages 對靜默推播與 widget_sync 絕不帶入 channelId、title、body、sound', () => {
    const silentByFlag = buildExpoPushMessages(['ExponentPushToken[abc]'], {
      ledgerId: 'ledger-1',
      senderName: '智爸',
      title: '不應出現',
      body: '不應出現',
      type: 'memo_added',
      isSilent: true,
    });

    expect(silentByFlag[0].channelId).toBeUndefined();
    expect(silentByFlag[0].title).toBeUndefined();
    expect(silentByFlag[0].body).toBeUndefined();
    expect(silentByFlag[0].sound).toBeUndefined();
    expect(silentByFlag[0].priority).toBe('normal');
    expect(silentByFlag[0]._contentAvailable).toBe(true);
    expect(silentByFlag[0].data.isSilent).toBe(true);

    const silentByType = buildExpoPushMessages(['ExponentPushToken[abc]'], {
      ledgerId: 'ledger-1',
      senderName: '智爸',
      title: '',
      body: '',
      type: 'widget_sync',
    });

    expect(silentByType[0].channelId).toBeUndefined();
    expect(silentByType[0].sound).toBeUndefined();
    expect(silentByType[0].priority).toBe('normal');
  });
});
