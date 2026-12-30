import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  AppStateStatus,
  Easing,
  Platform,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from './common/Text';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';

export type SmartNoticeTone = 'danger' | 'warning' | 'teal' | 'info' | 'primary' | 'success';

export interface SmartNoticeItem {
  id: string;
  icon: string;
  tone: SmartNoticeTone;
  tickerText: string;
  expandedTitle: string;
  expandedSubtext?: string | null;
  expandedDesc?: string;
  trailingBadge?: string | null;
  actionLabel?: string;
  dismissLabel?: string;
  hasExpandableDetail?: boolean;
  onPress: () => void;
  onDismiss?: () => void;
}

export interface SmartNoticeDockProps {
  items: SmartNoticeItem[];
  isExpanded: boolean;
  onToggleExpand: () => void;
  onCollapse: () => void;
}

interface TonePalette {
  bg: string;
  border: string;
  text: string;
  iconBg: string;
  pillBg: string;
  pillText: string;
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
  dot: string;
}

const ROTATE_INTERVAL_MS = 3500;
const USE_NATIVE_DRIVER = Platform.OS !== 'web';

function getTonePalette(tone: SmartNoticeTone, isDark: boolean, colors: ThemeColors): TonePalette {
  switch (tone) {
    case 'danger':
      return {
        bg: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2',
        border: isDark ? 'rgba(248, 113, 113, 0.35)' : '#FECACA',
        text: isDark ? '#FCA5A5' : '#DC2626',
        iconBg: isDark ? 'rgba(239, 68, 68, 0.24)' : 'rgba(239, 68, 68, 0.12)',
        pillBg: isDark ? 'rgba(239, 68, 68, 0.28)' : '#DC2626',
        pillText: isDark ? '#FEE2E2' : '#FFFFFF',
        badgeBg: isDark ? 'rgba(248, 113, 113, 0.2)' : 'rgba(220, 38, 38, 0.1)',
        badgeBorder: isDark ? 'rgba(248, 113, 113, 0.38)' : 'rgba(220, 38, 38, 0.22)',
        badgeText: isDark ? '#FCA5A5' : '#DC2626',
        dot: isDark ? '#F87171' : '#EF4444',
      };
    case 'warning':
      return {
        bg: isDark ? 'rgba(245, 158, 11, 0.14)' : '#FFFBEB',
        border: isDark ? 'rgba(251, 191, 36, 0.36)' : '#FDE68A',
        text: isDark ? '#FCD34D' : '#B45309',
        iconBg: isDark ? 'rgba(245, 158, 11, 0.24)' : 'rgba(245, 158, 11, 0.15)',
        pillBg: isDark ? 'rgba(245, 158, 11, 0.28)' : '#D97706',
        pillText: isDark ? '#FEF3C7' : '#FFFFFF',
        badgeBg: isDark ? 'rgba(251, 191, 36, 0.2)' : 'rgba(217, 119, 6, 0.12)',
        badgeBorder: isDark ? 'rgba(251, 191, 36, 0.38)' : 'rgba(217, 119, 6, 0.26)',
        badgeText: isDark ? '#FCD34D' : '#B45309',
        dot: isDark ? '#FBBF24' : '#F59E0B',
      };
    case 'teal':
      return {
        bg: isDark ? 'rgba(20, 184, 166, 0.14)' : '#F0FDFA',
        border: isDark ? 'rgba(45, 212, 191, 0.36)' : '#99F6E4',
        text: isDark ? '#5EEAD4' : '#0F766E',
        iconBg: isDark ? 'rgba(20, 184, 166, 0.24)' : 'rgba(13, 148, 136, 0.12)',
        pillBg: isDark ? 'rgba(20, 184, 166, 0.28)' : '#0D9488',
        pillText: isDark ? '#CCFBF1' : '#FFFFFF',
        badgeBg: isDark ? 'rgba(45, 212, 191, 0.2)' : 'rgba(13, 148, 136, 0.12)',
        badgeBorder: isDark ? 'rgba(45, 212, 191, 0.38)' : 'rgba(13, 148, 136, 0.25)',
        badgeText: isDark ? '#5EEAD4' : '#0F766E',
        dot: isDark ? '#2DD4BF' : '#0D9488',
      };
    case 'info':
      return {
        bg: isDark ? 'rgba(14, 165, 233, 0.14)' : '#F0F9FF',
        border: isDark ? 'rgba(56, 189, 248, 0.36)' : '#BAE6FD',
        text: isDark ? '#7DD3FC' : '#0369A1',
        iconBg: isDark ? 'rgba(14, 165, 233, 0.24)' : 'rgba(2, 132, 199, 0.12)',
        pillBg: isDark ? 'rgba(14, 165, 233, 0.28)' : '#0284C7',
        pillText: isDark ? '#E0F2FE' : '#FFFFFF',
        badgeBg: isDark ? 'rgba(56, 189, 248, 0.2)' : 'rgba(2, 132, 199, 0.12)',
        badgeBorder: isDark ? 'rgba(56, 189, 248, 0.38)' : 'rgba(2, 132, 199, 0.24)',
        badgeText: isDark ? '#7DD3FC' : '#0369A1',
        dot: isDark ? '#38BDF8' : '#0284C7',
      };
    case 'success':
      return {
        bg: isDark ? 'rgba(16, 185, 129, 0.14)' : '#ECFDF5',
        border: isDark ? 'rgba(52, 211, 153, 0.36)' : '#A7F3D0',
        text: isDark ? '#6EE7B7' : '#047857',
        iconBg: isDark ? 'rgba(16, 185, 129, 0.24)' : 'rgba(5, 150, 105, 0.12)',
        pillBg: isDark ? 'rgba(16, 185, 129, 0.28)' : '#059669',
        pillText: isDark ? '#D1FAE5' : '#FFFFFF',
        badgeBg: isDark ? 'rgba(52, 211, 153, 0.2)' : 'rgba(5, 150, 105, 0.12)',
        badgeBorder: isDark ? 'rgba(52, 211, 153, 0.38)' : 'rgba(5, 150, 105, 0.24)',
        badgeText: isDark ? '#6EE7B7' : '#047857',
        dot: isDark ? '#34D399' : '#10B981',
      };
    case 'primary':
    default:
      return {
        bg: colors.brand.primarySubtle,
        border: colors.brand.primaryBorder,
        text: colors.brand.primaryText,
        iconBg: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)',
        pillBg: isDark ? colors.brand.primaryBorder : colors.brand.primary,
        pillText: isDark ? colors.brand.heroSubtext : colors.brand.onPrimary,
        badgeBg: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.06)',
        badgeBorder: colors.brand.primaryBorder,
        badgeText: colors.brand.primaryText,
        dot: colors.brand.primary,
      };
  }
}

const SmartNoticeDockComponent: React.FC<SmartNoticeDockProps> = ({
  items,
  isExpanded,
  onToggleExpand,
  onCollapse,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [isAppActive, setIsAppActive] = useState(true);

  const [slideOpacity] = useState(() => new Animated.Value(1));
  const [slideTranslateY] = useState(() => new Animated.Value(0));
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const safeIndex = items.length > 0 ? activeIndex % items.length : 0;

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      setIsAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (items.length <= 1 || isExpanded || !isAppActive) {
      activeAnimRef.current?.stop();
      slideOpacity.setValue(1);
      slideTranslateY.setValue(0);
      return;
    }

    const intervalId = setInterval(() => {
      activeAnimRef.current?.stop();
      const outAnim = Animated.parallel([
        Animated.timing(slideOpacity, {
          toValue: 0,
          duration: 160,
          easing: Easing.out(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(slideTranslateY, {
          toValue: -7,
          duration: 160,
          easing: Easing.out(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]);

      activeAnimRef.current = outAnim;
      outAnim.start(({ finished }) => {
        if (!finished) return;
        setActiveIndex((prev) => (prev + 1) % items.length);
        slideTranslateY.setValue(7);

        const inAnim = Animated.parallel([
          Animated.timing(slideOpacity, {
            toValue: 1,
            duration: 210,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(slideTranslateY, {
            toValue: 0,
            duration: 210,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]);
        activeAnimRef.current = inAnim;
        inAnim.start();
      });
    }, ROTATE_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
      activeAnimRef.current?.stop();
    };
  }, [items.length, isExpanded, isAppActive, slideOpacity, slideTranslateY]);

  if (items.length === 0) {
    return null;
  }

  const currentItem = items[safeIndex];
  const currentPalette = getTonePalette(currentItem.tone, isDark, colors);
  const canShowExpandToggle = items.length > 1 || Boolean(currentItem.hasExpandableDetail);

  return (
    <View
      style={[
        styles.dockContainer,
        isDark && styles.dockContainerDark,
      ]}
    >
      {!isExpanded ? (
        <View style={styles.collapsedRow}>
          <TouchableOpacity
            style={styles.tickerTouchArea}
            activeOpacity={0.75}
            onPress={currentItem.onPress}
          >
            <Animated.View
              style={[
                styles.tickerAnimatedRow,
                {
                  opacity: slideOpacity,
                  transform: [{ translateY: slideTranslateY }],
                },
              ]}
            >
              <View style={[styles.tickerIconBox, { backgroundColor: currentPalette.iconBg }]}>
                <Text style={styles.tickerIcon}>{currentItem.icon}</Text>
              </View>
              <Text
                style={[styles.tickerText, { color: currentPalette.text }]}
                numberOfLines={1}
                ellipsizeMode="tail"
                maxFontSizeMultiplier={1.1}
              >
                {currentItem.tickerText}
              </Text>
              {items.length === 1 && !!currentItem.trailingBadge && (
                <View
                  style={[
                    styles.collapsedTailBadge,
                    {
                      backgroundColor: currentPalette.badgeBg,
                      borderColor: currentPalette.badgeBorder,
                    },
                  ]}
                >
                  <Text
                    style={[styles.collapsedTailBadgeText, { color: currentPalette.badgeText }]}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.08}
                  >
                    {currentItem.trailingBadge}
                  </Text>
                </View>
              )}
            </Animated.View>
          </TouchableOpacity>

          {canShowExpandToggle ? (
            <TouchableOpacity
              style={[
                styles.expandToggleBtn,
                isDark && styles.expandToggleBtnDark,
              ]}
              activeOpacity={0.75}
              onPress={onToggleExpand}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
            >
              <Text
                style={styles.expandToggleText}
                numberOfLines={1}
                maxFontSizeMultiplier={1.08}
              >
                {items.length > 1 ? `${safeIndex + 1}/${items.length} ▾` : '詳情 ▾'}
              </Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.singleArrowBtn}
              activeOpacity={0.75}
              onPress={currentItem.onPress}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
            >
              <Text style={[styles.singleArrowText, { color: currentPalette.text }]} maxFontSizeMultiplier={1.08}>
                ›
              </Text>
            </TouchableOpacity>
          )}
        </View>
      ) : (
        <View style={styles.expandedContainer}>
          <View style={styles.expandedHeader}>
            <View style={styles.expandedHeaderLeft}>
              <Text style={styles.expandedHeaderIcon}>🔔</Text>
              <Text
                style={styles.expandedHeaderTitle}
                numberOfLines={1}
                maxFontSizeMultiplier={1.1}
              >
                {items.length > 1 ? `目前有 ${items.length} 項待處理提醒` : '待處理提醒詳情'}
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.collapseBtn, isDark && styles.collapseBtnDark]}
              activeOpacity={0.75}
              onPress={onToggleExpand}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={styles.collapseBtnText} maxFontSizeMultiplier={1.08}>
                收合 ▴
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.expandedList}>
            {items.map((item) => {
              const palette = getTonePalette(item.tone, isDark, colors);

              if (item.expandedDesc) {
                return (
                  <View
                    key={item.id}
                    style={[
                      styles.expandedRichCard,
                      { backgroundColor: palette.bg, borderColor: palette.border },
                    ]}
                  >
                    <View style={styles.expandedRichHeader}>
                      <View style={styles.expandedRichTitleRow}>
                        <Text style={styles.expandedRichIcon}>{item.icon}</Text>
                        <Text
                          style={[styles.expandedRichTitle, { color: palette.text }]}
                          numberOfLines={2}
                          maxFontSizeMultiplier={1.1}
                        >
                          {item.expandedTitle}
                        </Text>
                      </View>
                      {!!item.dismissLabel && !!item.onDismiss && (
                        <TouchableOpacity
                          style={[
                            styles.expandedDismissBtn,
                            { backgroundColor: palette.badgeBg, borderColor: palette.badgeBorder },
                          ]}
                          activeOpacity={0.75}
                          onPress={() => {
                            if (items.length <= 1) {
                              onCollapse();
                            }
                            item.onDismiss?.();
                          }}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        >
                          <Text
                            style={[styles.expandedDismissText, { color: palette.badgeText }]}
                            numberOfLines={1}
                            maxFontSizeMultiplier={1.08}
                          >
                            {item.dismissLabel}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    <Text
                      style={[styles.expandedRichDesc, { color: palette.text }]}
                      maxFontSizeMultiplier={1.1}
                    >
                      {item.expandedDesc}
                    </Text>

                    <View style={styles.expandedRichActionRow}>
                      <TouchableOpacity
                        style={[styles.expandedRichActionBtn, { backgroundColor: palette.pillBg }]}
                        activeOpacity={0.8}
                        onPress={() => {
                          onCollapse();
                          item.onPress();
                        }}
                      >
                        <Text
                          style={[styles.expandedRichActionText, { color: palette.pillText }]}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.08}
                        >
                          {item.actionLabel || '立即處理'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              }

              if (item.dismissLabel && item.onDismiss) {
                return (
                  <View
                    key={item.id}
                    style={[
                      styles.expandedRowCard,
                      { backgroundColor: palette.bg, borderColor: palette.border },
                    ]}
                  >
                    <TouchableOpacity
                      style={styles.expandedRowTopLine}
                      activeOpacity={0.8}
                      onPress={() => {
                        onCollapse();
                        item.onPress();
                      }}
                    >
                      <Text style={styles.expandedRowIcon}>{item.icon}</Text>
                      <Text
                        style={[
                          styles.expandedRowText,
                          styles.expandedRowTitleFlex,
                          { color: palette.text },
                        ]}
                        numberOfLines={2}
                        maxFontSizeMultiplier={1.1}
                      >
                        {item.expandedTitle}
                      </Text>
                      <View style={[styles.expandedRowPill, { backgroundColor: palette.pillBg }]}>
                        <Text
                          style={[styles.expandedRowPillText, { color: palette.pillText }]}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.08}
                        >
                          {item.actionLabel ? `${item.actionLabel} ›` : '查看 ›'}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    <View style={styles.expandedRowBottomLine}>
                      {item.expandedSubtext ? (
                        <TouchableOpacity
                          style={styles.expandedRowSubtextFlex}
                          activeOpacity={0.8}
                          onPress={() => {
                            onCollapse();
                            item.onPress();
                          }}
                        >
                          <Text
                            style={[styles.expandedRowSubtext, { color: palette.text }]}
                            numberOfLines={2}
                            maxFontSizeMultiplier={1.08}
                          >
                            {item.expandedSubtext}
                          </Text>
                        </TouchableOpacity>
                      ) : (
                        <View style={styles.expandedRowSubtextSpacer} />
                      )}
                      <TouchableOpacity
                        style={[
                          styles.expandedRowDismissBtn,
                          { backgroundColor: palette.badgeBg, borderColor: palette.badgeBorder },
                        ]}
                        activeOpacity={0.75}
                        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        onPress={() => {
                          if (items.length <= 1) {
                            onCollapse();
                          }
                          item.onDismiss?.();
                        }}
                      >
                        <Text
                          style={[styles.expandedRowBadgeText, { color: palette.badgeText }]}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.08}
                        >
                          {item.dismissLabel}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              }

              return (
                <TouchableOpacity
                  key={item.id}
                  activeOpacity={0.8}
                  onPress={() => {
                    onCollapse();
                    item.onPress();
                  }}
                  style={[
                    styles.expandedRowCard,
                    { backgroundColor: palette.bg, borderColor: palette.border },
                  ]}
                >
                  <View style={styles.expandedRowTopLine}>
                    <Text style={styles.expandedRowIcon}>{item.icon}</Text>
                    <Text
                      style={[
                        styles.expandedRowText,
                        styles.expandedRowTitleFlex,
                        { color: palette.text },
                      ]}
                      numberOfLines={2}
                      maxFontSizeMultiplier={1.1}
                    >
                      {item.expandedTitle}
                    </Text>
                    <View style={[styles.expandedRowPill, { backgroundColor: palette.pillBg }]}>
                      <Text
                        style={[styles.expandedRowPillText, { color: palette.pillText }]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.08}
                      >
                        {item.actionLabel ? `${item.actionLabel} ›` : '查看 ›'}
                      </Text>
                    </View>
                  </View>

                  {(!!item.expandedSubtext || !!item.trailingBadge) && (
                    <View style={styles.expandedRowBottomLine}>
                      {item.expandedSubtext ? (
                        <Text
                          style={[
                            styles.expandedRowSubtext,
                            styles.expandedRowSubtextFlex,
                            { color: palette.text },
                          ]}
                          numberOfLines={2}
                          maxFontSizeMultiplier={1.08}
                        >
                          {item.expandedSubtext}
                        </Text>
                      ) : (
                        <View style={styles.expandedRowSubtextSpacer} />
                      )}
                      {!!item.trailingBadge && (
                        <View
                          style={[
                            styles.expandedRowBadge,
                            styles.expandedRowBottomBadge,
                            { backgroundColor: palette.badgeBg, borderColor: palette.badgeBorder },
                          ]}
                        >
                          <Text
                            style={[styles.expandedRowBadgeText, { color: palette.badgeText }]}
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            maxFontSizeMultiplier={1.08}
                          >
                            {item.trailingBadge}
                          </Text>
                        </View>
                      )}
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      )}
    </View>
  );
};

export const SmartNoticeDock = React.memo(SmartNoticeDockComponent);

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    dockContainer: {
      backgroundColor: colors.background.card,
      borderBottomLeftRadius: 18,
      borderBottomRightRadius: 18,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderBottomWidth: 1,
      borderTopWidth: 1,
      borderColor: colors.brand.primaryBorder,
      borderTopColor: isDark ? 'rgba(255, 255, 255, 0.1)' : colors.border.subtle,
      shadowColor: colors.brand.heroBg,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.1,
      shadowRadius: 8,
      elevation: 3,
    },
    dockContainerDark: {
      backgroundColor: colors.background.card,
      shadowOpacity: 0.18,
    },
    collapsedRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 42,
      paddingHorizontal: 11,
      paddingVertical: 7,
      gap: 8,
    },
    tickerTouchArea: {
      flex: 1,
      minWidth: 0,
      justifyContent: 'center',
    },
    tickerAnimatedRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    tickerIconBox: {
      width: 24,
      height: 24,
      borderRadius: 7,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    tickerIcon: {
      fontSize: 13,
    },
    tickerText: {
      flex: 1,
      minWidth: 0,
      fontSize: 12.5,
      fontWeight: '700',
    },
    collapsedTailBadge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
      borderWidth: 1,
      flexShrink: 0,
    },
    collapsedTailBadgeText: {
      fontSize: 11,
      fontWeight: '700',
    },
    expandToggleBtn: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primaryBorder,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 9,
      paddingVertical: 4,
      flexShrink: 0,
    },
    expandToggleBtnDark: {
      backgroundColor: colors.background.cardSubtle,
    },
    expandToggleText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    singleArrowBtn: {
      paddingHorizontal: 4,
      paddingVertical: 2,
      flexShrink: 0,
    },
    singleArrowText: {
      fontSize: 15,
      fontWeight: '800',
    },
    expandedContainer: {
      paddingHorizontal: 11,
      paddingTop: 10,
      paddingBottom: 11,
      gap: 8,
    },
    expandedHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    expandedHeaderLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      minWidth: 0,
      gap: 5,
    },
    expandedHeaderIcon: {
      fontSize: 13,
    },
    expandedHeaderTitle: {
      fontSize: 12.5,
      fontWeight: '800',
      color: colors.text.primary,
      flex: 1,
      minWidth: 0,
    },
    collapseBtn: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primaryBorder,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 9,
      paddingVertical: 3.5,
      flexShrink: 0,
    },
    collapseBtnDark: {
      backgroundColor: colors.background.cardSubtle,
    },
    collapseBtnText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    expandedList: {
      gap: 7,
    },
    expandedRowCard: {
      borderRadius: 12,
      borderWidth: 1,
      paddingVertical: 8,
      paddingHorizontal: 10,
      gap: 5,
    },
    expandedRowTopLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    expandedRowTitleFlex: {
      flex: 1,
      minWidth: 0,
    },
    expandedRowBottomLine: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    expandedRowSubtextFlex: {
      flex: 1,
      minWidth: 0,
    },
    expandedRowSubtextSpacer: {
      flex: 1,
    },
    expandedRowBottomBadge: {
      maxWidth: '55%',
      flexShrink: 1,
    },
    expandedRowIcon: {
      fontSize: 14,
      flexShrink: 0,
    },
    expandedRowText: {
      fontSize: 12.5,
      fontWeight: '700',
      lineHeight: 17,
    },
    expandedRowSubtext: {
      fontSize: 11.5,
      fontWeight: '600',
      lineHeight: 15.5,
      opacity: 0.86,
    },
    expandedRowBadge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
      borderWidth: 1,
      flexShrink: 0,
    },
    expandedRowDismissBtn: {
      paddingHorizontal: 8,
      paddingVertical: 2.5,
      borderRadius: 999,
      borderWidth: 1,
      flexShrink: 0,
    },
    expandedRowBadgeText: {
      fontSize: 11,
      fontWeight: '700',
    },
    expandedRowPill: {
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 3.5,
      flexShrink: 0,
    },
    expandedRowPillText: {
      fontSize: 11,
      fontWeight: '700',
    },
    expandedRichCard: {
      borderRadius: 12,
      borderWidth: 1.2,
      padding: 11,
      gap: 7,
    },
    expandedRichHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    expandedRichTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      minWidth: 0,
      gap: 6,
    },
    expandedRichIcon: {
      fontSize: 15,
      flexShrink: 0,
    },
    expandedRichTitle: {
      flex: 1,
      minWidth: 0,
      fontSize: 13,
      fontWeight: '800',
    },
    expandedDismissBtn: {
      paddingHorizontal: 8,
      paddingVertical: 3.5,
      borderRadius: 8,
      borderWidth: 1,
      flexShrink: 0,
    },
    expandedDismissText: {
      fontSize: 11,
      fontWeight: '700',
    },
    expandedRichDesc: {
      fontSize: 12,
      lineHeight: 17.5,
      fontWeight: '500',
    },
    expandedRichActionRow: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
    },
    expandedRichActionBtn: {
      borderRadius: 9,
      paddingVertical: 6.5,
      paddingHorizontal: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    expandedRichActionText: {
      fontSize: 12,
      fontWeight: '700',
    },
  });
