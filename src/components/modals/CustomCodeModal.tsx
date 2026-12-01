import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  TouchableOpacity,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Alert,
  StyleSheet,
  } from 'react-native';
import { Text, TextInput } from '../common/Text';

import { useLedger } from '../../context/LedgerContext';
import { useTheme } from '../../theme/ThemeContext';
import { ThemeColors } from '../../theme/colors';

const showAlert = (title: string, message: string) => {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.alert(`${title}\n\n${message}`);
  } else {
    Alert.alert(title, message);
  }
};

export interface CustomCodeModalProps {
  visible: boolean;
  onClose: () => void;
}

export const CustomCodeModal: React.FC<CustomCodeModalProps> = ({ visible, onClose }) => {
  const { isDark, colors } = useTheme();
  const styles = React.useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const { inviteCode, inviteMeta, updateInviteCode } = useLedger();

  const [codeInput, setCodeInput] = useState('');
  const [expiresInDays, setExpiresInDays] = useState<number | null>(365);
  const [maxUses, setMaxUses] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const expiryOptions: { label: string; value: number | null }[] = [
    { label: '7 天', value: 7 },
    { label: '30 天', value: 30 },
    { label: '1 年', value: 365 },
    { label: '永久', value: null },
  ];

  const maxUsesOptions: { label: string; value: number | null }[] = [
    { label: '不限', value: null },
    { label: '1 次', value: 1 },
    { label: '3 次', value: 3 },
    { label: '5 次', value: 5 },
    { label: '10 次', value: 10 },
  ];

  useEffect(() => {
    if (visible) {
      if (inviteCode) setCodeInput(inviteCode);
      if (inviteMeta?.expiresAt === null) {
        setExpiresInDays(null);
      } else {
        setExpiresInDays(365);
      }
      setMaxUses(inviteMeta?.maxUses ?? null);
    }
  }, [visible, inviteCode, inviteMeta?.expiresAt, inviteMeta?.maxUses]);

  const handleSubmit = async () => {
    const trimmed = codeInput.trim().toUpperCase();
    if (!trimmed) {
      showAlert('請輸入代碼', '邀請碼不能為空');
      return;
    }
    if (trimmed.length < 3 || trimmed.length > 15) {
      showAlert('格式不符', '邀請碼長度需在 3 至 15 個英數字元之間');
      return;
    }
    setIsSubmitting(true);
    try {
      const success = await updateInviteCode(trimmed, { expiresInDays, maxUses });
      if (success) {
        const expText = expiresInDays === null ? '永久有效' : `${expiresInDays} 天內有效`;
        const usesText = maxUses === null ? '不限次數' : `限使用 ${maxUses} 次`;
        showAlert('更新成功', `家庭邀請碼已變更為：${trimmed}\n（${expText}、${usesText}）`);
        onClose();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
        style={styles.exportOverlay}
      >
        <TouchableOpacity style={styles.modalBackdrop} activeOpacity={1} onPress={Keyboard.dismiss} />
        <View style={styles.exportCard}>
          <View style={styles.modalHeaderRow}>
            <Text style={styles.exportTitle}>✏️ 自訂專屬邀請碼</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.formHint}>
            身為發起人，您可以自訂好記的英數字邀請碼（3～15 個字元），並設定有效期限與最多可加入次數。
          </Text>

          <View style={styles.formLabelRow}>
            <Text style={styles.formLabel}>新邀請碼 (自動轉為大寫)</Text>
          </View>
          <TextInput
            style={styles.modalInput}
            placeholder="例如：SWEETHOME"
            placeholderTextColor={isDark ? colors.text.muted : '#9CA3AF'}
            value={codeInput}
            autoCapitalize="characters"
            onChangeText={(t) => setCodeInput(t.toUpperCase().replace(/[^A-Z0-9-]/g, ''))}
            returnKeyType="done"
            onSubmitEditing={Keyboard.dismiss}
          />

          <View style={styles.formLabelRow}>
            <Text style={styles.formLabel}>有效期限</Text>
          </View>
          <View style={styles.chipRow}>
            {expiryOptions.map((opt) => {
              const active = expiresInDays === opt.value;
              return (
                <TouchableOpacity
                  key={String(opt.value)}
                  style={[styles.chipBtn, active && styles.chipBtnActive]}
                  onPress={() => setExpiresInDays(opt.value)}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{opt.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.formLabelRow}>
            <Text style={styles.formLabel}>使用次數上限</Text>
          </View>
          <View style={[styles.chipRow, { marginBottom: 16 }]}>
            {maxUsesOptions.map((opt) => {
              const active = maxUses === opt.value;
              return (
                <TouchableOpacity
                  key={String(opt.value)}
                  style={[styles.chipBtn, active && styles.chipBtnActive]}
                  onPress={() => setMaxUses(opt.value)}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{opt.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <TouchableOpacity
            style={[styles.submitMemberBtn, isSubmitting && styles.submitBtnDisabled]}
            disabled={isSubmitting}
            onPress={handleSubmit}
          >
            <Text style={styles.submitMemberBtnText}>
              {isSubmitting ? '更新中...' : '確認變更邀請碼'}
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    exportOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.5)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 20,
    },
    modalBackdrop: {
      ...StyleSheet.absoluteFill,
    },
    exportCard: {
      backgroundColor: isDark ? colors.background.modal : '#FFFFFF',
      borderRadius: 16,
      padding: 20,
      width: '100%',
      maxWidth: 400,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.15,
      shadowRadius: 12,
      elevation: 5,
    },
    modalHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 12,
    },
    exportTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      color: isDark ? colors.text.primary : '#1F2937',
    },
    closeBtn: {
      padding: 4,
    },
    closeText: {
      fontSize: 18,
      color: isDark ? colors.text.muted : '#9CA3AF',
      fontWeight: 'bold',
    },
    formHint: {
      fontSize: 13,
      color: isDark ? colors.text.muted : '#6B7280',
      lineHeight: 18,
      marginBottom: 16,
    },
    formLabelRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 6,
    },
    formLabel: {
      fontSize: 13,
      fontWeight: '600',
      color: isDark ? colors.text.secondary : '#374151',
    },
    modalInput: {
      backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
      borderWidth: 1,
      borderColor: isDark ? colors.border.default : '#E5E7EB',
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
      color: isDark ? colors.text.primary : '#1F2937',
      marginBottom: 14,
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 12,
    },
    chipBtn: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: isDark ? colors.border.default : '#E5E7EB',
      backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
    },
    chipBtnActive: {
      borderColor: colors.brand.primary,
      backgroundColor: isDark ? 'rgba(59, 130, 246, 0.22)' : '#EFF6FF',
    },
    chipText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: isDark ? colors.text.secondary : '#4B5563',
    },
    chipTextActive: {
      color: colors.brand.primary,
      fontWeight: '700',
    },
    submitMemberBtn: {
      backgroundColor: colors.brand.primary,
      borderRadius: 12,
      paddingVertical: 14,
      alignItems: 'center',
    },
    submitBtnDisabled: {
      opacity: 0.6,
    },
    submitMemberBtnText: {
      color: colors.brand.onPrimary,
      fontSize: 15,
      fontWeight: 'bold',
    },
  });
