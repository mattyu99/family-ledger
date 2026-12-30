import { Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';

/**
 * 將文字寫入系統剪貼簿（統一跨平台封裝，取代已棄用的 RN Clipboard）。
 * - Web 優先使用瀏覽器 Clipboard API，不支援或受限時自動改走 expo-clipboard
 * - Android / iOS 使用 expo-clipboard 的 setStringAsync
 * - 回傳實際寫入是否成功，絕不假報成功
 */
export const setClipboardText = async (text: string): Promise<boolean> => {
  try {
    if (
      Platform.OS === 'web' &&
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Web Clipboard API 失敗時嘗試 expo-clipboard 備援
      }
    }
    const ok = await Clipboard.setStringAsync(text);
    return ok !== false;
  } catch {
    return false;
  }
};

/**
 * 從系統剪貼簿讀取純文字內容（統一跨平台封裝）。
 * 若剪貼簿為空、權限遭拒或讀取失敗，一律回傳空字串 ''。
 */
export const getClipboardText = async (): Promise<string> => {
  try {
    if (
      Platform.OS === 'web' &&
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.readText === 'function'
    ) {
      try {
        const text = await navigator.clipboard.readText();
        return typeof text === 'string' ? text : '';
      } catch {
        // Web Clipboard API 失敗時嘗試 expo-clipboard 備援
      }
    }
    const text = await Clipboard.getStringAsync();
    return typeof text === 'string' ? text : '';
  } catch {
    return '';
  }
};
