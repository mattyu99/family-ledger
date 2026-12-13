import React, { useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from './common/Text';
import { HorizontalScrollView } from './HorizontalScrollView';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { useLedger } from '../context/LedgerContext';
import { copyToClipboard } from '../lib/alert';
import {
  encodeCode39,
  FamilyMobileBarcodeEntry,
  normalizeMobileBarcode,
  resolveFamilyMobileBarcodes,
} from '../lib/code39';

export interface Code39BarcodeViewProps {
  barcode: string;
  height?: number;
  compact?: boolean;
}

/**
 * 以標準 ISO/IEC 16388 Code 39 繪製高對比純白底黑條之結帳條碼
 * 無論深淺主題一律強制純白底色與純黑條紋，確保超商／賣場掃碼槍辨識率
 */
export const Code39BarcodeView: React.FC<Code39BarcodeViewProps> = ({
  barcode,
  height = 88,
  compact = false,
}) => {
  const encoded = useMemo(() => encodeCode39(barcode), [barcode]);
  if (!encoded) return null;

  return (
    <View
      style={[
        barcodeStyles.frame,
        compact && barcodeStyles.frameCompact,
      ]}
    >
      <View style={[barcodeStyles.barsRow, { height }]}>
        {encoded.segments.map((seg, idx) => (
          <View
            key={idx}
            style={{
              flex: seg.units,
              backgroundColor: seg.isBar ? '#000000' : '#FFFFFF',
            }}
          />
        ))}
      </View>
    </View>
  );
};

export interface MobileBarcodeModalProps {
  visible: boolean;
  onClose: () => void;
  onOpenManageBarcodes?: () => void;
  initialBarcode?: string;
}

export const MobileBarcodeModal: React.FC<MobileBarcodeModalProps> = ({
  visible,
  onClose,
  onOpenManageBarcodes,
  initialBarcode,
}) => {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const {
    paymentAccounts,
    members,
    currentUser,
    currentLedger,
  } = useLedger();

  const resolution = useMemo(
    () =>
      resolveFamilyMobileBarcodes(
        paymentAccounts,
        members,
        currentUser?.id,
        currentLedger?.id
      ),
    [paymentAccounts, members, currentUser?.id, currentLedger?.id]
  );

  const [selectedBarcode, setSelectedBarcode] = useState<string>('');

  const handleClose = () => {
    setSelectedBarcode('');
    onClose();
  };

  const activeEntry: FamilyMobileBarcodeEntry | undefined = useMemo(() => {
    if (resolution.entries.length === 0) return undefined;
    if (selectedBarcode) {
      const picked = resolution.entries.find(e => e.barcode === selectedBarcode);
      if (picked) return picked;
    }
    const normalizedInitial = normalizeMobileBarcode(initialBarcode);
    if (normalizedInitial) {
      const initMatch = resolution.entries.find(e => e.barcode === normalizedInitial);
      if (initMatch) return initMatch;
    }
    return resolution.effectiveEntry || resolution.entries[0];
  }, [resolution, selectedBarcode, initialBarcode]);

  const hasBothPersonalAndShared = Boolean(
    resolution.currentUserEntry &&
      resolution.sharedEntry &&
      resolution.currentUserEntry.barcode !== resolution.sharedEntry.barcode
  );

  const roleDescription = useMemo(() => {
    if (!activeEntry) return '';
    const isMine = Boolean(
      currentUser?.id && activeEntry.memberId === currentUser.id
    );
    if (activeEntry.isShared && !resolution.currentUserEntry && !isMine) {
      return `🏠 尚未設定個人條碼，自動沿用【${activeEntry.ownerName}】的全家共用條碼`;
    }
    if (activeEntry.isShared && isMine) {
      return `⭐ ${activeEntry.ownerName}的手機條碼（全家共用）`;
    }
    if (activeEntry.isShared) {
      return `⭐ 【${activeEntry.ownerName}】的全家共用條碼`;
    }
    if (isMine) {
      return `👤 ${activeEntry.ownerName}的個人手機條碼`;
    }
    return `👤 ${activeEntry.ownerName}的手機條碼`;
  }, [activeEntry, currentUser?.id, resolution.currentUserEntry]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={handleClose}
    >
      <View style={styles.overlay}>
        <TouchableOpacity
          style={styles.backdrop}
          activeOpacity={1}
          onPress={handleClose}
        />
        <View style={styles.sheet}>
          {/* 頂部標題列 */}
          <View style={styles.header}>
            <View style={styles.headerTextWrap}>
              <Text style={styles.title} maxFontSizeMultiplier={1.2}>
                📱 出示手機條碼載具
              </Text>
              <Text style={styles.subtitle} maxFontSizeMultiplier={1.15}>
                {currentLedger?.name || '家庭帳本'} · 財政部共通性載具
              </Text>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={handleClose}
              activeOpacity={0.7}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Text style={styles.closeBtnText} maxFontSizeMultiplier={1.1}>
                ✕
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.content}
          >
            {activeEntry ? (
              <>
                {/* 我的條碼 ↔ 全家共用 一鍵快切 */}
                {hasBothPersonalAndShared && (
                  <View style={styles.quickToggleRow}>
                    <TouchableOpacity
                      style={[
                        styles.quickToggleBtn,
                        activeEntry.barcode === resolution.currentUserEntry?.barcode &&
                          styles.quickToggleBtnActive,
                      ]}
                      onPress={() =>
                        resolution.currentUserEntry &&
                        setSelectedBarcode(resolution.currentUserEntry.barcode)
                      }
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.quickToggleBtnText,
                          activeEntry.barcode === resolution.currentUserEntry?.barcode &&
                            styles.quickToggleBtnTextActive,
                        ]}
                        maxFontSizeMultiplier={1.1}
                        numberOfLines={1}
                      >
                        🪪 我的條碼
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.quickToggleBtn,
                        activeEntry.barcode === resolution.sharedEntry?.barcode &&
                          styles.quickToggleBtnActive,
                      ]}
                      onPress={() =>
                        resolution.sharedEntry &&
                        setSelectedBarcode(resolution.sharedEntry.barcode)
                      }
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.quickToggleBtnText,
                          activeEntry.barcode === resolution.sharedEntry?.barcode &&
                            styles.quickToggleBtnTextActive,
                        ]}
                        maxFontSizeMultiplier={1.1}
                        numberOfLines={1}
                      >
                        ⭐ 全家共用（{resolution.sharedEntry?.ownerName}）
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {/* 多成員條碼切換膠囊列 */}
                {resolution.entries.length > 1 && !hasBothPersonalAndShared && (
                  <HorizontalScrollView
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.memberTabsRow}
                  >
                    {resolution.entries.map(entry => {
                      const isActive = entry.barcode === activeEntry.barcode;
                      return (
                        <TouchableOpacity
                          key={entry.account.id}
                          style={[
                            styles.memberTabPill,
                            isActive && styles.memberTabPillActive,
                          ]}
                          onPress={() => setSelectedBarcode(entry.barcode)}
                          activeOpacity={0.75}
                        >
                          <Text
                            style={[
                              styles.memberTabText,
                              isActive && styles.memberTabTextActive,
                            ]}
                            maxFontSizeMultiplier={1.1}
                            numberOfLines={1}
                          >
                            {entry.isShared ? '⭐ ' : '👤 '}
                            {entry.ownerName}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>
                )}

                {resolution.entries.length > 2 && hasBothPersonalAndShared && (
                  <HorizontalScrollView
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.memberTabsRow}
                  >
                    {resolution.entries.map(entry => {
                      const isActive = entry.barcode === activeEntry.barcode;
                      return (
                        <TouchableOpacity
                          key={entry.account.id}
                          style={[
                            styles.memberTabPill,
                            isActive && styles.memberTabPillActive,
                          ]}
                          onPress={() => setSelectedBarcode(entry.barcode)}
                          activeOpacity={0.75}
                        >
                          <Text
                            style={[
                              styles.memberTabText,
                              isActive && styles.memberTabTextActive,
                            ]}
                            maxFontSizeMultiplier={1.1}
                            numberOfLines={1}
                          >
                            {entry.isShared ? '⭐ ' : '👤 '}
                            {entry.ownerName}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>
                )}

                {/* 高對比條碼展示卡（深色模式下條碼底色依然維持純白） */}
                <View style={styles.barcodeShowcaseCard}>
                  <View style={styles.rolePill}>
                    <Text
                      style={styles.rolePillText}
                      maxFontSizeMultiplier={1.15}
                    >
                      {roleDescription}
                    </Text>
                  </View>

                  <Code39BarcodeView barcode={activeEntry.barcode} height={92} />

                  <Text
                    style={styles.barcodeLiteralText}
                    maxFontSizeMultiplier={1.15}
                    selectable
                  >
                    {activeEntry.barcode}
                  </Text>

                  <Text
                    style={styles.scanTipText}
                    maxFontSizeMultiplier={1.15}
                  >
                    結帳時請出示給店員掃描，建議可稍微調高螢幕亮度
                  </Text>
                </View>

                {/* 底部操作列 */}
                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={styles.copyBtn}
                    onPress={() =>
                      copyToClipboard(
                        activeEntry.barcode,
                        `已複製手機條碼 ${activeEntry.barcode}`
                      )
                    }
                    activeOpacity={0.8}
                  >
                    <Text
                      style={styles.copyBtnText}
                      maxFontSizeMultiplier={1.15}
                      numberOfLines={1}
                    >
                      📋 複製條碼
                    </Text>
                  </TouchableOpacity>

                  {onOpenManageBarcodes && (
                    <TouchableOpacity
                      style={styles.manageBtn}
                      onPress={() => {
                        setSelectedBarcode('');
                        onOpenManageBarcodes();
                      }}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={styles.manageBtnText}
                        maxFontSizeMultiplier={1.15}
                        numberOfLines={1}
                      >
                        ⚙️ 管理條碼
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </>
            ) : (
              /* 空狀態：全家尚未設定手機條碼 */
              <View style={styles.emptyCard}>
                <Text style={styles.emptyEmoji}>📱</Text>
                <Text style={styles.emptyTitle} maxFontSizeMultiplier={1.2}>
                  尚未設定家庭手機條碼
                </Text>
                <Text style={styles.emptyDesc} maxFontSizeMultiplier={1.15}>
                  只要在「雲端發票智慧同步」登記成員的財政部手機條碼（可指定一支為 ⭐ 全家共用），結帳時就能直接開啟條碼供店員掃描，匯入發票也會自動分流歸屬！
                </Text>
                {onOpenManageBarcodes && (
                  <TouchableOpacity
                    style={styles.setupPrimaryBtn}
                    onPress={() => {
                      setSelectedBarcode('');
                      onOpenManageBarcodes();
                    }}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={styles.setupPrimaryBtnText}
                      maxFontSizeMultiplier={1.15}
                    >
                      ➕ 前往設定手機條碼
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const barcodeStyles = StyleSheet.create({
  frame: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  frameCompact: {
    borderRadius: 6,
    paddingVertical: 2,
    paddingHorizontal: 2,
    borderWidth: 0,
  },
  barsRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: '#FFFFFF',
  },
});

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: 'rgba(15, 23, 42, 0.55)',
    },
    backdrop: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    sheet: {
      backgroundColor: colors.background.modal,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      maxHeight: '88%',
      paddingBottom: Platform.OS === 'ios' ? 28 : 20,
      borderTopWidth: 1,
      borderColor: colors.border.default,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingTop: 18,
      paddingBottom: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.default,
    },
    headerTextWrap: {
      flex: 1,
      minWidth: 0,
      marginRight: 12,
    },
    title: {
      fontSize: 18,
      fontWeight: '800',
      color: colors.text.primary,
    },
    subtitle: {
      fontSize: 12,
      color: colors.text.secondary,
      marginTop: 2,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.background.cardSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeBtnText: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    content: {
      padding: 18,
      gap: 14,
    },
    quickToggleRow: {
      flexDirection: 'row',
      gap: 8,
      backgroundColor: colors.background.cardSubtle,
      padding: 4,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    quickToggleBtn: {
      flex: 1,
      paddingVertical: 9,
      paddingHorizontal: 10,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
    },
    quickToggleBtnActive: {
      backgroundColor: colors.brand.primary,
    },
    quickToggleBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    quickToggleBtnTextActive: {
      color: colors.brand.onPrimary,
    },
    memberTabsRow: {
      flexDirection: 'row',
      gap: 8,
      paddingVertical: 2,
    },
    memberTabPill: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 18,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    memberTabPillActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    memberTabText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    memberTabTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '800',
    },
    barcodeShowcaseCard: {
      backgroundColor: colors.background.card,
      borderRadius: 18,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.border.default,
      alignItems: 'center',
      gap: 12,
    },
    rolePill: {
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#FEF3C7',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 12,
      maxWidth: '100%',
    },
    rolePillText: {
      fontSize: 12,
      fontWeight: '700',
      color: isDark ? '#FCD34D' : '#92400E',
      textAlign: 'center',
    },
    barcodeLiteralText: {
      fontSize: 24,
      fontWeight: '800',
      letterSpacing: 3,
      color: colors.text.primary,
      fontFamily: Platform.select({
        ios: 'Menlo',
        android: 'monospace',
        default: 'monospace',
      }),
      textAlign: 'center',
    },
    scanTipText: {
      fontSize: 12,
      color: colors.text.secondary,
      textAlign: 'center',
    },
    actionRow: {
      flexDirection: 'row',
      gap: 10,
    },
    copyBtn: {
      flex: 1,
      backgroundColor: colors.brand.primary,
      paddingVertical: 13,
      paddingHorizontal: 14,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    copyBtnText: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.brand.onPrimary,
    },
    manageBtn: {
      flex: 1,
      backgroundColor: colors.background.cardSubtle,
      paddingVertical: 13,
      paddingHorizontal: 14,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border.default,
      alignItems: 'center',
      justifyContent: 'center',
    },
    manageBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text.primary,
    },
    emptyCard: {
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 18,
      padding: 22,
      borderWidth: 1,
      borderColor: colors.border.default,
      alignItems: 'center',
      gap: 10,
    },
    emptyEmoji: {
      fontSize: 38,
    },
    emptyTitle: {
      fontSize: 17,
      fontWeight: '800',
      color: colors.text.primary,
      textAlign: 'center',
    },
    emptyDesc: {
      fontSize: 13,
      lineHeight: 20,
      color: colors.text.secondary,
      textAlign: 'center',
    },
    setupPrimaryBtn: {
      marginTop: 6,
      backgroundColor: colors.brand.primary,
      paddingHorizontal: 18,
      paddingVertical: 12,
      borderRadius: 12,
    },
    setupPrimaryBtnText: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.brand.onPrimary,
    },
  });
