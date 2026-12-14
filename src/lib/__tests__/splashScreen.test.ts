import {
  getNativeSplashModule,
  isNativeSplashAvailable,
  preventNativeSplashAutoHide,
  hideNativeSplash,
} from '../splashScreen';

describe('原生啟動畫面安全封裝 (splashScreen)', () => {
  test('Web 平台一律回傳 null 且不觸發原生呼叫', async () => {
    const nativeCheck = jest.fn(() => true);
    const loader = jest.fn(() => ({
      preventAutoHideAsync: jest.fn(),
      hideAsync: jest.fn(),
    }));

    expect(getNativeSplashModule({ platformOS: 'web', nativeCheck, loader })).toBeNull();
    expect(isNativeSplashAvailable({ platformOS: 'web', nativeCheck, loader })).toBe(false);
    expect(await preventNativeSplashAutoHide({ platformOS: 'web', nativeCheck, loader })).toBe(false);
    expect(await hideNativeSplash({ platformOS: 'web', nativeCheck, loader })).toBe(false);
    expect(nativeCheck).not.toHaveBeenCalled();
    expect(loader).not.toHaveBeenCalled();
  });

  test('新版 APK 具備原生模組時可正確設定淡出、暫留並隱藏啟動畫面', async () => {
    const setOptions = jest.fn();
    const preventAutoHideAsync = jest.fn(async () => true);
    const hideAsync = jest.fn(async () => {});
    const opts = {
      platformOS: 'android',
      nativeCheck: () => true,
      loader: () => ({ setOptions, preventAutoHideAsync, hideAsync }),
    };

    expect(isNativeSplashAvailable(opts)).toBe(true);
    expect(await preventNativeSplashAutoHide(opts)).toBe(true);
    expect(setOptions).toHaveBeenCalledWith({ duration: 200, fade: true });
    expect(preventAutoHideAsync).toHaveBeenCalledTimes(1);

    expect(await hideNativeSplash(opts)).toBe(true);
    expect(hideAsync).toHaveBeenCalledTimes(1);
  });

  test('僅提供同步 hide 而無 hideAsync 時仍可正常隱藏', async () => {
    const hide = jest.fn();
    const opts = {
      platformOS: 'ios',
      nativeCheck: () => true,
      loader: () => ({
        preventAutoHideAsync: async () => true,
        hide,
      }),
    };

    expect(await hideNativeSplash(opts)).toBe(true);
    expect(hide).toHaveBeenCalledTimes(1);
  });

  test('舊版 APK 缺少原生模組或載入拋錯時安全降級回傳 false 不閃退', async () => {
    const missingNativeOpts = {
      platformOS: 'android',
      nativeCheck: () => false,
      loader: () => ({ preventAutoHideAsync: jest.fn(), hideAsync: jest.fn() }),
    };
    expect(isNativeSplashAvailable(missingNativeOpts)).toBe(false);
    expect(await preventNativeSplashAutoHide(missingNativeOpts)).toBe(false);
    expect(await hideNativeSplash(missingNativeOpts)).toBe(false);

    const throwingLoaderOpts = {
      platformOS: 'android',
      nativeCheck: () => true,
      loader: () => {
        throw new Error('Cannot find native module');
      },
    };
    expect(isNativeSplashAvailable(throwingLoaderOpts)).toBe(false);
    expect(await preventNativeSplashAutoHide(throwingLoaderOpts)).toBe(false);
    expect(await hideNativeSplash(throwingLoaderOpts)).toBe(false);
  });

  test('原生模組方法內部拋錯或 reject 時安全捕捉並回傳 false', async () => {
    const failingOpts = {
      platformOS: 'android',
      nativeCheck: () => true,
      loader: () => ({
        setOptions: () => {
          throw new Error('setOptions unsupported');
        },
        preventAutoHideAsync: async () => {
          throw new Error('prevent failed');
        },
        hideAsync: async () => {
          throw new Error('hide failed');
        },
      }),
    };

    expect(await preventNativeSplashAutoHide(failingOpts)).toBe(false);
    expect(await hideNativeSplash(failingOpts)).toBe(false);
  });
});
