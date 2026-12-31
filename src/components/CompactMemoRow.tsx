import React, { useMemo } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './common/Text';
import {
  getSearchHighlightTextStyle,
  renderHighlightedNodes,
} from './common/HighlightText';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { CompactMemoBadgeTone, CompactMemoDisplayData } from '../lib/compactMemoSummary';

export interface CompactMemoRowProps {
  data: CompactMemoDisplayData;
  variant: 'pinned_board' | 'daily_list';
  searchQuery?: string;
  isLastInGroup?: boolean;
  isLastViewed?: boolean;
  expandable?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
}

/**
 * 明細頁「全部」視圖專用 1～2 行精簡記事列：
 * - pinned_board：頂部「📌 置頂與進行中」看板內項目
 * - daily_list：按日帳頁大卡片內之非置頂記事（左側細色條與消費明細視覺齊平）
 */
export const CompactMemoRow: React.FC<CompactMemoRowProps> = ({
  data,
  variant,
  searchQuery,
  isLastInGroup = false,
  isLastViewed = false,
  expandable = false,
  onPress,
  onLongPress,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const highlightStyle = useMemo(() => getSearchHighlightTextStyle(isDark), [isDark]);

  const badgeColors = useMemo(
    () => getBadgeToneColors(data.statusBadge?.tone, isDark, colors),
    [data.statusBadge?.tone, isDark, colors]
  );

  const isDaily = variant === 'daily_list';
  const accentColor = data.isCompleted
    ? isDark
      ? '#34D399'
      : '#10B981'
    : isDark
    ? '#FBBF24'
    : '#F59E0B';

  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole={expandable ? 'button' : undefined}
      accessibilityHint={expandable ? '點擊展開查看與處理記事' : undefined}
      style={[
        styles.row,
        isDaily && styles.rowDaily,
        !isLastInGroup && (isDaily ? styles.rowDividerDaily : styles.rowDivider),
        isLastViewed && styles.rowLastViewed,
      ]}
    >
      {/* 按日帳頁模式顯示左側細識別色條 */}
      {isDaily && <View style={[styles.dailyAccentBar, { backgroundColor: accentColor }]} />}

      {/* 左側圖示圓框 */}
      <View
        style={[
          styles.iconCircle,
          data.isCompleted
            ? styles.iconCircleCompleted
            : data.isCollab
            ? styles.iconCircleCollab
            : styles.iconCircleDefault,
        ]}
      >
        <Text
          style={[
            styles.iconText,
            data.isCompleted && styles.iconTextCompleted,
          ]}
          maxFontSizeMultiplier={1.08}
        >
          {data.icon}
        </Text>
      </View>

      {/* 右側雙行文字區 */}
      <View style={styles.contentCol}>
        {/* 第 1 行：標題 ＋ 單一關鍵狀態膠囊 ＋ 右箭頭 */}
        <View style={styles.topLine}>
          <Text
            style={[
              styles.titleText,
              data.isCompleted && styles.titleTextCompleted,
            ]}
            numberOfLines={1}
            ellipsizeMode="tail"
            maxFontSizeMultiplier={1.12}
          >
            {renderHighlightedNodes(data.title, searchQuery, highlightStyle, 'cm-title')}
          </Text>

          {data.statusBadge && (
            <View
              style={[
                styles.statusBadge,
                {
                  backgroundColor: badgeColors.bg,
                  borderColor: badgeColors.border,
                },
              ]}
            >
              <Text
                style={[styles.statusBadgeText, { color: badgeColors.text }]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.05}
              >
                {data.statusBadge.label}
              </Text>
            </View>
          )}

          <Text
            style={[styles.chevronText, expandable && styles.chevronExpandText]}
            maxFontSizeMultiplier={1.05}
          >
            {expandable ? '▾' : '›'}
          </Text>
        </View>

        {/* 第 2 行：進度／副訊 ＋ 右側歸屬短標 */}
        <View style={styles.bottomLine}>
          <Text
            style={[
              styles.subtitleText,
              data.isCompleted && styles.subtitleTextCompleted,
            ]}
            numberOfLines={1}
            ellipsizeMode="tail"
            maxFontSizeMultiplier={1.08}
          >
            {renderHighlightedNodes(data.subtitle, searchQuery, highlightStyle, 'cm-sub')}
          </Text>

          <Text
            style={styles.ownerText}
            numberOfLines={1}
            ellipsizeMode="tail"
            maxFontSizeMultiplier={1.05}
          >
            {data.ownerLabel}
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
};

function getBadgeToneColors(
  tone: CompactMemoBadgeTone | undefined,
  isDark: boolean,
  colors: ThemeColors
): { bg: string; border: string; text: string } {
  switch (tone) {
    case 'completed':
      return {
        bg: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ECFDF5',
        border: isDark ? 'rgba(52, 211, 153, 0.45)' : '#A7F3D0',
        text: isDark ? '#6EE7B7' : '#059669',
      };
    case 'overdue':
    case 'urgent':
      return {
        bg: isDark ? 'rgba(239, 68, 68, 0.22)' : '#FEF2F2',
        border: isDark ? 'rgba(248, 113, 113, 0.48)' : '#FECACA',
        text: isDark ? '#FCA5A5' : '#DC2626',
      };
    case 'today':
      return {
        bg: isDark ? 'rgba(234, 88, 12, 0.22)' : '#FFF7ED',
        border: isDark ? 'rgba(251, 146, 60, 0.5)' : '#FDBA74',
        text: isDark ? '#FDBA74' : '#EA580C',
      };
    case 'collab':
      return {
        bg: isDark ? 'rgba(245, 158, 11, 0.22)' : '#FEF3C7',
        border: isDark ? 'rgba(251, 191, 36, 0.48)' : '#FCD34D',
        text: isDark ? '#FCD34D' : '#B45309',
      };
    case 'pinned':
      return {
        bg: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FFFBEB',
        border: isDark ? 'rgba(245, 158, 11, 0.42)' : '#FDE68A',
        text: isDark ? '#FCD34D' : '#B45309',
      };
    case 'upcoming':
    default:
      return {
        bg: colors.brand.primarySubtle,
        border: colors.brand.primaryBorder,
        text: colors.brand.primaryText,
      };
  }
}

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 9,
      minHeight: 54,
      gap: 10,
    },
    rowDaily: {
      paddingLeft: 10,
      paddingRight: 12,
    },
    rowDivider: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? colors.border.strong : '#E2E8F0',
    },
    rowDividerDaily: {
      borderBottomWidth: 1,
      borderBottomColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(148, 163, 184, 0.24)',
    },
    rowLastViewed: {
      backgroundColor: colors.brand.primarySubtle,
    },
    dailyAccentBar: {
      width: 3,
      alignSelf: 'stretch',
      borderRadius: 2,
      marginVertical: 2,
    },
    iconCircle: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    iconCircleDefault: {
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FEF3C7',
    },
    iconCircleCollab: {
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FDE68A',
    },
    iconCircleCompleted: {
      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#D1FAE5',
    },
    iconText: {
      fontSize: 16,
    },
    iconTextCompleted: {
      fontSize: 15,
      fontWeight: '800',
      color: isDark ? '#34D399' : '#059669',
    },
    contentCol: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    topLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minWidth: 0,
    },
    titleText: {
      flex: 1,
      minWidth: 0,
      fontSize: 14,
      fontWeight: '700',
      color: colors.text.primary,
    },
    titleTextCompleted: {
      color: colors.text.muted,
      fontWeight: '600',
      textDecorationLine: 'line-through',
    },
    statusBadge: {
      flexShrink: 0,
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 7,
      paddingVertical: 1.5,
    },
    statusBadgeText: {
      fontSize: 10.5,
      fontWeight: '700',
      includeFontPadding: false,
    },
    chevronText: {
      flexShrink: 0,
      fontSize: 16,
      fontWeight: '600',
      color: colors.text.muted,
      marginLeft: -2,
      lineHeight: 18,
    },
    chevronExpandText: {
      fontSize: 14,
      marginLeft: 0,
      lineHeight: 16,
    },
    bottomLine: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      minWidth: 0,
    },
    subtitleText: {
      flex: 1,
      minWidth: 0,
      fontSize: 12,
      color: colors.text.secondary,
    },
    subtitleTextCompleted: {
      color: colors.text.muted,
    },
    ownerText: {
      flexShrink: 0,
      fontSize: 11.5,
      fontWeight: '600',
      color: colors.text.muted,
      maxWidth: 108,
    },
  });
