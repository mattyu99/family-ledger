import React from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text } from '../common/Text';
import { useTheme, ThemeMode } from '../../theme/ThemeContext';
import {
  DEFAULT_THEME_PRESET,
  THEME_PRESET_OPTIONS,
} from '../../theme/colors';
import { SettingsSheetModal } from './SettingsSheetModal';

export interface AppearanceThemeModalProps {
  visible: boolean;
  onClose: () => void;
}

const THEME_MODE_OPTIONS: Array<{
  mode: ThemeMode;
  icon: string;
  label: string;
}> = [
  { mode: 'system', icon: '🌓', label: '跟隨系統' },
  { mode: 'light', icon: '☀️', label: '淺色' },
  { mode: 'dark', icon: '🌙', label: '深色' },
];

export const AppearanceThemeModal: React.FC<AppearanceThemeModalProps> = ({
  visible,
  onClose,
}) => {
  const {
    themeMode,
    themePreset,
    themePresetOption,
    isDark,
    colors,
    setThemeMode,
    setThemePreset,
  } = useTheme();

  const modeBadgeLabel =
    themeMode === 'dark' ? '深色' : themeMode === 'light' ? '淺色' : '跟隨系統';

  const headerBadge = (
    <View
      style={[
        styles.headerBadge,
        {
          backgroundColor: colors.brand.primarySubtle,
          borderColor: colors.brand.primaryBorder,
        },
      ]}
    >
      <Text
        style={[styles.headerBadgeText, { color: colors.brand.primaryText }]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.08}
      >
        {themePresetOption.icon} {themePresetOption.shortLabel} · {modeBadgeLabel}
      </Text>
    </View>
  );

  return (
    <SettingsSheetModal
      visible={visible}
      onClose={onClose}
      title="🎨 佈景主題與外觀"
      subtitle="挑選專屬配色與明暗風格，即時套用於全介面（僅影響本裝置）"
      headerRight={headerBadge}
    >
      {/* 區塊一：明暗模式三選一 */}
      <Text style={[styles.sectionLabel, { color: colors.text.secondary }]}>
        明暗模式
      </Text>
      <View style={styles.modeRow}>
        {THEME_MODE_OPTIONS.map((opt) => {
          const isSelected = themeMode === opt.mode;
          return (
            <TouchableOpacity
              key={opt.mode}
              style={[
                styles.modeChip,
                {
                  backgroundColor: isSelected
                    ? colors.brand.primarySubtle
                    : colors.background.cardSubtle,
                  borderColor: isSelected
                    ? colors.brand.primary
                    : colors.border.default,
                },
              ]}
              onPress={() => setThemeMode(opt.mode)}
              activeOpacity={0.75}
            >
              <Text style={styles.modeChipIcon}>{opt.icon}</Text>
              <Text
                style={[
                  styles.modeChipText,
                  {
                    color: isSelected
                      ? colors.brand.primaryText
                      : colors.text.primary,
                    fontWeight: isSelected ? '700' : '600',
                  },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                maxFontSizeMultiplier={1.06}
              >
                {opt.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <View
        style={[
          styles.tipBox,
          {
            backgroundColor: colors.background.cardSubtle,
            borderColor: colors.border.default,
          },
        ]}
      >
        <Text style={[styles.tipText, { color: colors.text.secondary }]}>
          💡 貼心技巧：長按首頁右上角明暗鈕，不用進設定也能快速開啟本面板換色。
        </Text>
      </View>

      {/* 區塊二：五款精選佈景主題 */}
      <Text
        style={[
          styles.sectionLabel,
          { color: colors.text.secondary, marginTop: 16 },
        ]}
      >
        精選佈景主題
      </Text>
      <View style={styles.presetList}>
        {THEME_PRESET_OPTIONS.map((opt) => {
          const isSelected = themePreset === opt.id;
          const swatch = isDark ? opt.preview.dark : opt.preview.light;
          const isDefault = opt.id === DEFAULT_THEME_PRESET;

          return (
            <TouchableOpacity
              key={opt.id}
              style={[
                styles.presetCard,
                {
                  backgroundColor: isSelected
                    ? colors.brand.primarySubtle
                    : colors.background.card,
                  borderColor: isSelected
                    ? colors.brand.primary
                    : colors.border.default,
                },
              ]}
              onPress={() => setThemePreset(opt.id)}
              activeOpacity={0.78}
            >
              {/* 三色調色盤預覽圓點 */}
              <View
                style={[
                  styles.swatchContainer,
                  {
                    backgroundColor: swatch.canvas,
                    borderColor: colors.border.strong,
                  },
                ]}
              >
                <View style={styles.swatchDotsRow}>
                  <View
                    style={[styles.swatchDot, { backgroundColor: swatch.hero }]}
                  />
                  <View
                    style={[
                      styles.swatchDot,
                      styles.swatchDotOverlap,
                      {
                        backgroundColor: swatch.primary,
                        borderColor: swatch.canvas,
                      },
                    ]}
                  />
                </View>
              </View>

              {/* 主題名稱與簡介 */}
              <View style={styles.presetTextCol}>
                <View style={styles.presetTitleRow}>
                  <Text
                    style={[
                      styles.presetTitle,
                      {
                        color: isSelected
                          ? colors.brand.primaryText
                          : colors.text.primary,
                      },
                    ]}
                  >
                    {opt.icon} {opt.label}
                  </Text>
                  {isDefault && (
                    <View
                      style={[
                        styles.defaultTag,
                        {
                          backgroundColor: colors.background.cardSubtle,
                          borderColor: colors.border.default,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.defaultTagText,
                          { color: colors.text.secondary },
                        ]}
                        maxFontSizeMultiplier={1.08}
                      >
                        預設
                      </Text>
                    </View>
                  )}
                </View>
                <Text
                  style={[
                    styles.presetDesc,
                    { color: colors.text.secondary },
                  ]}
                >
                  {opt.description}
                </Text>
              </View>

              {/* 選中狀態打勾 */}
              <View
                style={[
                  styles.checkCircle,
                  {
                    backgroundColor: isSelected
                      ? colors.brand.primary
                      : 'transparent',
                    borderColor: isSelected
                      ? colors.brand.primary
                      : colors.border.strong,
                  },
                ]}
              >
                {isSelected && (
                  <Text
                    style={[
                      styles.checkMark,
                      { color: colors.brand.onPrimary },
                    ]}
                  >
                    ✓
                  </Text>
                )}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* 區塊三：即時視覺預覽小卡 */}
      <Text
        style={[
          styles.sectionLabel,
          { color: colors.text.secondary, marginTop: 16 },
        ]}
      >
        即時排版預覽
      </Text>
      <View
        style={[
          styles.previewShell,
          {
            backgroundColor: colors.background.canvas,
            borderColor: colors.border.default,
          },
        ]}
      >
        <View
          style={[
            styles.previewHeroBar,
            { backgroundColor: colors.brand.heroBg },
          ]}
        >
          <View>
            <Text
              style={[
                styles.previewHeroLabel,
                { color: colors.brand.heroSubtext },
              ]}
            >
              本月結餘預覽
            </Text>
            <Text
              style={[
                styles.previewHeroAmount,
                { color: colors.brand.onPrimary },
              ]}
            >
              NT$ 24,580
            </Text>
          </View>
          <View
            style={[
              styles.previewHeroPill,
              { backgroundColor: 'rgba(255, 255, 255, 0.2)' },
            ]}
          >
            <Text
              style={[
                styles.previewHeroPillText,
                { color: colors.brand.onPrimary },
              ]}
            >
              {themePresetOption.icon} {themePresetOption.shortLabel}
            </Text>
          </View>
        </View>

        <View
          style={[
            styles.previewTxCard,
            {
              backgroundColor: colors.background.card,
              borderColor: colors.border.default,
            },
          ]}
        >
          <Text style={styles.previewTxEmoji}>☕</Text>
          <View style={styles.previewTxMain}>
            <Text
              style={[styles.previewTxTitle, { color: colors.text.primary }]}
              numberOfLines={1}
            >
              全家日常採買 · 鮮奶與早餐
            </Text>
            <Text
              style={[styles.previewTxSub, { color: colors.text.muted }]}
              numberOfLines={1}
            >
              今天 08:30 · 💳 常用卡片
            </Text>
          </View>
          <View style={styles.previewTxRight}>
            <Text
              style={[
                styles.previewTxAmount,
                { color: colors.status.expense },
              ]}
            >
              -$185
            </Text>
            <View
              style={[
                styles.previewAccentTag,
                {
                  backgroundColor: colors.brand.primarySubtle,
                  borderColor: colors.brand.primaryBorder,
                },
              ]}
            >
              <Text
                style={[
                  styles.previewAccentTagText,
                  { color: colors.brand.primaryText },
                ]}
              >
                家庭公帳
              </Text>
            </View>
          </View>
        </View>
      </View>
    </SettingsSheetModal>
  );
};

const styles = StyleSheet.create({
  headerBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  headerBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modeChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 11,
    paddingHorizontal: 4,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  modeChipIcon: {
    fontSize: 13,
  },
  modeChipText: {
    fontSize: 12.5,
    flexShrink: 1,
  },
  tipBox: {
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  tipText: {
    fontSize: 12,
    lineHeight: 18,
  },
  presetList: {
    gap: 10,
  },
  presetCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1.5,
    gap: 12,
  },
  swatchContainer: {
    width: 46,
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  swatchDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  swatchDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  swatchDotOverlap: {
    marginLeft: -6,
    borderWidth: 1.5,
  },
  presetTextCol: {
    flex: 1,
    minWidth: 0,
  },
  presetTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  presetTitle: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
  },
  defaultTag: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  defaultTagText: {
    fontSize: 10,
    fontWeight: '700',
  },
  presetDesc: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 3,
  },
  checkCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  checkMark: {
    fontSize: 13,
    fontWeight: '800',
  },
  previewShell: {
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
  },
  previewHeroBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    gap: 8,
  },
  previewHeroLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  previewHeroAmount: {
    fontSize: 18,
    fontWeight: '800',
    marginTop: 2,
  },
  previewHeroPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  previewHeroPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  previewTxCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 10,
  },
  previewTxEmoji: {
    fontSize: 22,
  },
  previewTxMain: {
    flex: 1,
    minWidth: 0,
  },
  previewTxTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  previewTxSub: {
    fontSize: 11,
    marginTop: 2,
  },
  previewTxRight: {
    alignItems: 'flex-end',
    gap: 4,
    flexShrink: 0,
  },
  previewTxAmount: {
    fontSize: 14,
    fontWeight: '700',
  },
  previewAccentTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  previewAccentTagText: {
    fontSize: 10,
    fontWeight: '700',
  },
});
