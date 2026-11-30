export type ThemePreset = 'indigo' | 'sakura' | 'latte' | 'matcha' | 'ocean';

export const DEFAULT_THEME_PRESET: ThemePreset = 'indigo';

export interface ThemePresetOption {
  id: ThemePreset;
  label: string;
  shortLabel: string;
  icon: string;
  description: string;
  preview: {
    light: { canvas: string; hero: string; primary: string };
    dark: { canvas: string; hero: string; primary: string };
  };
}

export const THEME_PRESET_OPTIONS: ThemePresetOption[] = [
  {
    id: 'indigo',
    label: '經典靛藍',
    shortLabel: '靛藍',
    icon: '💎',
    description: '清爽俐落的經典配色，對比清晰、全家都好適應',
    preview: {
      light: { canvas: '#F8FAFC', hero: '#4F46E5', primary: '#4F46E5' },
      dark: { canvas: '#0F172A', hero: '#3730A3', primary: '#818CF8' },
    },
  },
  {
    id: 'sakura',
    label: '甜心櫻粉',
    shortLabel: '櫻粉',
    icon: '🌸',
    description: '柔粉微光底色搭配玫瑰粉主色，溫柔可愛有朝氣',
    preview: {
      light: { canvas: '#FFF5F8', hero: '#DB2777', primary: '#DB2777' },
      dark: { canvas: '#1A0E16', hero: '#831843', primary: '#F472B6' },
    },
  },
  {
    id: 'latte',
    label: '奶茶暖棕',
    shortLabel: '奶茶',
    icon: '🧋',
    description: '溫潤燕麥底色搭配焦糖暖棕，久看護眼、長輩最愛',
    preview: {
      light: { canvas: '#FAF5EE', hero: '#8B5A34', primary: '#9A6338' },
      dark: { canvas: '#18130F', hero: '#5C3B21', primary: '#D49B6A' },
    },
  },
  {
    id: 'matcha',
    label: '抹茶森綠',
    shortLabel: '抹茶',
    icon: '🍵',
    description: '淡雅鼠尾草底色搭配森林綠，舒緩自然如沐微風',
    preview: {
      light: { canvas: '#F3F8F5', hero: '#2A6F55', primary: '#2D7A5E' },
      dark: { canvas: '#0D1813', hero: '#1B4D3A', primary: '#4ADE9F' },
    },
  },
  {
    id: 'ocean',
    label: '海洋晴空',
    shortLabel: '海洋',
    icon: '🌊',
    description: '微藍雲白底色搭配晴空湛藍，明亮開闊清爽感',
    preview: {
      light: { canvas: '#F2F8FD', hero: '#0369A1', primary: '#0284C7' },
      dark: { canvas: '#0B1520', hero: '#0C4A6E', primary: '#38BDF8' },
    },
  },
];

export const isValidThemePreset = (value: unknown): value is ThemePreset =>
  value === 'indigo' ||
  value === 'sakura' ||
  value === 'latte' ||
  value === 'matcha' ||
  value === 'ocean';

export interface ThemeColors {
  background: {
    canvas: string;
    card: string;
    cardSubtle: string;
    input: string;
    modal: string;
    overlay: string;
    root: string;
  };
  text: {
    primary: string;
    secondary: string;
    muted: string;
    inverse: string;
  };
  border: {
    default: string;
    subtle: string;
    strong: string;
  };
  brand: {
    primary: string;
    primaryText: string;
    primarySubtle: string;
    primaryBorder: string;
    heroBg: string;
    heroSubtext: string;
    onPrimary: string;
  };
  status: {
    income: string;
    incomeBg: string;
    incomeBorder: string;
    expense: string;
    expenseBg: string;
    expenseBorder: string;
    warning: string;
    warningBg: string;
    info: string;
    infoBg: string;
    purple: string;
    purpleBg: string;
  };
}

const lightStatusColors: ThemeColors['status'] = {
  income: '#10B981',
  incomeBg: '#ECFDF5',
  incomeBorder: '#A7F3D0',
  expense: '#EF4444',
  expenseBg: '#FEF2F2',
  expenseBorder: '#FECACA',
  warning: '#F59E0B',
  warningBg: '#FFFBEB',
  info: '#3B82F6',
  infoBg: '#EFF6FF',
  purple: '#8B5CF6',
  purpleBg: '#F5F3FF',
};

const darkStatusColors: ThemeColors['status'] = {
  income: '#34D399',
  incomeBg: 'rgba(16, 185, 129, 0.18)',
  incomeBorder: 'rgba(16, 185, 129, 0.35)',
  expense: '#F87171',
  expenseBg: 'rgba(239, 68, 68, 0.18)',
  expenseBorder: 'rgba(239, 68, 68, 0.35)',
  warning: '#FBBF24',
  warningBg: 'rgba(245, 158, 11, 0.18)',
  info: '#60A5FA',
  infoBg: 'rgba(59, 130, 246, 0.18)',
  purple: '#A78BFA',
  purpleBg: 'rgba(139, 92, 246, 0.18)',
};

export const THEME_PALETTES: Record<ThemePreset, { light: ThemeColors; dark: ThemeColors }> = {
  indigo: {
    light: {
      background: {
        canvas: '#F8FAFC',
        card: '#FFFFFF',
        cardSubtle: '#F1F5F9',
        input: '#FFFFFF',
        modal: '#FFFFFF',
        overlay: 'rgba(0, 0, 0, 0.45)',
        root: '#F1F5F9',
      },
      text: {
        primary: '#0F172A',
        secondary: '#475569',
        muted: '#94A3B8',
        inverse: '#FFFFFF',
      },
      border: {
        default: '#E2E8F0',
        subtle: '#F1F5F9',
        strong: '#CBD5E1',
      },
      brand: {
        primary: '#4F46E5',
        primaryText: '#4338CA',
        primarySubtle: '#EEF2FF',
        primaryBorder: '#C7D2FE',
        heroBg: '#4F46E5',
        heroSubtext: '#E0E7FF',
        onPrimary: '#FFFFFF',
      },
      status: { ...lightStatusColors },
    },
    dark: {
      background: {
        canvas: '#0F172A',
        card: '#1E293B',
        cardSubtle: '#273549',
        input: '#0B1120',
        modal: '#1E293B',
        overlay: 'rgba(0, 0, 0, 0.75)',
        root: '#090D16',
      },
      text: {
        primary: '#F8FAFC',
        secondary: '#94A3B8',
        muted: '#64748B',
        inverse: '#0F172A',
      },
      border: {
        default: '#334155',
        subtle: '#1E293B',
        strong: '#475569',
      },
      brand: {
        primary: '#818CF8',
        primaryText: '#A5B4FC',
        primarySubtle: 'rgba(99, 102, 241, 0.22)',
        primaryBorder: 'rgba(129, 140, 248, 0.42)',
        heroBg: '#3730A3',
        heroSubtext: '#C7D2FE',
        onPrimary: '#FFFFFF',
      },
      status: { ...darkStatusColors },
    },
  },
  sakura: {
    light: {
      background: {
        canvas: '#FFF5F8',
        card: '#FFFFFF',
        cardSubtle: '#FCE7F3',
        input: '#FFFFFF',
        modal: '#FFFFFF',
        overlay: 'rgba(30, 10, 20, 0.45)',
        root: '#FDF2F8',
      },
      text: {
        primary: '#3B1829',
        secondary: '#7A455E',
        muted: '#A87B90',
        inverse: '#FFFFFF',
      },
      border: {
        default: '#F9D5E5',
        subtle: '#FCE7F3',
        strong: '#F4B6D2',
      },
      brand: {
        primary: '#DB2777',
        primaryText: '#BE185D',
        primarySubtle: '#FDF2F8',
        primaryBorder: '#FBCFE8',
        heroBg: '#DB2777',
        heroSubtext: '#FCE7F3',
        onPrimary: '#FFFFFF',
      },
      status: { ...lightStatusColors },
    },
    dark: {
      background: {
        canvas: '#1A0E16',
        card: '#281622',
        cardSubtle: '#351E2E',
        input: '#140A11',
        modal: '#281622',
        overlay: 'rgba(0, 0, 0, 0.75)',
        root: '#12090F',
      },
      text: {
        primary: '#FDF2F8',
        secondary: '#D8B4C9',
        muted: '#9F758E',
        inverse: '#1A0E16',
      },
      border: {
        default: '#4B2840',
        subtle: '#351E2E',
        strong: '#69395A',
      },
      brand: {
        primary: '#F472B6',
        primaryText: '#F9A8D4',
        primarySubtle: 'rgba(244, 114, 182, 0.20)',
        primaryBorder: 'rgba(244, 114, 182, 0.42)',
        heroBg: '#831843',
        heroSubtext: '#FBCFE8',
        onPrimary: '#FFFFFF',
      },
      status: { ...darkStatusColors },
    },
  },
  latte: {
    light: {
      background: {
        canvas: '#FAF5EE',
        card: '#FFFDF9',
        cardSubtle: '#F3E9DC',
        input: '#FFFDF9',
        modal: '#FFFDF9',
        overlay: 'rgba(24, 16, 10, 0.45)',
        root: '#F5EDE2',
      },
      text: {
        primary: '#2D2218',
        secondary: '#6E5845',
        muted: '#9C8570',
        inverse: '#FFFFFF',
      },
      border: {
        default: '#E6D7C3',
        subtle: '#F3E9DC',
        strong: '#D4BE9F',
      },
      brand: {
        primary: '#9A6338',
        primaryText: '#7C4D29',
        primarySubtle: '#F6EBDD',
        primaryBorder: '#DFC3A3',
        heroBg: '#8B5A34',
        heroSubtext: '#F5E6D3',
        onPrimary: '#FFFFFF',
      },
      status: { ...lightStatusColors },
    },
    dark: {
      background: {
        canvas: '#18130F',
        card: '#241D17',
        cardSubtle: '#312820',
        input: '#120E0B',
        modal: '#241D17',
        overlay: 'rgba(0, 0, 0, 0.75)',
        root: '#100D0A',
      },
      text: {
        primary: '#FAF5EE',
        secondary: '#CBBBA8',
        muted: '#917E6B',
        inverse: '#18130F',
      },
      border: {
        default: '#44372C',
        subtle: '#312820',
        strong: '#5E4D3E',
      },
      brand: {
        primary: '#D49B6A',
        primaryText: '#E6B88E',
        primarySubtle: 'rgba(212, 155, 106, 0.20)',
        primaryBorder: 'rgba(212, 155, 106, 0.42)',
        heroBg: '#5C3B21',
        heroSubtext: '#F3E1CC',
        onPrimary: '#FFFFFF',
      },
      status: { ...darkStatusColors },
    },
  },
  matcha: {
    light: {
      background: {
        canvas: '#F3F8F5',
        card: '#FFFFFF',
        cardSubtle: '#E6F2EC',
        input: '#FFFFFF',
        modal: '#FFFFFF',
        overlay: 'rgba(10, 26, 18, 0.45)',
        root: '#EAF4EE',
      },
      text: {
        primary: '#14291F',
        secondary: '#476657',
        muted: '#799687',
        inverse: '#FFFFFF',
      },
      border: {
        default: '#CFE3D8',
        subtle: '#E6F2EC',
        strong: '#AECDBD',
      },
      brand: {
        primary: '#2D7A5E',
        primaryText: '#1F6149',
        primarySubtle: '#E6F4EE',
        primaryBorder: '#A7D7C2',
        heroBg: '#2A6F55',
        heroSubtext: '#D8F3E6',
        onPrimary: '#FFFFFF',
      },
      status: { ...lightStatusColors },
    },
    dark: {
      background: {
        canvas: '#0D1813',
        card: '#16261F',
        cardSubtle: '#1F342B',
        input: '#09120E',
        modal: '#16261F',
        overlay: 'rgba(0, 0, 0, 0.75)',
        root: '#08100C',
      },
      text: {
        primary: '#ECFDF5',
        secondary: '#A7C9B8',
        muted: '#709684',
        inverse: '#0D1813',
      },
      border: {
        default: '#2C473B',
        subtle: '#1F342B',
        strong: '#3E6252',
      },
      brand: {
        primary: '#4ADE9F',
        primaryText: '#6EE7B7',
        primarySubtle: 'rgba(74, 222, 159, 0.18)',
        primaryBorder: 'rgba(74, 222, 159, 0.40)',
        heroBg: '#1B4D3A',
        heroSubtext: '#C6F0DC',
        onPrimary: '#FFFFFF',
      },
      status: { ...darkStatusColors },
    },
  },
  ocean: {
    light: {
      background: {
        canvas: '#F2F8FD',
        card: '#FFFFFF',
        cardSubtle: '#E3F1FC',
        input: '#FFFFFF',
        modal: '#FFFFFF',
        overlay: 'rgba(8, 22, 38, 0.45)',
        root: '#E8F3FC',
      },
      text: {
        primary: '#0E2439',
        secondary: '#466480',
        muted: '#7C98B3',
        inverse: '#FFFFFF',
      },
      border: {
        default: '#CBE2F5',
        subtle: '#E3F1FC',
        strong: '#A6CBEB',
      },
      brand: {
        primary: '#0284C7',
        primaryText: '#0369A1',
        primarySubtle: '#E0F2FE',
        primaryBorder: '#93C5FD',
        heroBg: '#0369A1',
        heroSubtext: '#E0F2FE',
        onPrimary: '#FFFFFF',
      },
      status: { ...lightStatusColors },
    },
    dark: {
      background: {
        canvas: '#0B1520',
        card: '#142334',
        cardSubtle: '#1D3148',
        input: '#081019',
        modal: '#142334',
        overlay: 'rgba(0, 0, 0, 0.75)',
        root: '#070E16',
      },
      text: {
        primary: '#F0F9FF',
        secondary: '#9CC2DF',
        muted: '#668EAD',
        inverse: '#0B1520',
      },
      border: {
        default: '#28425E',
        subtle: '#1D3148',
        strong: '#395B80',
      },
      brand: {
        primary: '#38BDF8',
        primaryText: '#7DD3FC',
        primarySubtle: 'rgba(56, 189, 248, 0.20)',
        primaryBorder: 'rgba(56, 189, 248, 0.42)',
        heroBg: '#0C4A6E',
        heroSubtext: '#BAE6FD',
        onPrimary: '#FFFFFF',
      },
      status: { ...darkStatusColors },
    },
  },
};

export const getThemeColors = (preset: ThemePreset, isDark: boolean): ThemeColors => {
  const palette = THEME_PALETTES[preset] || THEME_PALETTES[DEFAULT_THEME_PRESET];
  return isDark ? palette.dark : palette.light;
};

export const lightColors: ThemeColors = THEME_PALETTES.indigo.light;
export const darkColors: ThemeColors = THEME_PALETTES.indigo.dark;
