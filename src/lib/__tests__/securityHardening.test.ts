jest.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: jest.fn(() => null),
}));

jest.mock('react-native', () => ({
  Platform: {
    OS: 'web',
    select: (obj: Record<string, any>) => obj.web ?? obj.default,
  },
  Linking: {
    canOpenURL: jest.fn(() => Promise.resolve(true)),
    openURL: jest.fn(() => Promise.resolve()),
  },
  Share: {
    share: jest.fn(() => Promise.resolve({ action: 'sharedAction' })),
  },
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(() => Promise.resolve(true)),
  getStringAsync: jest.fn(() => Promise.resolve('')),
}));

jest.mock('../statementStorage', () => ({
  STATEMENT_BUCKET: 'statements',
  fetchStorageWithAuth: jest.fn(),
}));

import { Linking, Platform } from 'react-native';
import * as ExpoClipboard from 'expo-clipboard';
import { authenticateWithBiometrics } from '../biometrics';
import { exportAndDownloadFile, EXPORT_SELF_CLEANUP_DELAY_MS } from '../fileExport';
import { deduplicateCloudMembers } from '../cloudLedgerService';
import { fetchStorageWithAuth } from '../statementStorage';

describe('securityHardening 第 2 批安全加固測試', () => {
  afterEach(() => {
    (Platform as any).OS = 'web';
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  describe('authenticateWithBiometrics strict 模式', () => {
    it('Web 環境預設非嚴格放行，strict: true 時不靜默放行', async () => {
      (Platform as any).OS = 'web';

      const lenient = await authenticateWithBiometrics('測試遮罩');
      expect(lenient.success).toBe(true);

      const strict = await authenticateWithBiometrics('測試啟動鎖', undefined, { strict: true });
      expect(strict.success).toBe(false);
      expect(strict.hardwareUnavailable).toBe(true);
    });
  });

  describe('exportAndDownloadFile 行動端暫存防外洩與剪貼簿誠實回報', () => {
    it('上傳失敗且剪貼簿拋錯時誠實回傳 success: false', async () => {
      (Platform as any).OS = 'android';
      (fetchStorageWithAuth as jest.Mock).mockResolvedValue({ ok: false });
      (ExpoClipboard.setStringAsync as jest.Mock).mockRejectedValueOnce(new Error('Clipboard unavailable'));

      const res = await exportAndDownloadFile({
        ledgerId: '11111111-1111-4111-8111-111111111111',
        filename: 'backup.json',
        content: '{"ok":true}',
        mimeType: 'application/json',
      });
      expect(res.success).toBe(false);
      expect(res.method).toBe('clipboard_fallback');
    });

    it('上傳成功時使用含 UUID 的不可猜測路徑並排程自動刪除', async () => {
      jest.useFakeTimers();
      (Platform as any).OS = 'android';
      (fetchStorageWithAuth as jest.Mock).mockResolvedValue({ ok: true, json: async () => [] });
      (Linking.canOpenURL as jest.Mock).mockResolvedValue(true);
      (Linking.openURL as jest.Mock).mockResolvedValue(undefined);

      const res = await exportAndDownloadFile({
        ledgerId: '11111111-1111-4111-8111-111111111111',
        filename: 'backup.json',
        content: '{"ok":true}',
        mimeType: 'application/json',
      });

      expect(res.success).toBe(true);
      expect(res.method).toBe('mobile_browser_download');
      expect(res.downloadUrl).toMatch(/\/exports\/\d+_[0-9a-f-]{36}\.json/);

      jest.advanceTimersByTime(EXPORT_SELF_CLEANUP_DELAY_MS + 100);
      expect((fetchStorageWithAuth as jest.Mock).mock.calls.some((call) => call[1]?.method === 'DELETE')).toBe(true);
    });
  });

  describe('deduplicateCloudMembers 移除測試特例', () => {
    it('不再誤殺暱稱為「寶可夢」的合法家庭成員', () => {
      const deduped = deduplicateCloudMembers([
        {
          userId: '22222222-2222-4222-8222-222222222299',
          displayName: '寶可夢',
          avatarUrl: '🐱',
          role: 'member',
        },
      ]);
      expect(deduped).toHaveLength(1);
      expect(deduped[0].displayName).toBe('寶可夢');
    });
  });
});
