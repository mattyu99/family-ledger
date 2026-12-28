import React, { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import {
  ScrollView,
  ScrollViewProps,
  Platform,
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  NativeSyntheticEvent,
  NativeScrollEvent,
  LayoutChangeEvent,
  StyleProp,
  ViewStyle,
} from 'react-native';
import { useTheme } from '../theme/ThemeContext';

const SCROLL_EDGE_THRESHOLD = 4;

export interface HorizontalScrollViewProps extends ScrollViewProps {
  /** 是否在左右邊緣顯示動態滑動提示（微遮罩 + 可點擊快滑箭頭） */
  showScrollHints?: boolean;
  /** 邊緣微遮罩融合的背景色，預設取目前主題的 colors.background.card */
  scrollHintBgColor?: string;
  /** 啟用 showScrollHints 時外層容器額外樣式 */
  containerStyle?: StyleProp<ViewStyle>;
  /** 點擊箭頭按鈕時單次平滑捲動的視口寬度比例（預設 0.65，最少 120px） */
  scrollHintStepRatio?: number;
}

/**
 * 跨平台橫向滾動組件
 * - Mobile Native (iOS / Android): 保持 100% 原生流暢 ScrollView
 * - Web (Desktop & Mobile):
 *   1. 支援一般滑鼠滾輪水平轉向（直向滾輪自動轉為橫向滑動）
 *   2. 支援滑鼠按住拖曳（Mouse Drag-to-Scroll，拖曳時自動防範誤觸子項目按鈕）
 *   3. 支援觸控板原生水平慣性滑動
 *   4. 支援行動網頁 touch-action 水平軸向流暢滑動
 * - 可選啟用 showScrollHints：動態偵測左右溢出狀態，顯示邊緣微遮罩與可點擊快滑小圓鈕
 */
export const HorizontalScrollView = forwardRef<ScrollView, HorizontalScrollViewProps>(
  (
    {
      children,
      style,
      contentContainerStyle,
      nestedScrollEnabled = true,
      showScrollHints = false,
      scrollHintBgColor,
      containerStyle,
      scrollHintStepRatio = 0.65,
      onLayout,
      onContentSizeChange,
      onScroll,
      scrollEventThrottle,
      ...restProps
    },
    forwardedRef
  ) => {
    const { isDark, colors } = useTheme();
    const innerRef = useRef<ScrollView | null>(null);
    const layoutWidthRef = useRef(0);
    const contentWidthRef = useRef(0);
    const scrollXRef = useRef(0);
    const scrollAnimFrameRef = useRef<number | null>(null);

    const [canScrollLeft, setCanScrollLeft] = useState(false);
    const [canScrollRight, setCanScrollRight] = useState(false);

    const setRef = (node: ScrollView | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef) {
        (forwardedRef as React.MutableRefObject<ScrollView | null>).current = node;
      }
    };

    const getDomNode = (): HTMLElement | null => {
      if (!innerRef.current) return null;
      const current = innerRef.current as any;
      if (typeof current.getScrollableNode === 'function') {
        return current.getScrollableNode();
      }
      if (current instanceof HTMLElement) {
        return current;
      }
      return null;
    };

    const recomputeScrollHints = useCallback(() => {
      if (!showScrollHints) {
        setCanScrollLeft(false);
        setCanScrollRight(false);
        return;
      }
      const layoutW = layoutWidthRef.current;
      const contentW = contentWidthRef.current;
      const scrollX = scrollXRef.current;

      if (layoutW <= 0 || contentW <= layoutW + SCROLL_EDGE_THRESHOLD) {
        setCanScrollLeft(false);
        setCanScrollRight(false);
        return;
      }

      const nextLeft = scrollX > SCROLL_EDGE_THRESHOLD;
      const nextRight = scrollX < contentW - layoutW - SCROLL_EDGE_THRESHOLD;
      setCanScrollLeft((prev) => (prev === nextLeft ? prev : nextLeft));
      setCanScrollRight((prev) => (prev === nextRight ? prev : nextRight));
    }, [showScrollHints]);

    const handleLayout = (e: LayoutChangeEvent) => {
      layoutWidthRef.current = e.nativeEvent.layout.width;
      onLayout?.(e);
      recomputeScrollHints();
    };

    const handleContentSizeChange = (w: number, h: number) => {
      contentWidthRef.current = w;
      onContentSizeChange?.(w, h);
      if (Platform.OS === 'web') {
        const node = getDomNode();
        if (node) {
          layoutWidthRef.current = node.clientWidth;
          contentWidthRef.current = Math.max(w, node.scrollWidth);
          if (node.scrollLeft > 0) {
            const maxScroll = Math.max(0, node.scrollWidth - node.clientWidth);
            if (node.scrollLeft > maxScroll) {
              node.scrollLeft = maxScroll;
            }
          }
          scrollXRef.current = node.scrollLeft;
        }
      }
      recomputeScrollHints();
    };

    const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
      scrollXRef.current = contentOffset.x;
      if (layoutMeasurement?.width > 0) {
        layoutWidthRef.current = layoutMeasurement.width;
      }
      if (contentSize?.width > 0) {
        contentWidthRef.current = contentSize.width;
      }
      onScroll?.(e);
      recomputeScrollHints();
    };

    const handleHintPress = (direction: 'left' | 'right') => {
      if (Platform.OS === 'web') {
        const node = getDomNode();
        if (node) {
          const layoutW = node.clientWidth || layoutWidthRef.current || 280;
          const contentW = node.scrollWidth || contentWidthRef.current;
          const maxScroll = Math.max(0, contentW - layoutW);
          const startX = node.scrollLeft;
          const step = Math.max(120, Math.round(layoutW * scrollHintStepRatio));
          const targetX =
            direction === 'right'
              ? Math.min(maxScroll, startX + step)
              : Math.max(0, startX - step);

          if (Math.abs(targetX - startX) < 1) return;

          if (scrollAnimFrameRef.current !== null) {
            cancelAnimationFrame(scrollAnimFrameRef.current);
            scrollAnimFrameRef.current = null;
          }

          const duration = 220;
          const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const animate = (now: number) => {
            const elapsed = now - startTime;
            const t = Math.min(1, elapsed / duration);
            // easeOutCubic
            const eased = 1 - Math.pow(1 - t, 3);
            node.scrollLeft = startX + (targetX - startX) * eased;
            layoutWidthRef.current = node.clientWidth;
            contentWidthRef.current = node.scrollWidth;
            scrollXRef.current = node.scrollLeft;
            recomputeScrollHints();
            if (t < 1) {
              scrollAnimFrameRef.current = requestAnimationFrame(animate);
            } else {
              scrollAnimFrameRef.current = null;
            }
          };
          scrollAnimFrameRef.current = requestAnimationFrame(animate);
          return;
        }
      }

      const layoutW = layoutWidthRef.current || 280;
      const contentW = contentWidthRef.current;
      const maxScroll = Math.max(0, contentW - layoutW);
      const step = Math.max(120, Math.round(layoutW * scrollHintStepRatio));
      const targetX =
        direction === 'right'
          ? Math.min(maxScroll, scrollXRef.current + step)
          : Math.max(0, scrollXRef.current - step);

      innerRef.current?.scrollTo({ x: targetX, animated: true });
    };

    useEffect(() => {
      return () => {
        if (scrollAnimFrameRef.current !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(scrollAnimFrameRef.current);
          scrollAnimFrameRef.current = null;
        }
      };
    }, []);

    useEffect(() => {
      if (Platform.OS !== 'web') return;

      let cleanupListeners: (() => void) | undefined;

      const attach = () => {
        const node = getDomNode();
        if (!node) return false;

        // 設定初始 Web 樣式
        node.style.cursor = 'grab';
        (node.style as any).touchAction = 'pan-x pan-y';
        (node.style as any).webkitOverflowScrolling = 'touch';

        const syncHintsFromDom = () => {
          if (!showScrollHints) return;
          layoutWidthRef.current = node.clientWidth;
          contentWidthRef.current = node.scrollWidth;
          scrollXRef.current = node.scrollLeft;
          recomputeScrollHints();
        };

        // 1. 滑鼠滾輪事件：將垂直滾輪 deltaY 轉換為水平滾動 scrollLeft
        const handleWheel = (e: WheelEvent) => {
          const maxScrollLeft = node.scrollWidth - node.clientWidth;
          if (maxScrollLeft <= 0) return;

          if (scrollAnimFrameRef.current !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(scrollAnimFrameRef.current);
            scrollAnimFrameRef.current = null;
          }

          // 若為觸控板水平雙指手勢 (|deltaX| > |deltaY|)，讓瀏覽器原生平滑慣性滾動處理
          if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
            return;
          }

          let delta = e.deltaY;
          if (delta === 0) return;

          if (e.deltaMode === 1) {
            delta *= 33; // DOM_DELTA_LINE
          } else if (e.deltaMode === 2) {
            delta *= node.clientWidth; // DOM_DELTA_PAGE
          }

          const canLeft = node.scrollLeft > 0 && delta < 0;
          const canRight = node.scrollLeft < maxScrollLeft - 1 && delta > 0;

          if (canLeft || canRight) {
            e.preventDefault();
            node.scrollLeft += delta;
            syncHintsFromDom();
          }
        };

        // 2. 滑鼠拖曳 (Drag-to-Scroll)
        let isMouseDown = false;
        let startX = 0;
        let scrollStart = 0;
        let hasDragged = false;

        const handleMouseDown = (e: MouseEvent) => {
          // 僅限滑鼠主鍵（左鍵）
          if (e.button !== 0) return;

          // 排除表單文字輸入元素
          const targetTag = (e.target as HTMLElement)?.tagName?.toLowerCase();
          if (targetTag === 'input' || targetTag === 'textarea' || targetTag === 'select') {
            return;
          }

          // 排除觸控產生的模擬滑鼠事件
          if ((e as any).sourceCapabilities?.firesTouchEvents) {
            return;
          }

          if (node.scrollWidth <= node.clientWidth) return;

          if (scrollAnimFrameRef.current !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(scrollAnimFrameRef.current);
            scrollAnimFrameRef.current = null;
          }

          isMouseDown = true;
          hasDragged = false;
          startX = e.pageX;
          scrollStart = node.scrollLeft;

          window.addEventListener('mousemove', handleMouseMove, { passive: false });
          window.addEventListener('mouseup', handleMouseUp);
        };

        const handleMouseMove = (e: MouseEvent) => {
          if (!isMouseDown) return;

          const dx = e.pageX - startX;
          if (Math.abs(dx) > 4) {
            hasDragged = true;
            e.preventDefault();
            node.style.cursor = 'grabbing';
            node.style.userSelect = 'none';
          }

          if (hasDragged) {
            node.scrollLeft = scrollStart - dx;
            syncHintsFromDom();
          }
        };

        const handleMouseUp = () => {
          if (!isMouseDown) return;
          isMouseDown = false;

          window.removeEventListener('mousemove', handleMouseMove);
          window.removeEventListener('mouseup', handleMouseUp);

          node.style.cursor = 'grab';
          node.style.userSelect = '';

          if (hasDragged) {
            // 在 capture 階段攔截隨後的 click 事件，防止拖曳放開時誤點選卡片或按鈕
            const preventClick = (e: MouseEvent) => {
              e.stopPropagation();
              e.stopImmediatePropagation();
              e.preventDefault();
              window.removeEventListener('click', preventClick, true);
            };
            window.addEventListener('click', preventClick, true);
            setTimeout(() => {
              window.removeEventListener('click', preventClick, true);
            }, 150);
          }
        };

        node.addEventListener('wheel', handleWheel, { passive: false });
        node.addEventListener('mousedown', handleMouseDown);

        let resizeObserver: ResizeObserver | null = null;
        if (showScrollHints) {
          node.addEventListener('scroll', syncHintsFromDom, { passive: true });
          syncHintsFromDom();
          if (typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(syncHintsFromDom);
            resizeObserver.observe(node);
            if (node.firstElementChild) {
              resizeObserver.observe(node.firstElementChild);
            }
          }
        }

        cleanupListeners = () => {
          node.removeEventListener('wheel', handleWheel);
          node.removeEventListener('mousedown', handleMouseDown);
          if (showScrollHints) {
            node.removeEventListener('scroll', syncHintsFromDom);
          }
          if (resizeObserver) {
            resizeObserver.disconnect();
          }
          window.removeEventListener('mousemove', handleMouseMove);
          window.removeEventListener('mouseup', handleMouseUp);
        };

        return true;
      };

      if (!attach()) {
        const timer = setTimeout(attach, 80);
        return () => {
          clearTimeout(timer);
          if (cleanupListeners) cleanupListeners();
        };
      }

      return () => {
        if (cleanupListeners) cleanupListeners();
      };
    }, [showScrollHints, recomputeScrollHints]);

    if (!showScrollHints) {
      return (
        <ScrollView
          ref={setRef}
          horizontal
          nestedScrollEnabled={nestedScrollEnabled}
          style={[webStyles.scrollView, style]}
          contentContainerStyle={contentContainerStyle}
          {...restProps}
          onLayout={handleLayout}
          onContentSizeChange={handleContentSizeChange}
          onScroll={onScroll}
          scrollEventThrottle={onScroll ? (scrollEventThrottle ?? 16) : undefined}
        >
          {children}
        </ScrollView>
      );
    }

    const hintBg = scrollHintBgColor || colors.background.card;
    const hintBtnBg = isDark ? colors.background.cardSubtle : colors.background.card;
    const hintBtnBorder = isDark ? colors.brand.primaryBorder : colors.border.strong;

    return (
      <View style={[hintStyles.wrapper, containerStyle, style]}>
        <ScrollView
          ref={setRef}
          horizontal
          nestedScrollEnabled={nestedScrollEnabled}
          style={webStyles.scrollView}
          contentContainerStyle={contentContainerStyle}
          {...restProps}
          onLayout={handleLayout}
          onContentSizeChange={handleContentSizeChange}
          onScroll={handleScroll}
          scrollEventThrottle={scrollEventThrottle ?? (onScroll ? 16 : 64)}
        >
          {children}
        </ScrollView>

        {canScrollLeft && (
          <View style={[hintStyles.edgeWrap, hintStyles.edgeLeft]} pointerEvents="box-none">
            {Platform.OS === 'web' ? (
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  {
                    // @ts-ignore web-only gradient
                    backgroundImage: `linear-gradient(to right, ${hintBg} 45%, transparent 100%)`,
                  } as any,
                ]}
              />
            ) : (
              <>
                <View
                  pointerEvents="none"
                  style={[hintStyles.nativeFadeOuter, hintStyles.edgeLeft, { backgroundColor: hintBg }]}
                />
                <View
                  pointerEvents="none"
                  style={[hintStyles.nativeFadeInnerLeft, { backgroundColor: hintBg }]}
                />
              </>
            )}
            <TouchableOpacity
              testID="horizontal-scroll-hint-left"
              accessibilityRole="button"
              accessibilityLabel="向左滑動查看更多選項"
              activeOpacity={0.75}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              onPress={() => handleHintPress('left')}
              style={[
                hintStyles.hintBtn,
                {
                  backgroundColor: hintBtnBg,
                  borderColor: hintBtnBorder,
                  shadowOpacity: isDark ? 0.35 : 0.14,
                },
              ]}
            >
              <Text
                style={[hintStyles.hintGlyph, { color: colors.brand.primaryText }]}
                maxFontSizeMultiplier={1.08}
              >
                ‹
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {canScrollRight && (
          <View style={[hintStyles.edgeWrap, hintStyles.edgeRight]} pointerEvents="box-none">
            {Platform.OS === 'web' ? (
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  {
                    // @ts-ignore web-only gradient
                    backgroundImage: `linear-gradient(to left, ${hintBg} 45%, transparent 100%)`,
                  } as any,
                ]}
              />
            ) : (
              <>
                <View
                  pointerEvents="none"
                  style={[hintStyles.nativeFadeOuter, hintStyles.edgeRight, { backgroundColor: hintBg }]}
                />
                <View
                  pointerEvents="none"
                  style={[hintStyles.nativeFadeInnerRight, { backgroundColor: hintBg }]}
                />
              </>
            )}
            <TouchableOpacity
              testID="horizontal-scroll-hint-right"
              accessibilityRole="button"
              accessibilityLabel="向右滑動查看更多選項"
              activeOpacity={0.75}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              onPress={() => handleHintPress('right')}
              style={[
                hintStyles.hintBtn,
                {
                  backgroundColor: hintBtnBg,
                  borderColor: hintBtnBorder,
                  shadowOpacity: isDark ? 0.35 : 0.14,
                },
              ]}
            >
              <Text
                style={[hintStyles.hintGlyph, { color: colors.brand.primaryText }]}
                maxFontSizeMultiplier={1.08}
              >
                ›
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  }
);

HorizontalScrollView.displayName = 'HorizontalScrollView';

const hintStyles = StyleSheet.create({
  wrapper: {
    position: 'relative',
    justifyContent: 'center',
    minWidth: 0,
  },
  edgeWrap: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 34,
    justifyContent: 'center',
    zIndex: 2,
  },
  edgeLeft: {
    left: 0,
    alignItems: 'flex-start',
  },
  edgeRight: {
    right: 0,
    alignItems: 'flex-end',
  },
  nativeFadeOuter: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 14,
    opacity: 0.92,
  },
  nativeFadeInnerLeft: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 14,
    width: 12,
    opacity: 0.45,
  },
  nativeFadeInnerRight: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 14,
    width: 12,
    opacity: 0.45,
  },
  hintBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
    elevation: 3,
  },
  hintGlyph: {
    fontSize: 16,
    lineHeight: 18,
    fontWeight: '800',
    includeFontPadding: false,
    marginTop: -1,
    textAlign: 'center',
  },
});

const webStyles = StyleSheet.create({
  scrollView: Platform.select({
    web: {
      touchAction: 'pan-x pan-y',
      // @ts-ignore
      WebkitOverflowScrolling: 'touch',
    } as any,
    default: {},
  }),
});

