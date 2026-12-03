import {
  DEFAULT_THEME_PRESET,
  DEMO_UI_PALETTES,
  DemoUiColors,
  THEME_PALETTES,
  THEME_PRESET_OPTIONS,
  ThemeColors,
  ThemePreset,
  darkColors,
  getDemoUiColors,
  getThemeColors,
  isValidThemePreset,
  lightColors,
} from '../colors';

const ALL_PRESETS: ThemePreset[] = [
  'indigo',
  'sakura',
  'latte',
  'matcha',
  'ocean',
  'lavender',
  'sunset',
  'obsidian',
  'berry',
];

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
  it('應定義完整的九套精選佈景主題選項且預設為 indigo', () => {
    expect(DEFAULT_THEME_PRESET).toBe('indigo');
    const ids = THEME_PRESET_OPTIONS.map((o) => o.id);
    expect(ids).toEqual(ALL_PRESETS);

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
    const referenceKeys = Object.keys(lightColors) as (keyof ThemeColors)[];

    for (const preset of ALL_PRESETS) {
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
    for (const preset of ALL_PRESETS) {
      expect(isValidThemePreset(preset)).toBe(true);
    }

    expect(isValidThemePreset('unknown')).toBe(false);
    expect(isValidThemePreset(null)).toBe(false);
    expect(isValidThemePreset(undefined)).toBe(false);
    expect(isValidThemePreset('')).toBe(false);

    // 非法 preset 應安全回退至預設主題 indigo
    expect(getThemeColors('unknown' as ThemePreset, false)).toEqual(lightColors);
    expect(getThemeColors('unknown' as ThemePreset, true)).toEqual(darkColors);
  });

  it('九套主題在淺色與深色模式下的畫布底色應彼此區隔', () => {
    const lightCanvases = new Set(
      ALL_PRESETS.map((p) => getThemeColors(p, false).background.canvas)
    );
    const darkCanvases = new Set(
      ALL_PRESETS.map((p) => getThemeColors(p, true).background.canvas)
    );
    expect(lightCanvases.size).toBe(ALL_PRESETS.length);
    expect(darkCanvases.size).toBe(ALL_PRESETS.length);
  });

  it('示範體驗 UI 在非薰衣草主題應維持經典體驗紫，在薰衣草主題應自動切為湖水青避撞', () => {
    const nonLavenderPresets = ALL_PRESETS.filter((p) => p !== 'lavender');
    const demoKeys = Object.keys(DEMO_UI_PALETTES.purple.light) as (keyof DemoUiColors)[];

    for (const isDark of [false, true]) {
      const expectedPurple = isDark ? DEMO_UI_PALETTES.purple.dark : DEMO_UI_PALETTES.purple.light;
      for (const preset of nonLavenderPresets) {
        const demoColors = getDemoUiColors(preset, isDark);
        expect(demoColors).toEqual(expectedPurple);
        expect(Object.keys(demoColors)).toEqual(demoKeys);
        for (const val of Object.values(demoColors)) {
          expect(typeof val).toBe('string');
          expect(val.trim().length).toBeGreaterThan(0);
        }
      }

      const lavenderDemo = getDemoUiColors('lavender', isDark);
      const lavenderBrandPrimary = getThemeColors('lavender', isDark).brand.primary;
      const expectedTeal = isDark ? DEMO_UI_PALETTES.teal.dark : DEMO_UI_PALETTES.teal.light;
      expect(lavenderDemo).toEqual(expectedTeal);
      expect(lavenderDemo.bannerBg).not.toBe(expectedPurple.bannerBg);
      expect(lavenderDemo.accent).not.toBe(expectedPurple.accent);
      expect(lavenderDemo.badgeBg).not.toBe(expectedPurple.badgeBg);
      expect(lavenderDemo.accent).not.toBe(lavenderBrandPrimary);
    }
  });
});
