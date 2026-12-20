import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Image,
  Linking,
  Modal,
  PanResponder,
  Platform,
  StatusBar,
  StyleSheet,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { Text } from './common/Text';
import { isPdfReceipt, extractReceiptFileName } from '../lib/receiptStorage';
import { showAlert } from '../lib/alert';
import { useTheme } from '../theme/ThemeContext';

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;
const ZOOM_STEP = 0.5;
const DOUBLE_TAP_DELAY_MS = 280;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const getTouchDistance = (touches: GestureResponderEvent['nativeEvent']['touches']): number => {
  if (!touches || touches.length < 2) return 0;
  const dx = touches[0].pageX - touches[1].pageX;
  const dy = touches[0].pageY - touches[1].pageY;
  return Math.hypot(dx, dy);
};

const getNowTimestamp = (evt?: GestureResponderEvent): number => {
  const nativeTs = evt?.nativeEvent?.timestamp;
  if (typeof nativeTs === 'number' && Number.isFinite(nativeTs) && nativeTs > 0) {
    return nativeTs;
  }
  return Date.now();
};

const getHeaderPaddingTop = (): number => {
  if (Platform.OS === 'ios') return 56;
  if (Platform.OS === 'android') {
    return Math.max(StatusBar.currentHeight || 0, 38) + 12;
  }
  return 16;
};

const getFooterPaddingBottom = (): number => {
  if (Platform.OS === 'ios') return 28;
  if (Platform.OS === 'android') return 24;
  return 16;
};

interface ZoomableImageCanvasProps {
  imageUrl: string;
  initialWidth: number;
  initialHeight: number;
  footerPaddingBottom: number;
  onClose: () => void;
}

const ZoomableImageCanvas: React.FC<ZoomableImageCanvasProps> = ({
  imageUrl,
  initialWidth,
  initialHeight,
  footerPaddingBottom,
  onClose,
}) => {
  const { colors } = useTheme();

  const [viewport, setViewport] = useState<{ width: number; height: number }>({
    width: Math.max(initialWidth, 320),
    height: Math.max(initialHeight - 200, 260),
  });
  const [zoomPercent, setZoomPercent] = useState<number>(100);

  const [scaleAnim] = useState(() => new Animated.Value(1));
  const [txAnim] = useState(() => new Animated.Value(0));
  const [tyAnim] = useState(() => new Animated.Value(0));

  const viewportRef = useRef(viewport);
  const scaleRef = useRef(1);
  const txRef = useRef(0);
  const tyRef = useRef(0);
  const lastTapTimeRef = useRef(0);
  const gestureRef = useRef({
    isPinching: false,
    initialDistance: 0,
    initialScale: 1,
    initialTx: 0,
    initialTy: 0,
    panStartTx: 0,
    panStartTy: 0,
    moved: false,
  });

  useEffect(() => {
    viewportRef.current = viewport;
  }, [viewport]);

  const clampTranslation = useCallback((x: number, y: number, scale: number) => {
    const vp = viewportRef.current;
    const maxX = Math.max(0, (vp.width * (scale - 1)) / 2);
    const maxY = Math.max(0, (vp.height * (scale - 1)) / 2);
    return {
      x: clamp(x, -maxX, maxX),
      y: clamp(y, -maxY, maxY),
    };
  }, []);

  const applyTransformImmediate = useCallback(
    (scale: number, x: number, y: number) => {
      const clampedScale = clamp(scale, MIN_SCALE, MAX_SCALE);
      const clampedPos = clampTranslation(x, y, clampedScale);
      scaleRef.current = clampedScale;
      txRef.current = clampedPos.x;
      tyRef.current = clampedPos.y;
      scaleAnim.setValue(clampedScale);
      txAnim.setValue(clampedPos.x);
      tyAnim.setValue(clampedPos.y);
      setZoomPercent(Math.round(clampedScale * 100));
    },
    [clampTranslation, scaleAnim, txAnim, tyAnim]
  );

  const animateTransformTo = useCallback(
    (scale: number, x: number, y: number) => {
      const clampedScale = clamp(scale, MIN_SCALE, MAX_SCALE);
      const clampedPos = clampTranslation(x, y, clampedScale);
      scaleRef.current = clampedScale;
      txRef.current = clampedPos.x;
      tyRef.current = clampedPos.y;
      setZoomPercent(Math.round(clampedScale * 100));

      Animated.parallel([
        Animated.spring(scaleAnim, {
          toValue: clampedScale,
          useNativeDriver: true,
          friction: 8,
          tension: 90,
        }),
        Animated.spring(txAnim, {
          toValue: clampedPos.x,
          useNativeDriver: true,
          friction: 8,
          tension: 90,
        }),
        Animated.spring(tyAnim, {
          toValue: clampedPos.y,
          useNativeDriver: true,
          friction: 8,
          tension: 90,
        }),
      ]).start();
    },
    [clampTranslation, scaleAnim, txAnim, tyAnim]
  );

  const resetZoom = useCallback(
    (animated = true) => {
      if (animated) {
        animateTransformTo(1, 0, 0);
      } else {
        applyTransformImmediate(1, 0, 0);
      }
    },
    [animateTransformTo, applyTransformImmediate]
  );

  const stepZoom = useCallback(
    (delta: number) => {
      const current = scaleRef.current;
      const next = clamp(Math.round((current + delta) * 10) / 10, MIN_SCALE, MAX_SCALE);
      if (next <= 1.01) {
        animateTransformTo(1, 0, 0);
        return;
      }
      const ratio = current > 0 ? next / current : 1;
      animateTransformTo(next, txRef.current * ratio, tyRef.current * ratio);
    },
    [animateTransformTo]
  );

  const handleViewportLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      if (width > 0 && height > 0) {
        setViewport({ width, height });
        viewportRef.current = { width, height };
        if (scaleRef.current > 1) {
          const clamped = clampTranslation(txRef.current, tyRef.current, scaleRef.current);
          txRef.current = clamped.x;
          tyRef.current = clamped.y;
          txAnim.setValue(clamped.x);
          tyAnim.setValue(clamped.y);
        }
      }
    },
    [clampTranslation, txAnim, tyAnim]
  );

  const panHandlersRef = useRef<{
    onStartShouldSetPanResponder: () => boolean;
    onMoveShouldSetPanResponder: (evt: GestureResponderEvent, gestureState: any) => boolean;
    onPanResponderGrant: (evt: GestureResponderEvent) => void;
    onPanResponderMove: (evt: GestureResponderEvent, gestureState: any) => void;
    onPanResponderRelease: (evt: GestureResponderEvent) => void;
    onPanResponderTerminate: () => void;
  } | null>(null);

  useEffect(() => {
    panHandlersRef.current = {
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (evt, gestureState) => {
        const touchCount = evt.nativeEvent.touches?.length || 0;
        if (touchCount >= 2) return true;
        if (
          scaleRef.current > 1.02 &&
          (Math.abs(gestureState.dx) > 2 || Math.abs(gestureState.dy) > 2)
        ) {
          return true;
        }
        return false;
      },
      onPanResponderGrant: (evt) => {
        const touches = evt.nativeEvent.touches || [];
        scaleAnim.stopAnimation();
        txAnim.stopAnimation();
        tyAnim.stopAnimation();

        gestureRef.current.moved = false;
        if (touches.length >= 2) {
          gestureRef.current.isPinching = true;
          gestureRef.current.initialDistance = getTouchDistance(touches);
          gestureRef.current.initialScale = scaleRef.current;
          gestureRef.current.initialTx = txRef.current;
          gestureRef.current.initialTy = tyRef.current;
        } else {
          gestureRef.current.isPinching = false;
          gestureRef.current.panStartTx = txRef.current;
          gestureRef.current.panStartTy = tyRef.current;
        }
      },
      onPanResponderMove: (evt, gestureState) => {
        const touches = evt.nativeEvent.touches || [];
        if (touches.length >= 2) {
          const dist = getTouchDistance(touches);
          if (!gestureRef.current.isPinching || gestureRef.current.initialDistance <= 0) {
            gestureRef.current.isPinching = true;
            gestureRef.current.initialDistance = dist;
            gestureRef.current.initialScale = scaleRef.current;
            gestureRef.current.initialTx = txRef.current;
            gestureRef.current.initialTy = tyRef.current;
            gestureRef.current.moved = true;
            return;
          }
          if (dist > 0) {
            gestureRef.current.moved = true;
            const nextScale = clamp(
              gestureRef.current.initialScale * (dist / gestureRef.current.initialDistance),
              MIN_SCALE,
              MAX_SCALE
            );
            const ratio =
              gestureRef.current.initialScale > 0
                ? nextScale / gestureRef.current.initialScale
                : 1;
            applyTransformImmediate(
              nextScale,
              gestureRef.current.initialTx * ratio,
              gestureRef.current.initialTy * ratio
            );
          }
          return;
        }

        if (gestureRef.current.isPinching) {
          // 由雙指切回單指時，重設單指拖曳基準以避免畫面瞬間跳動
          gestureRef.current.isPinching = false;
          gestureRef.current.panStartTx = txRef.current - gestureState.dx;
          gestureRef.current.panStartTy = tyRef.current - gestureState.dy;
          return;
        }

        if (Math.abs(gestureState.dx) > 5 || Math.abs(gestureState.dy) > 5) {
          gestureRef.current.moved = true;
        }

        if (scaleRef.current > 1.02) {
          applyTransformImmediate(
            scaleRef.current,
            gestureRef.current.panStartTx + gestureState.dx,
            gestureRef.current.panStartTy + gestureState.dy
          );
        }
      },
      onPanResponderRelease: (evt) => {
        const wasPinching = gestureRef.current.isPinching;
        const wasMoved = gestureRef.current.moved;
        gestureRef.current.isPinching = false;
        gestureRef.current.initialDistance = 0;

        if (wasPinching) {
          if (scaleRef.current < 1.06) {
            resetZoom(true);
          }
          return;
        }

        if (!wasMoved) {
          const now = getNowTimestamp(evt);
          if (now - lastTapTimeRef.current < DOUBLE_TAP_DELAY_MS) {
            lastTapTimeRef.current = 0;
            if (scaleRef.current > 1.05) {
              resetZoom(true);
            } else {
              const vp = viewportRef.current;
              const tapX = evt.nativeEvent.locationX ?? vp.width / 2;
              const tapY = evt.nativeEvent.locationY ?? vp.height / 2;
              const offsetX = (vp.width / 2 - tapX) * (DOUBLE_TAP_SCALE - 1);
              const offsetY = (vp.height / 2 - tapY) * (DOUBLE_TAP_SCALE - 1);
              animateTransformTo(DOUBLE_TAP_SCALE, offsetX, offsetY);
            }
          } else {
            lastTapTimeRef.current = now;
          }
        }
      },
      onPanResponderTerminate: () => {
        gestureRef.current.isPinching = false;
        gestureRef.current.initialDistance = 0;
        if (scaleRef.current < 1.06) {
          resetZoom(true);
        }
      },
    };
  }, [animateTransformTo, applyTransformImmediate, resetZoom, scaleAnim, txAnim, tyAnim]);

  const [panResponder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () =>
        panHandlersRef.current?.onStartShouldSetPanResponder() ?? true,
      onMoveShouldSetPanResponder: (evt, gestureState) =>
        panHandlersRef.current?.onMoveShouldSetPanResponder(evt, gestureState) ?? false,
      onPanResponderGrant: (evt) => {
        panHandlersRef.current?.onPanResponderGrant(evt);
      },
      onPanResponderMove: (evt, gestureState) => {
        panHandlersRef.current?.onPanResponderMove(evt, gestureState);
      },
      onPanResponderRelease: (evt) => {
        panHandlersRef.current?.onPanResponderRelease(evt);
      },
      onPanResponderTerminate: () => {
        panHandlersRef.current?.onPanResponderTerminate();
      },
    })
  );

  const handleWebWheel = useCallback(
    (event: any) => {
      if (Platform.OS !== 'web') return;
      if (typeof event?.preventDefault === 'function') {
        event.preventDefault();
      }
      const deltaY = Number(event?.nativeEvent?.deltaY ?? event?.deltaY ?? 0);
      if (deltaY === 0) return;
      stepZoom(deltaY < 0 ? 0.35 : -0.35);
    },
    [stepZoom]
  );

  const isZoomed = zoomPercent > 100;
  const imageBaseWidth = Math.max(220, viewport.width - 16);
  const imageBaseHeight = Math.max(220, viewport.height - 16);

  return (
    <>
      <View
        style={styles.imageViewport}
        onLayout={handleViewportLayout}
        {...panResponder.panHandlers}
        {...(Platform.OS === 'web' ? ({ onWheel: handleWebWheel } as any) : {})}
      >
        <Animated.View
          style={[
            styles.animatedImageWrap,
            {
              width: imageBaseWidth,
              height: imageBaseHeight,
              transform: [
                { translateX: txAnim },
                { translateY: tyAnim },
                { scale: scaleAnim },
              ],
            },
          ]}
          pointerEvents="none"
        >
          <Image
            source={{ uri: imageUrl }}
            style={{ width: imageBaseWidth, height: imageBaseHeight }}
            resizeMode="contain"
          />
        </Animated.View>
      </View>

      <View style={[styles.footerWrap, { paddingBottom: footerPaddingBottom }]}>
        <View
          style={[
            styles.zoomToolbar,
            {
              backgroundColor: colors.background.modal,
              borderColor: colors.border.default,
            },
          ]}
        >
          <TouchableOpacity
            style={[
              styles.zoomBtn,
              {
                backgroundColor: colors.background.cardSubtle,
                borderColor: colors.border.default,
                opacity: zoomPercent <= 100 ? 0.45 : 1,
              },
            ]}
            onPress={() => stepZoom(-ZOOM_STEP)}
            disabled={zoomPercent <= 100}
            activeOpacity={0.75}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel="縮小圖片"
          >
            <Text style={[styles.zoomBtnText, { color: colors.text.primary }]} maxFontSizeMultiplier={1.1}>
              −
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.zoomPercentBtn}
            onPress={() => resetZoom(true)}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="重設為原始比例"
          >
            <Text style={[styles.zoomPercentText, { color: colors.text.primary }]} maxFontSizeMultiplier={1.15}>
              {zoomPercent}%
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.zoomBtn,
              {
                backgroundColor: colors.background.cardSubtle,
                borderColor: colors.border.default,
                opacity: zoomPercent >= 400 ? 0.45 : 1,
              },
            ]}
            onPress={() => stepZoom(ZOOM_STEP)}
            disabled={zoomPercent >= 400}
            activeOpacity={0.75}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel="放大圖片"
          >
            <Text style={[styles.zoomBtnText, { color: colors.text.primary }]} maxFontSizeMultiplier={1.1}>
              ＋
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.resetBtn,
              {
                backgroundColor: isZoomed ? colors.brand.primarySubtle : colors.background.cardSubtle,
                borderColor: isZoomed ? colors.brand.primaryBorder : colors.border.default,
                opacity: isZoomed ? 1 : 0.55,
              },
            ]}
            onPress={() => resetZoom(true)}
            disabled={!isZoomed}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="還原適應螢幕大小"
          >
            <Text
              style={[
                styles.resetBtnText,
                { color: isZoomed ? colors.brand.primaryText : colors.text.secondary },
              ]}
              maxFontSizeMultiplier={1.15}
            >
              還原
            </Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={styles.footerDismissArea}
          onPress={() => {
            if (!isZoomed) {
              onClose();
            }
          }}
          activeOpacity={!isZoomed ? 0.75 : 1}
        >
          <Text style={styles.dismissHintText} maxFontSizeMultiplier={1.1}>
            {isZoomed
              ? '拖曳檢視細節 · 點「還原」回到完整大小'
              : '雙指／連點兩下放大 · 點此或右上角關閉'}
          </Text>
        </TouchableOpacity>
      </View>
    </>
  );
};

export interface ImageViewerModalProps {
  visible: boolean;
  imageUrl?: string | null;
  mimeType?: string;
  fileName?: string;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onDelete?: () => void;
}

export const ImageViewerModal: React.FC<ImageViewerModalProps> = ({
  visible,
  imageUrl,
  mimeType,
  fileName,
  title,
  subtitle,
  onClose,
  onDelete,
}) => {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { isDark, colors } = useTheme();

  if (!imageUrl) return null;

  const headerPaddingTop = getHeaderPaddingTop();
  const footerPaddingBottom = getFooterPaddingBottom();
  const isPdf = isPdfReceipt(imageUrl, mimeType, fileName);
  const displayFileName = extractReceiptFileName(imageUrl, fileName);
  const resolvedTitle = title || (isPdf ? '📄 消費收據 / PDF 憑證' : '🧾 消費收據 / 憑證照片');
  const isRemoteUrl = imageUrl.startsWith('http://') || imageUrl.startsWith('https://');
  const canOpenExternally =
    isRemoteUrl ||
    imageUrl.startsWith('blob:') ||
    imageUrl.startsWith('data:');
  const showWebIframe = Platform.OS === 'web' && canOpenExternally && windowWidth >= 768;
  const canOpenPdfNow = (Platform.OS === 'web' && canOpenExternally) || isRemoteUrl;

  const handleOpenPdfExternally = () => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.open(imageUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    Linking.openURL(imageUrl).catch(() => {
      showAlert('無法開啟檔案', '請確認裝置是否支援開啟 PDF 檔案');
    });
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent={true}
      onRequestClose={onClose}
    >
      <StatusBar
        barStyle={isDark ? 'light-content' : 'dark-content'}
        translucent
        backgroundColor="transparent"
      />
      <View style={styles.backdrop}>
        {/* 頂部操作列 */}
        <View
          style={[
            styles.header,
            {
              paddingTop: headerPaddingTop,
              backgroundColor: colors.background.modal,
              borderBottomWidth: 1,
              borderBottomColor: colors.border.default,
            },
          ]}
        >
          <View style={styles.titleBlock}>
            <Text
              style={[styles.title, { color: colors.text.primary }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.12}
            >
              {resolvedTitle}
            </Text>
            {!!subtitle && (
              <Text
                style={[styles.subtitle, { color: colors.text.muted }]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.15}
              >
                {subtitle}
              </Text>
            )}
          </View>
          <View style={styles.headerActions}>
            {!!onDelete && (
              <TouchableOpacity
                style={[
                  styles.deleteBtn,
                  {
                    backgroundColor: isDark
                      ? 'rgba(239, 68, 68, 0.22)'
                      : 'rgba(239, 68, 68, 0.10)',
                  },
                ]}
                onPress={onDelete}
                activeOpacity={0.8}
                hitSlop={{ top: 10, bottom: 10, left: 8, right: 6 }}
                accessibilityRole="button"
                accessibilityLabel={isPdf ? '移除憑證' : '移除照片'}
              >
                <Text
                  style={[
                    styles.deleteBtnText,
                    { color: isDark ? '#FCA5A5' : '#DC2626' },
                  ]}
                  maxFontSizeMultiplier={1.15}
                >
                  {isPdf ? '🗑️ 移除憑證' : '🗑️ 移除照片'}
                </Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[
                styles.closeBtn,
                {
                  backgroundColor: colors.background.cardSubtle,
                  borderWidth: 1,
                  borderColor: colors.border.default,
                },
              ]}
              onPress={onClose}
              activeOpacity={0.8}
              hitSlop={{ top: 10, bottom: 10, left: 6, right: 10 }}
              accessibilityRole="button"
              accessibilityLabel="關閉檢視"
            >
              <Text style={[styles.closeBtnText, { color: colors.text.primary }]} maxFontSizeMultiplier={1.15}>
                ✕
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* 圖片或 PDF 檢視區域 */}
        {isPdf ? (
          <>
            <View style={styles.pdfContainer}>
              {showWebIframe ? (
                <View style={styles.webPdfWrapper}>
                  <View style={styles.webPdfFrameBox}>
                    {React.createElement('iframe', {
                      src: imageUrl,
                      title: displayFileName,
                      style: {
                        width: '100%',
                        height: '100%',
                        border: 'none',
                        borderRadius: 12,
                        backgroundColor: '#FFFFFF',
                      },
                    })}
                  </View>
                  <TouchableOpacity
                    style={[styles.pdfPrimaryBtn, { backgroundColor: colors.brand.primary }]}
                    onPress={handleOpenPdfExternally}
                    activeOpacity={0.85}
                  >
                    <Text style={[styles.pdfPrimaryBtnText, { color: colors.brand.onPrimary }]} maxFontSizeMultiplier={1.15}>
                      📄 在新分頁開啟 / 下載 PDF
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View
                  style={[
                    styles.pdfCard,
                    {
                      backgroundColor: colors.background.modal,
                      borderColor: colors.border.default,
                    },
                  ]}
                >
                  <View style={styles.pdfCardIconBox}>
                    <Text style={styles.pdfCardIcon}>📄</Text>
                  </View>
                  <View
                    style={[
                      styles.pdfTypeBadge,
                      {
                        backgroundColor: colors.brand.primarySubtle,
                        borderColor: colors.brand.primaryBorder,
                      },
                    ]}
                  >
                    <Text style={[styles.pdfTypeBadgeText, { color: colors.brand.primaryText }]}>PDF 文件憑證</Text>
                  </View>
                  <Text style={[styles.pdfFileName, { color: colors.text.primary }]} numberOfLines={2} maxFontSizeMultiplier={1.15}>
                    {displayFileName}
                  </Text>
                  <Text style={[styles.pdfDescription, { color: colors.text.secondary }]} maxFontSizeMultiplier={1.15}>
                    {canOpenPdfNow
                      ? (Platform.OS === 'web'
                          ? '點擊下方按鈕可於新分頁直接閱讀、縮放、列印或下載保存此 PDF 憑證。'
                          : '可呼叫系統內建 PDF 檢視器或瀏覽器開啟閱讀、縮放、列印與分享。')
                      : '此 PDF 已選取待上傳，請先儲存記帳完成雲端同步，之後即可隨時點擊開啟閱讀或分享。'}
                  </Text>
                  {canOpenPdfNow ? (
                    <TouchableOpacity
                      style={[styles.pdfPrimaryBtn, { backgroundColor: colors.brand.primary }]}
                      onPress={handleOpenPdfExternally}
                      activeOpacity={0.85}
                    >
                      <Text style={[styles.pdfPrimaryBtnText, { color: colors.brand.onPrimary }]} maxFontSizeMultiplier={1.15}>
                        {Platform.OS === 'web'
                          ? '📄 在新分頁開啟 / 下載 PDF'
                          : '📄 使用系統檢視器開啟 PDF'}
                      </Text>
                    </TouchableOpacity>
                  ) : (
                    <View style={styles.pendingLocalHintBox}>
                      <Text style={styles.pendingLocalHintText} maxFontSizeMultiplier={1.12}>
                        💡 點擊「儲存」後即完成雲端歸檔
                      </Text>
                    </View>
                  )}
                </View>
              )}
            </View>

            <View style={[styles.footerWrap, { paddingBottom: footerPaddingBottom }]}>
              <TouchableOpacity
                style={styles.footerDismissArea}
                onPress={onClose}
                activeOpacity={0.75}
              >
                <Text style={styles.dismissHintText} maxFontSizeMultiplier={1.15}>
                  輕點此處或右上角關閉
                </Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          visible && (
            <ZoomableImageCanvas
              key={imageUrl}
              imageUrl={imageUrl}
              initialWidth={windowWidth}
              initialHeight={windowHeight}
              footerPaddingBottom={footerPaddingBottom}
              onClose={onClose}
            />
          )
        )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: '#05070B',
    justifyContent: 'space-between',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 14,
    zIndex: 10,
  },
  titleBlock: {
    flex: 1,
    marginRight: 10,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  subtitle: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  deleteBtn: {
    paddingVertical: 7,
    paddingHorizontal: 9,
    minHeight: 36,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 17,
    fontWeight: '700',
  },
  imageViewport: {
    flex: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
  },
  animatedImageWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pdfContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  webPdfWrapper: {
    width: '100%',
    maxWidth: 720,
    flex: 1,
    alignItems: 'center',
    gap: 12,
  },
  webPdfFrameBox: {
    width: '100%',
    flex: 1,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  pdfCard: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 22,
    paddingVertical: 26,
    alignItems: 'center',
  },
  pdfCardIconBox: {
    width: 68,
    height: 68,
    borderRadius: 18,
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  pdfCardIcon: {
    fontSize: 34,
  },
  pdfTypeBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginBottom: 12,
  },
  pdfTypeBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  pdfFileName: {
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 10,
  },
  pdfDescription: {
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 18,
  },
  pdfPrimaryBtn: {
    borderRadius: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pdfPrimaryBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  pendingLocalHintBox: {
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.4)',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  pendingLocalHintText: {
    color: '#FCD34D',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  footerWrap: {
    paddingTop: 10,
    paddingHorizontal: 16,
    alignItems: 'center',
    zIndex: 10,
  },
  zoomToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 8,
    marginBottom: 6,
  },
  zoomBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomBtnText: {
    fontSize: 18,
    fontWeight: '700',
    lineHeight: 20,
  },
  zoomPercentBtn: {
    minWidth: 54,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  zoomPercentText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  resetBtn: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  footerDismissArea: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissHintText: {
    fontSize: 12,
    color: '#CBD5E1',
    textAlign: 'center',
  },
});
