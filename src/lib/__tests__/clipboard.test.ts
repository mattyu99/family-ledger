jest.mock('react-native', () => ({
  Platform: {
    OS: 'android',
    select: (obj: Record<string, any>) => obj.android ?? obj.default,
  },
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(() => Promise.resolve(true)),
  getStringAsync: jest.fn(() => Promise.resolve('')),
}));

import { Platform } from 'react-native';
import * as ExpoClipboard from 'expo-clipboard';
import { getClipboardText, setClipboardText } from '../clipboard';

describe('clipboard 統一跨平台剪貼簿封裝測試', () => {
  const originalNavigator = (globalThis as any).navigator;

  afterEach(() => {
    (Platform as any).OS = 'android';
    (globalThis as any).navigator = originalNavigator;
    jest.clearAllMocks();
  });

  it('Android 寫入應呼叫 expo-clipboard setStringAsync 並回傳 true', async () => {
    const ok = await setClipboardText('FAM-8823');
    expect(ok).toBe(true);
    expect(ExpoClipboard.setStringAsync).toHaveBeenCalledWith('FAM-8823');
  });

  it('原生寫入拋出例外或回傳 false 時應誠實回傳 false', async () => {
    (ExpoClipboard.setStringAsync as jest.Mock).mockRejectedValueOnce(new Error('denied'));
    expect(await setClipboardText('secret')).toBe(false);

    (ExpoClipboard.setStringAsync as jest.Mock).mockResolvedValueOnce(false);
    expect(await setClipboardText('secret')).toBe(false);
  });

  it('Android 讀取應呼叫 expo-clipboard getStringAsync，失敗回傳空字串', async () => {
    (ExpoClipboard.getStringAsync as jest.Mock).mockResolvedValueOnce('hello');
    expect(await getClipboardText()).toBe('hello');

    (ExpoClipboard.getStringAsync as jest.Mock).mockRejectedValueOnce(new Error('unavailable'));
    expect(await getClipboardText()).toBe('');
  });

  it('Web 優先使用 navigator.clipboard，失敗時退回 expo-clipboard', async () => {
    (Platform as any).OS = 'web';
    const writeText = jest.fn(() => Promise.resolve());
    const readText = jest.fn(() => Promise.resolve('web-text'));
    (globalThis as any).navigator = { clipboard: { writeText, readText } };

    expect(await setClipboardText('copy-me')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('copy-me');
    expect(ExpoClipboard.setStringAsync).not.toHaveBeenCalled();

    expect(await getClipboardText()).toBe('web-text');
    expect(readText).toHaveBeenCalled();
    expect(ExpoClipboard.getStringAsync).not.toHaveBeenCalled();

    writeText.mockRejectedValueOnce(new Error('blocked'));
    expect(await setClipboardText('fallback')).toBe(true);
    expect(ExpoClipboard.setStringAsync).toHaveBeenCalledWith('fallback');
  });
});
