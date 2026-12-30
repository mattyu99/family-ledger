import React, { useEffect, useState, useMemo, useCallback } from 'react';
import {
  Modal,
  View,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Platform,
} from 'react-native';
import { Text } from './Text';
import { useTheme } from '../../theme/ThemeContext';
import { useFontSize } from '../../theme/FontSizeContext';
import { ThemeColors } from '../../theme/colors';
import {
  AlertButton,
  ThemedAlertRequest,
  registerAlertHandler,
} from '../../lib/alert';

/**
 * 全域佈景主題提示／確認對話框宿主
 * 統一呈現 showAlert / showConfirm / showDialog，支援九款佈景主題、淺深色及字型大小縮放
 */
export const ThemedAlertHost: React.FC = () => {
  const { colors, isDark } = useTheme();
  const { fontScale } = useFontSize();
  const [queue, setQueue] = useState<ThemedAlertRequest[]>([]);

  useEffect(() => {
    return registerAlertHandler((req) => {
      setQueue((prev) => {
        const isDuplicate = prev.some(
          (item) => item.title === req.title && item.message === req.message
        );
        if (isDuplicate) return prev;
        return [...prev, req];
      });
    });
  }, []);

  const current = queue[0] || null;
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);

  const handleButtonPress = useCallback(
    (btn: AlertButton) => {
      if (!current) return;
      const targetId = current.id;
      const cb = btn.onPress;
      setQueue((prev) => prev.filter((item) => item.id !== targetId));
      cb?.();
    },
    [current]
  );

  const handleBackdropDismiss = useCallback(() => {
    if (!current) return;
    if (!current.cancelable && current.buttons.length > 1) return;
    const targetId = current.id;
    const cancelBtn = current.buttons.find((b) => b.style === 'cancel');
    const cb = cancelBtn?.onPress ?? current.onDismiss;
    setQueue((prev) => prev.filter((item) => item.id !== targetId));
    cb?.();
  }, [current]);

  if (!current) return null;

  const buttons = current.buttons;
  const useVerticalLayout =
    buttons.length > 2 ||
    (buttons.length === 2 &&
      buttons.some((b) => b.text.length > 7 || (fontScale >= 1.2 && b.text.length > 5)));

  // 垂直排列時將取消鈕放到最下方、操作鈕放上方；水平並排時保持原順序（取消在左、確定在右）
  const orderedButtons = useVerticalLayout
    ? [
        ...buttons.filter((b) => b.style !== 'cancel'),
        ...buttons.filter((b) => b.style === 'cancel'),
      ]
    : buttons;

  return (
    <Modal
      visible={Boolean(current)}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleBackdropDismiss}
    >
      <View style={styles.overlay} testID="themed-alert-modal">
        <TouchableOpacity
          style={styles.backdrop}
          activeOpacity={1}
          onPress={handleBackdropDismiss}
        />

        <View style={styles.card}>
          <Text style={styles.title} testID="themed-alert-title">
            {current.title}
          </Text>

          {Boolean(current.message) && (
            <ScrollView
              style={styles.messageScroll}
              contentContainerStyle={styles.messageContent}
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.message} testID="themed-alert-message">
                {current.message}
              </Text>
            </ScrollView>
          )}

          <View
            style={[
              styles.actionsRow,
              useVerticalLayout ? styles.actionsCol : styles.actionsInline,
            ]}
          >
            {orderedButtons.map((btn, index) => {
              const isCancel = btn.style === 'cancel';
              const isDestructive = btn.style === 'destructive';
              return (
                <TouchableOpacity
                  key={`${current.id}-btn-${index}-${btn.text}`}
                  testID={`themed-alert-btn-${index}`}
                  activeOpacity={0.8}
                  onPress={() => handleButtonPress(btn)}
                  style={[
                    styles.actionBtn,
                    !useVerticalLayout && buttons.length === 2 && styles.actionBtnFlex,
                    useVerticalLayout && styles.actionBtnFull,
                    isDestructive
                      ? styles.actionBtnDestructive
                      : isCancel
                      ? styles.actionBtnCancel
                      : styles.actionBtnPrimary,
                  ]}
                >
                  <Text
                    style={[
                      styles.actionBtnText,
                      isDestructive
                        ? styles.actionBtnTextDestructive
                        : isCancel
                        ? styles.actionBtnTextCancel
                        : styles.actionBtnTextPrimary,
                    ]}
                  >
                    {btn.text}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 24,
      backgroundColor: isDark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(0, 0, 0, 0.48)',
    },
    backdrop: {
      ...StyleSheet.absoluteFill,
    },
    card: {
      width: '100%',
      maxWidth: 380,
      maxHeight: '80%',
      backgroundColor: colors.background.modal,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: colors.border.default,
      padding: 20,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: isDark ? 0.45 : 0.2,
      shadowRadius: 20,
      elevation: 16,
      ...(Platform.OS === 'web' ? { zIndex: 9999 } : {}),
    },
    title: {
      fontSize: 18,
      lineHeight: 25,
      fontWeight: '800',
      color: colors.text.primary,
      marginBottom: 8,
    },
    messageScroll: {
      maxHeight: 340,
      flexShrink: 1,
      marginBottom: 4,
    },
    messageContent: {
      paddingBottom: 6,
    },
    message: {
      fontSize: 14.5,
      lineHeight: 22,
      color: colors.text.secondary,
    },
    actionsRow: {
      marginTop: 14,
      gap: 10,
    },
    actionsInline: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      alignItems: 'stretch',
    },
    actionsCol: {
      flexDirection: 'column',
    },
    actionBtn: {
      borderRadius: 12,
      paddingVertical: 11,
      paddingHorizontal: 14,
      justifyContent: 'center',
      alignItems: 'center',
      minHeight: 44,
    },
    actionBtnFlex: {
      flex: 1,
    },
    actionBtnFull: {
      width: '100%',
    },
    actionBtnPrimary: {
      backgroundColor: colors.brand.primary,
    },
    actionBtnDestructive: {
      backgroundColor: colors.status.expense,
    },
    actionBtnCancel: {
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    actionBtnText: {
      fontSize: 14.5,
      lineHeight: 20,
      fontWeight: '700',
      textAlign: 'center',
    },
    actionBtnTextPrimary: {
      color: colors.brand.onPrimary,
    },
    actionBtnTextDestructive: {
      color: '#FFFFFF',
    },
    actionBtnTextCancel: {
      color: colors.text.secondary,
    },
  });
