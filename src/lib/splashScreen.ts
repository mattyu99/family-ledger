import { Platform } from 'react-native';

export interface NativeSplashScreenModule {
  preventAutoHideAsync?: () => Promise<boolean | void>;
  hideAsync?: () => Promise<void>;
  hide?: () => void;
  setOptions?: (options: { duration?: number; fade?: boolean }) => void;
}

export interface SplashLoaderOptions {
  platformOS?: string;
  nativeCheck?: () => boolean;
  loader?: () => unknown;
}

const defaultNativeCheck = (): boolean => {
  try {
    // 確認原生執行期確實內建 ExpoSplashScreen（區分新版 APK 與未重裝之舊版 APK）
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require('expo-modules-core');
    if (typeof core?.requireOptionalNativeModule === 'function') {
      return Boolean(core.requireOptionalNativeModule('ExpoSplashScreen'));
    }
    return false;
  } catch {
    return false;
  }
};

const defaultSplashLoader = (): unknown => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-splash-screen');
  } catch {
    return null;
  }
};

/**
 * 安全取得原生啟動畫面模組；於 Web 端或缺乏原生模組的舊版 APK 上固定回傳 null
 */
export const getNativeSplashModule = (
  options?: SplashLoaderOptions
): NativeSplashScreenModule | null => {
  const os = options?.platformOS ?? Platform.OS;
  if (os === 'web') return null;

  const hasNativeModule = options?.nativeCheck ?? defaultNativeCheck;
  try {
    if (!hasNativeModule()) return null;
  } catch {
    return null;
  }

  const loadModule = options?.loader ?? defaultSplashLoader;
  let mod: unknown = null;
  try {
    mod = loadModule();
  } catch {
    return null;
  }

  if (!mod || typeof mod !== 'object') return null;
  const candidate = mod as NativeSplashScreenModule;
  const hasPrevent = typeof candidate.preventAutoHideAsync === 'function';
  const hasHide =
    typeof candidate.hideAsync === 'function' || typeof candidate.hide === 'function';

  if (!hasPrevent || !hasHide) return null;
  return candidate;
};

/**
 * 判斷當前執行環境是否具備原生啟動畫面模組
 */
export const isNativeSplashAvailable = (options?: SplashLoaderOptions): boolean => {
  return getNativeSplashModule(options) !== null;
};

/**
 * 暫留原生啟動畫面並設定淡出選項；缺乏模組或失敗時安全回傳 false 不拋錯
 */
export const preventNativeSplashAutoHide = async (
  options?: SplashLoaderOptions
): Promise<boolean> => {
  const mod = getNativeSplashModule(options);
  if (!mod || typeof mod.preventAutoHideAsync !== 'function') {
    return false;
  }

  try {
    mod.setOptions?.({ duration: 200, fade: true });
  } catch {
    // setOptions 在不支援的環境忽略即可，不中斷主流程
  }

  try {
    const res = await mod.preventAutoHideAsync();
    return res === false ? false : true;
  } catch {
    return false;
  }
};

/**
 * 淡出隱藏原生啟動畫面；優先使用 hideAsync 並相容 hide，失敗時安全回傳 false
 */
export const hideNativeSplash = async (
  options?: SplashLoaderOptions
): Promise<boolean> => {
  const mod = getNativeSplashModule(options);
  if (!mod) return false;

  try {
    if (typeof mod.hideAsync === 'function') {
      await mod.hideAsync();
      return true;
    }
    if (typeof mod.hide === 'function') {
      mod.hide();
      return true;
    }
    return false;
  } catch {
    return false;
  }
};
