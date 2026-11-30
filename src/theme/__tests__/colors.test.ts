import {
  DEFAULT_THEME_PRESET,
  THEME_PALETTES,
  THEME_PRESET_OPTIONS,
  ThemeColors,
  ThemePreset,
  darkColors,
  getThemeColors,
  isValidThemePreset,
  lightColors,
} from '../colors';

const collectStringValues = (obj: Record<string, unknown>): string[] => {
  const values: string[] = [];
  for (const val of Object.values(obj)) {
    if (typeof val === 'string') {
      values.push(val);
    } else if (val && typeof val === 'object') {
      values.push(...collectStringValues(val as Record<string, unknown>));
    }
  }
  return values;
};

describe('佈景主題色票系統 (theme/colors)', () => {
  it('應定義完整的五套精選佈景主題選項且預設為 indigo', () => {
    expect(DEFAULT_THEME_PRESET).toBe('indigo');
    const ids = THEME_PRESET_OPTIONS.map((o) => o.id);
    expect(ids).toEqual(['indigo', 'sakura', 'latte', 'matcha', 'ocean']);

    for (const opt of THEME_PRESET_OPTIONS) {
      expect(opt.label.length).toBeGreaterThan(0);
      expect(opt.shortLabel.length).toBeGreaterThan(0);
      expect(opt.description.length).toBeGreaterThan(0);
      expect(opt.preview.light.canvas).toBe(THEME_PALETTES[opt.id].light.background.canvas);
      expect(opt.preview.light.hero).toBe(THEME_PALETTES[opt.id].light.brand.heroBg);
      expect(opt.preview.light.primary).toBe(THEME_PALETTES[opt.id].light.brand.primary);
      expect(opt.preview.dark.canvas).toBe(THEME_PALETTES[opt.id].dark.background.canvas);
      expect(opt.preview.dark.hero).toBe(THEME_PALETTES[opt.id].dark.brand.heroBg);
      expect(opt.preview.dark.primary).toBe(THEME_PALETTES[opt.id].dark.brand.primary);
    }
  });

  it('每套主題在淺色與深色模式下皆須具備完整且非空的色票欄位', () => {
    const presets: ThemePreset[] = ['indigo', 'sakura', 'latte', 'matcha', 'ocean'];
    const referenceKeys = Object.keys(lightColors) as Array<keyof ThemeColors>;

    for (const preset of presets) {
      for (const isDark of [false, true]) {
        const theme = getThemeColors(preset, isDark);
        expect(Object.keys(theme)).toEqual(referenceKeys);

        const allStrings = collectStringValues(theme as unknown as Record<string, unknown>);
        expect(allStrings.length).toBeGreaterThanOrEqual(30);
        for (const color of allStrings) {
          expect(color.trim().length).toBeGreaterThan(0);
        }

        // 確認收支語意色保持統一與明確區分
        expect(theme.status.income).not.toBe(theme.status.expense);
        expect(theme.brand.onPrimary).toBe('#FFFFFF');
      }
    }
  });

  it('應正確驗證合法與非法的 ThemePreset 並提供安全回退', () => {
    expect(isValidThemePreset('indigo')).toBe(true);
    expect(isValidThemePreset('sakura')).toBe(true);
    expect(isValidThemePreset('latte')).toBe(true);
    expect(isValidThemePreset('matcha')).toBe(true);
    expect(isValidThemePreset('ocean')).toBe(true);

    expect(isValidThemePreset('unknown')).toBe(false);
    expect(isValidThemePreset(null)).toBe(false);
    expect(isValidThemePreset(undefined)).toBe(false);
    expect(isValidThemePreset('')).toBe(false);

    // 非法 preset 應安全回退至預設主題 indigo
    expect(getThemeColors('unknown' as ThemePreset, false)).toEqual(lightColors);
    expect(getThemeColors('unknown' as ThemePreset, true)).toEqual(darkColors);
  });

  it('五套主題在淺色與深色模式下的畫布與主色應彼此區隔', () => {
    const lightCanvases = new Set(
      (['indigo', 'sakura', 'latte', 'matcha', 'ocean'] as ThemePreset[]).map(
        (p) => getThemeColors(p, false).background.canvas
      )
    );
    const darkCanvases = new Set(
      (['indigo', 'sakura', 'latte', 'matcha', 'ocean'] as ThemePreset[]).map(
        (p) => getThemeColors(p, true).background.canvas
      )
    );
    expect(lightCanvases.size).toBe(5);
    expect(darkCanvases.size).toBe(5);
  });
});
