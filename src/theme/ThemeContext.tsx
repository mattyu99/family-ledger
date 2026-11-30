import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ThemeColors,
  ThemePreset,
  ThemePresetOption,
  DEFAULT_THEME_PRESET,
  THEME_PRESET_OPTIONS,
  isValidThemePreset,
  getThemeColors,
  lightColors,
} from './colors';

export type ThemeMode = 'system' | 'light' | 'dark';

const THEME_STORAGE_KEY = '@family_ledger_theme_mode';
const THEME_PRESET_STORAGE_KEY = '@family_ledger_theme_preset';

interface ThemeContextValue {
  themeMode: ThemeMode;
  themePreset: ThemePreset;
  themePresetOption: ThemePresetOption;
  isDark: boolean;
  isLoaded: boolean;
  colors: ThemeColors;
  setThemeMode: (mode: ThemeMode) => Promise<void>;
  setThemePreset: (preset: ThemePreset) => Promise<void>;
  toggleTheme: () => Promise<void>;
}

const DEFAULT_PRESET_OPTION =
  THEME_PRESET_OPTIONS.find((opt) => opt.id === DEFAULT_THEME_PRESET) || THEME_PRESET_OPTIONS[0];

const ThemeContext = createContext<ThemeContextValue>({
  themeMode: 'system',
  themePreset: DEFAULT_THEME_PRESET,
  themePresetOption: DEFAULT_PRESET_OPTION,
  isDark: false,
  isLoaded: false,
  colors: lightColors,
  setThemeMode: async () => {},
  setThemePreset: async () => {},
  toggleTheme: async () => {},
});

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const systemColorScheme = useColorScheme();
  const [themeMode, setThemeModeState] = useState<ThemeMode>('system');
  const [themePreset, setThemePresetState] = useState<ThemePreset>(DEFAULT_THEME_PRESET);
  const [isLoaded, setIsLoaded] = useState<boolean>(false);

  // 初始化時並行讀取本機明暗模式與佈景主題偏好
  useEffect(() => {
    const loadThemePreference = async () => {
      try {
        const [savedMode, savedPreset] = await Promise.all([
          AsyncStorage.getItem(THEME_STORAGE_KEY),
          AsyncStorage.getItem(THEME_PRESET_STORAGE_KEY),
        ]);
        if (savedMode === 'light' || savedMode === 'dark' || savedMode === 'system') {
          setThemeModeState(savedMode);
        }
        if (isValidThemePreset(savedPreset)) {
          setThemePresetState(savedPreset);
        }
      } catch (err) {
        console.warn('[Theme] 讀取外觀偏好失敗:', err);
      } finally {
        setIsLoaded(true);
      }
    };
    loadThemePreference();
  }, []);

  // 計算當前是否為深色模式
  const isDark = useMemo(() => {
    if (themeMode === 'dark') return true;
    if (themeMode === 'light') return false;
    return systemColorScheme === 'dark';
  }, [themeMode, systemColorScheme]);

  // 切換明暗模式並持久化儲存
  const setThemeMode = useCallback(async (mode: ThemeMode) => {
    setThemeModeState(mode);
    try {
      await AsyncStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch (err) {
      console.warn('[Theme] 儲存明暗偏好失敗:', err);
    }
  }, []);

  // 切換佈景主題並持久化儲存
  const setThemePreset = useCallback(async (preset: ThemePreset) => {
    const safePreset = isValidThemePreset(preset) ? preset : DEFAULT_THEME_PRESET;
    setThemePresetState(safePreset);
    try {
      await AsyncStorage.setItem(THEME_PRESET_STORAGE_KEY, safePreset);
    } catch (err) {
      console.warn('[Theme] 儲存佈景主題偏好失敗:', err);
    }
  }, []);

  // 快速輪播切換：淺色 (light) -> 深色 (dark) -> 跟隨系統 (system) -> 淺色
  const toggleTheme = useCallback(async () => {
    let nextMode: ThemeMode;
    if (themeMode === 'light') {
      nextMode = 'dark';
    } else if (themeMode === 'dark') {
      nextMode = 'system';
    } else {
      nextMode = 'light';
    }
    await setThemeMode(nextMode);
  }, [themeMode, setThemeMode]);

  const colors = useMemo(() => getThemeColors(themePreset, isDark), [themePreset, isDark]);

  const themePresetOption = useMemo(
    () =>
      THEME_PRESET_OPTIONS.find((opt) => opt.id === themePreset) || DEFAULT_PRESET_OPTION,
    [themePreset]
  );

  const value = useMemo(
    () => ({
      themeMode,
      themePreset,
      themePresetOption,
      isDark,
      isLoaded,
      colors,
      setThemeMode,
      setThemePreset,
      toggleTheme,
    }),
    [
      themeMode,
      themePreset,
      themePresetOption,
      isDark,
      isLoaded,
      colors,
      setThemeMode,
      setThemePreset,
      toggleTheme,
    ]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = (): ThemeContextValue => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme 必須在 ThemeProvider 內部使用');
  }
  return context;
};
