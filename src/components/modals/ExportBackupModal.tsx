import React, { useState, useMemo, useEffect } from 'react';
import {
  Modal,
  View,
  TouchableOpacity,
  ScrollView,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Clipboard,
  Dimensions,
  ActivityIndicator,
} from 'react-native';
import { Text, TextInput } from '../common/Text';

import { useLedger } from '../../context/LedgerContext';
import { useTheme } from '../../theme/ThemeContext';
import { ThemeColors } from '../../theme/colors';
import { showAlert, showDialog } from '../../lib/alert';
import { formatLastBackupText } from '../../lib/backup';
import { authenticateWithBiometrics } from '../../lib/biometrics';
import {
  AttachmentStats,
  collectAttachmentStats,
  exportAttachmentArchive,
} from '../../lib/attachmentExport';
import {
  exportAndDownloadFile,
  shareExportDownloadLink,
} from '../../lib/fileExport';
import {
  loadCachedStatements,
  loadCachedRecurringStatements,
} from '../../lib/statementStorage';
import * as DocumentPicker from 'expo-document-picker';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

export interface ExportBackupModalProps {
  visible: boolean;
  initialTab?: 'csv' | 'json' | 'attachments' | 'restore';
  onClose: () => void;
  onOpenClaimAdmin?: () => void;
}

export const ExportBackupModal: React.FC<ExportBackupModalProps> = ({
  visible,
  initialTab = 'csv',
  onClose,
  onOpenClaimAdmin,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);

  const {
    currentLedger,
    isOwner,
    transactions,
    members,
    categories,
    paymentAccounts,
    recurringRules,
    lastBackupAt,
    historySyncProgress,
    exportToCSV,
    exportToJSON,
    refreshBackupSnapshots,
    restoreFromJSON,
    recordBackupComplete,
  } = useLedger();

  const [exportTab, setExportTab] = useState<'csv' | 'json' | 'attachments' | 'restore'>(initialTab);
  const [csvContent, setCsvContent] = useState('');
  const [jsonContent, setJsonContent] = useState('');
  const [restoreJsonInput, setRestoreJsonInput] = useState('');
  const [restoreMode, setRestoreMode] = useState<'merge' | 'overwrite'>('merge');
  const [isRestoring, setIsRestoring] = useState(false);
  const [attachmentStats, setAttachmentStats] = useState<AttachmentStats>(() =>
    collectAttachmentStats({
      ledgerName: currentLedger?.name || '家庭記帳本',
      transactions: transactions || [],
      cardStatements: [],
      recurringStatements: [],
      paymentAccounts: paymentAccounts || [],
      recurringRules: recurringRules || [],
      members: members || [],
      categories: categories || [],
    })
  );
  const [isExportingArchive, setIsExportingArchive] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [lastDownloadUrl, setLastDownloadUrl] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
    downloadUrl?: string;
  } | null>(null);

  useEffect(() => {
    if (!statusBanner) return;
    const t = setTimeout(() => {
      setStatusBanner(null);
    }, 6000);
    return () => clearTimeout(t);
  }, [statusBanner]);

  useEffect(() => {
    if (!visible) return;
    let isMounted = true;
    setExportTab(initialTab);
    setStatusBanner(null);
    setIsExporting(false);
    setLastDownloadUrl(null);
    try {
      const csv = exportToCSV();
      const json = exportToJSON();
      setCsvContent(csv);
      setJsonContent(json);
    } catch (e) {
      console.warn('匯出資料準備失敗:', e);
    }
    refreshBackupSnapshots()
      .then(async () => {
        if (!isMounted) return;
        try {
          setJsonContent(exportToJSON());
        } catch {}
        if (currentLedger?.id) {
          try {
            const [stmts, recStmts] = await Promise.all([
              loadCachedStatements(currentLedger.id),
              loadCachedRecurringStatements(currentLedger.id),
            ]);
            if (!isMounted) return;
            setAttachmentStats(
              collectAttachmentStats({
                ledgerName: currentLedger.name,
                transactions,
                cardStatements: stmts || [],
                recurringStatements: recStmts || [],
                paymentAccounts,
                recurringRules,
                members,
                categories,
              })
            );
          } catch {}
        }
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, [visible, initialTab]);

  // 載入附件與電子帳單統計數據
  useEffect(() => {
    if (!visible || !currentLedger?.id) return;
    let isMounted = true;
    Promise.all([
      loadCachedStatements(currentLedger.id),
      loadCachedRecurringStatements(currentLedger.id),
    ])
      .then(([stmts, recStmts]) => {
        if (!isMounted) return;
        const stats = collectAttachmentStats({
          ledgerName: currentLedger.name,
          transactions,
          cardStatements: stmts || [],
          recurringStatements: recStmts || [],
          paymentAccounts,
          recurringRules,
          members,
          categories,
        });
        setAttachmentStats(stats);
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, [visible, currentLedger?.id, currentLedger?.name, transactions, paymentAccounts, recurringRules, members, categories]);

  const parsedBackupPreview = useMemo(() => {
    if (!restoreJsonInput.trim()) return null;
    try {
      const data = JSON.parse(restoreJsonInput.trim());
      if (!data || typeof data !== 'object') return null;
      if (!Array.isArray(data.transactions)) return null;
      const receiptCount = data.transactions.filter((t: any) => !!t.image_url).length;
      const statementCount =
        (Array.isArray(data.statement_attachments) ? data.statement_attachments.length : (Array.isArray(data.statements) ? data.statements.length : 0)) +
        (Array.isArray(data.recurring_statement_attachments) ? data.recurring_statement_attachments.length : (Array.isArray(data.recurring_statements) ? data.recurring_statements.length : 0));

      return {
        isValid: true,
        appName: data.app || '甜心記帳本',
        version: typeof data.version === 'string' && data.version.trim() ? data.version.trim() : '1.0.3',
        exportedAt: data.exported_at ? new Date(data.exported_at).toLocaleString() : '未知',
        txCount: data.transactions.length,
        memberCount: Array.isArray(data.members) ? data.members.length : 0,
        categoryCount: Array.isArray(data.categories) ? data.categories.length : 0,
        cardCount: Array.isArray(data.payment_accounts) ? data.payment_accounts.length : 0,
        timetableCount: Array.isArray(data.timetables) ? data.timetables.length : 0,
        receiptCount,
        statementCount,
      };
    } catch {
      return null;
    }
  }, [restoreJsonInput]);

  const handleExportAttachmentArchive = async () => {
    if (!attachmentStats || attachmentStats.totalCount === 0) {
      setStatusBanner({
        type: 'info',
        message: '目前此帳本尚無任何附件檔案（收據照片或帳單 PDF）。',
      });
      return;
    }
    setIsExportingArchive(true);
    try {
      const res = await exportAttachmentArchive({
        ledgerId: currentLedger?.id,
        ledgerName: currentLedger.name,
        stats: attachmentStats,
      });
      await recordBackupComplete();
      if (res.downloadUrl) {
        setLastDownloadUrl(res.downloadUrl);
      }
      setStatusBanner({
        type: 'success',
        message: res.message,
        downloadUrl: res.downloadUrl,
      });
    } catch (e: any) {
      setStatusBanner({
        type: 'error',
        message: `匯出失敗：${e?.message || '發生未知錯誤'}`,
      });
    } finally {
      setIsExportingArchive(false);
    }
  };

  const handleCopyAttachmentLinks = () => {
    if (!attachmentStats || attachmentStats.totalCount === 0) {
      setStatusBanner({
        type: 'info',
        message: '目前此帳本尚無任何附件檔案。',
      });
      return;
    }
    const lines = attachmentStats.allItems.map(
      it => `${it.originalName}\t${it.url}`
    );
    try {
      if (Clipboard && typeof Clipboard.setString === 'function') {
        Clipboard.setString(lines.join('\n'));
      }
      setStatusBanner({
        type: 'success',
        message: `✅ 已複製全部 ${attachmentStats.totalCount} 個附件的檔名與下載連結！可直接貼至下載管理器。`,
      });
    } catch {
      setStatusBanner({
        type: 'info',
        message: '無法自動複製至剪貼簿，請於瀏覽器開啟操作。',
      });
    }
  };

  const handleWebFileSelect = (event: any) => {
    const file = event.target?.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result as string;
      if (text) {
        setRestoreJsonInput(text);
        showAlert('讀取成功', `已載入備份檔案「${file.name}」！`);
      }
    };
    reader.readAsText(file);
    event.target.value = '';
  };

  const handleFileSelectBtnPress = async () => {
    if (Platform.OS === 'web') {
      if (typeof document !== 'undefined') {
        const el = document.getElementById('backup-file-input');
        el?.click();
      }
      return;
    }

    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/*', '*/*'],
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }

      const asset = result.assets[0];
      let text = '';
      if (asset.file) {
        text = await asset.file.text();
      } else if (asset.uri) {
        const resp = await fetch(asset.uri);
        text = await resp.text();
      }

      if (text && text.trim()) {
        setRestoreJsonInput(text.trim());
        showAlert('讀取成功', `已成功載入備份檔案「${asset.name}」！請選擇還原模式並確認還原。`);
      } else {
        showAlert('檔案內容空白', '選取的檔案中沒有內容，請確認檔案是否正確。');
      }
    } catch (err: any) {
      console.warn('DocumentPicker 讀取失敗，降級提示操作指引:', err);
      showDialog(
        '📂 手機端檔案還原指引',
        '若手機系統未支援直接開檔，可使用剪貼簿快速還原：\n\n1. 請在手機檔案、雲端硬碟或 LINE 中開啟備份檔並「複製全部文字」\n2. 回到此處點擊「📋 讀取剪貼簿貼上」\n\n系統將自動秒速辨識並完成還原！',
        [
          { text: '關閉', style: 'cancel' },
          { text: '📋 立即讀取剪貼簿', onPress: () => handlePasteClipboard() },
        ]
      );
    }
  };

  const handlePasteClipboard = async () => {
    try {
      let text = '';
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        text = await navigator.clipboard.readText();
      } else if (Clipboard && typeof Clipboard.getString === 'function') {
        text = await Clipboard.getString();
      }

      if (text && text.trim()) {
        setRestoreJsonInput(text.trim());
        setStatusBanner({
          type: 'success',
          message: '已從系統剪貼簿自動讀取並帶入備份內容！',
        });
      } else {
        setStatusBanner({
          type: 'info',
          message: '剪貼簿中無內容，請先從備份檔案或 LINE 複製 JSON 備份內容，再點擊此處貼上。',
        });
      }
    } catch {
      setStatusBanner({
        type: 'info',
        message: '無法自動讀取剪貼簿，請直接在文字框中長按並選擇「貼上」。',
      });
    }
  };

  const previewText = useMemo(() => {
    const raw = exportTab === 'csv' ? csvContent : jsonContent;
    if (!raw) return '（正在準備備份資料...）';
    if (raw.length <= 1500) return raw;
    const truncated = raw.slice(0, 1500);
    const count = transactions.length;
    const sizeKb = (raw.length / 1024).toFixed(1);
    return `${truncated}\n\n... ✂️ [已截斷預覽，共 ${count} 筆交易明細、約 ${sizeKb} KB。請點擊下方按鈕完整下載檔案或一鍵複製全部內容]`;
  }, [exportTab, csvContent, jsonContent, transactions.length]);

  const handleCopyExportContent = async () => {
    const isCsv = exportTab === 'csv';
    const text = isCsv ? csvContent : jsonContent;
    await recordBackupComplete();
    try {
      if (Clipboard && typeof Clipboard.setString === 'function') {
        Clipboard.setString(text);
      }
      setStatusBanner({
        type: 'success',
        message: isCsv
          ? '✅ CSV 報表內容已複製到剪貼簿！可直接貼上至 Excel 或 Google 試算表。'
          : '✅ JSON 完整結構備份已複製到剪貼簿！可直接貼至備忘錄或 LINE。',
      });
    } catch {
      setStatusBanner({
        type: 'info',
        message: '已嘗試複製，若未成功請長按文字預覽手動複製。',
      });
    }
  };

  const handleDownloadOrExport = async () => {
    if (isExporting) return;
    setIsExporting(true);
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const isCsv = exportTab === 'csv';
    const filename = isCsv
      ? `甜心記帳本_${currentLedger?.name || '家庭公帳'}_${dateStr}.csv`
      : `甜心記帳本_${currentLedger?.name || '家庭公帳'}_完整備份_${dateStr}.json`;
    const content = isCsv ? csvContent : jsonContent;
    const mimeType = isCsv ? 'text/csv;charset=utf-8;' : 'application/json;charset=utf-8;';

    try {
      const res = await exportAndDownloadFile({
        ledgerId: currentLedger?.id,
        filename,
        content,
        mimeType,
      });

      if (!res.success) {
        setStatusBanner({
          type: 'error',
          message: res.message,
        });
        return;
      }

      await recordBackupComplete();

      if (res.downloadUrl) {
        setLastDownloadUrl(res.downloadUrl);
      }

      setStatusBanner({
        type: 'success',
        message: res.message,
        downloadUrl: res.downloadUrl,
      });
    } catch (err: any) {
      console.warn('匯出備份異常:', err);
      setStatusBanner({
        type: 'error',
        message: `匯出處理異常：${err?.message || '發生未知錯誤'}`,
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleShareDownloadLink = async () => {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const isCsv = exportTab === 'csv';
    const filename = isCsv
      ? `甜心記帳本_${currentLedger?.name || '家庭公帳'}_${dateStr}.csv`
      : `甜心記帳本_${currentLedger?.name || '家庭公帳'}_完整備份_${dateStr}.json`;

    if (!lastDownloadUrl) {
      await handleDownloadOrExport();
      return;
    }

    await shareExportDownloadLink({
      ledgerName: currentLedger?.name || '家庭記帳本',
      filename,
      downloadUrl: lastDownloadUrl,
      summaryText: `${transactions.length} 筆明細、${members.length} 位成員、${paymentAccounts.length} 張卡片`,
    });
  };

  const handleConfirmRestore = async () => {
    if (!isOwner) {
      showAlert('🔒 權限不足', '只有帳本管理員才能回復帳本資料');
      return;
    }
    if (!restoreJsonInput.trim() || !parsedBackupPreview) {
      showAlert('提示', '請先貼上或選擇有效的備份內容');
      return;
    }

    const doRestore = async () => {
      // 🛡️ 關鍵破壞性操作即時授權：驗證生物辨識（Face ID / 指紋 / 系統鎖屏密碼）
      const auth = await authenticateWithBiometrics(
        '請驗證身分以執行家庭公帳資料回復',
        '使用手機密碼驗證'
      );
      if (!auth.success) {
        showAlert('驗證未通過', auth.error || '身分驗證未通過，無法執行回復操作');
        return;
      }

      setIsRestoring(true);
      try {
        const result = await restoreFromJSON(restoreJsonInput, { mode: restoreMode });
        if (result.success) {
          showAlert('🎉 資料還原成功', result.message);
          setRestoreJsonInput('');
          onClose();
        } else {
          showAlert('還原失敗', result.message);
        }
      } catch (err: any) {
        showAlert('還原失敗', err?.message || '發生未知錯誤');
      } finally {
        setIsRestoring(false);
      }
    };

    if (restoreMode === 'overwrite') {
      showDialog(
        '⚠️ 確認完全覆蓋？',
        '這將以備份檔資料為準覆蓋現有成員名冊、卡片與明細，確定要繼續嗎？',
        [
          { text: '取消', style: 'cancel' },
          { text: '確定覆蓋', style: 'destructive', onPress: () => { void doRestore(); } },
        ]
      );
    } else {
      await doRestore();
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
        style={styles.exportOverlay}
      >
        <TouchableOpacity
          style={styles.backdrop}
          activeOpacity={1}
          onPress={() => {
            Keyboard.dismiss();
            onClose();
          }}
        />
        <View style={styles.exportCard}>
          <View style={styles.sheetHandleBarWrap}>
            <View style={[styles.sheetHandleBar, { backgroundColor: colors.border.strong }]} />
          </View>
          <View style={styles.modalHeaderRow}>
            <Text style={styles.exportTitle} maxFontSizeMultiplier={1.15}>🛡️ 帳本資料備份與還原</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText} maxFontSizeMultiplier={1.15}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* 即時反饋橫幅（杜絕 Android Dialog 遮蔽死鎖） */}
          {statusBanner && (
            <View
              style={[
                styles.statusBanner,
                statusBanner.type === 'success' && styles.statusBannerSuccess,
                statusBanner.type === 'error' && styles.statusBannerError,
                statusBanner.type === 'info' && styles.statusBannerInfo,
              ]}
            >
              <Text
                style={[
                  styles.statusBannerText,
                  {
                    color:
                      statusBanner.type === 'success'
                        ? '#059669'
                        : statusBanner.type === 'error'
                        ? '#DC2626'
                        : colors.brand.primaryText,
                  },
                ]}
              >
                {statusBanner.message}
              </Text>
              <TouchableOpacity
                onPress={() => setStatusBanner(null)}
                style={styles.statusBannerCloseBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.statusBannerCloseText}>✕</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* 格式切換頁籤 */}
          <View style={styles.exportTabRow}>
            <TouchableOpacity
              style={[styles.exportTabBtn, exportTab === 'csv' && styles.exportTabBtnActive]}
              onPress={() => setExportTab('csv')}
              activeOpacity={0.7}
            >
              <Text
                style={[styles.exportTabBtnText, exportTab === 'csv' && styles.exportTabBtnTextActive]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.08}
              >
                📊 CSV
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.exportTabBtn, exportTab === 'json' && styles.exportTabBtnActive]}
              onPress={() => setExportTab('json')}
              activeOpacity={0.7}
            >
              <Text
                style={[styles.exportTabBtnText, exportTab === 'json' && styles.exportTabBtnTextActive]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.08}
              >
                📦 JSON
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.exportTabBtn, exportTab === 'attachments' && styles.exportTabBtnActive]}
              onPress={() => setExportTab('attachments')}
              activeOpacity={0.7}
            >
              <Text
                style={[styles.exportTabBtnText, exportTab === 'attachments' && styles.exportTabBtnTextActive]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.08}
              >
                🗂️ 附件
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.exportTabBtn, exportTab === 'restore' && styles.exportTabBtnActive]}
              onPress={() => {
                if (!isOwner) {
                  showAlert(
                    '🔒 權限不足',
                    '只有在管理員模式下才能回復帳本資料。\n\n若需回復，請先於家庭設定中切換至管理員模式。'
                  );
                  return;
                }
                setExportTab('restore');
              }}
              activeOpacity={0.7}
            >
              <Text
                style={[styles.exportTabBtnText, exportTab === 'restore' && styles.exportTabBtnTextActive]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.08}
              >
                {isOwner ? '📥 還原' : '🔒 還原'}
              </Text>
            </TouchableOpacity>
          </View>

          {exportTab === 'attachments' ? (
            <ScrollView
              style={styles.attachmentScrollArea}
              contentContainerStyle={{ paddingBottom: 16 }}
              showsVerticalScrollIndicator={false}
            >
              {/* 現況數據橫幅 */}
              <View style={styles.attachmentStatsCard}>
                <View style={styles.attachmentStatsHeader}>
                  <Text style={styles.attachmentStatsTitle}>📦 附件庫現況統計</Text>
                  <Text style={styles.attachmentStatsSub}>
                    估算雲端空間：{attachmentStats?.totalEstimatedFormatted || '0 KB'}
                  </Text>
                </View>

                <View style={styles.attachmentStatsGrid}>
                  <View style={styles.attachmentStatBox}>
                    <Text style={styles.attachmentStatNum} numberOfLines={1} maxFontSizeMultiplier={1.08}>{attachmentStats?.receiptCount || 0}</Text>
                    <Text style={styles.attachmentStatLabel} numberOfLines={1} maxFontSizeMultiplier={1.08}>📎 收據憑證</Text>
                  </View>
                  <View style={styles.attachmentStatBox}>
                    <Text style={styles.attachmentStatNum} numberOfLines={1} maxFontSizeMultiplier={1.08}>{attachmentStats?.cardStatementCount || 0}</Text>
                    <Text style={styles.attachmentStatLabel} numberOfLines={1} maxFontSizeMultiplier={1.08}>💳 信用卡帳單</Text>
                  </View>
                  <View style={styles.attachmentStatBox}>
                    <Text style={styles.attachmentStatNum} numberOfLines={1} maxFontSizeMultiplier={1.08}>{attachmentStats?.recurringStatementCount || 0}</Text>
                    <Text style={styles.attachmentStatLabel} numberOfLines={1} maxFontSizeMultiplier={1.08}>⚡ 水電固定</Text>
                  </View>
                  <View style={styles.attachmentStatBox}>
                    <Text style={[styles.attachmentStatNum, { color: '#10B981' }]} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                      {attachmentStats?.totalCount || 0}
                    </Text>
                    <Text style={styles.attachmentStatLabel} numberOfLines={1} maxFontSizeMultiplier={1.08}>總附件量</Text>
                  </View>
                </View>
              </View>

              {/* 說明提示卡片 */}
              <View style={styles.exportTipBox}>
                <Text style={styles.exportTipText}>
                  💡 實體檔案已 100% 安全儲存於 Supabase 雲端儲存桶。只要雲端帳本正常運作，隨時可於明細與帳單中直接開啟。
                </Text>
                <Text style={styles.exportTipSubtext}>
                  🌐 點擊下方「📥 匯出附件離線索引庫」，將產出包含所有照片縮圖與帳單連結的專屬 HTML 頁面；在任何電腦或手機瀏覽器開啟，即可離線檢視並一鍵批次將真實檔案下載存檔至個人硬碟！
                </Text>
              </View>

              {/* 下載/分享操作群 */}
              <View style={styles.exportActionRow}>
                <TouchableOpacity
                  style={[styles.exportDownloadBtn, isExportingArchive && { opacity: 0.7 }]}
                  onPress={handleExportAttachmentArchive}
                  disabled={isExportingArchive}
                  activeOpacity={0.8}
                >
                  <Text style={styles.exportDownloadBtnText}>
                    {isExportingArchive ? '⏳ 正在封裝...' : '📥 匯出附件離線索引庫 (HTML)'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.exportCopyBtn}
                  onPress={handleCopyAttachmentLinks}
                  activeOpacity={0.8}
                >
                  <Text style={styles.exportCopyBtnText}>📋 複製全附件 URL 清單</Text>
                </TouchableOpacity>
              </View>

              {/* 附件清單預覽 */}
              {attachmentStats && attachmentStats.allItems.length > 0 ? (
                <View style={styles.attachmentListSection}>
                  <Text style={styles.attachmentListHeader}>
                    🗂️ 最近附件預覽 ({attachmentStats.allItems.length} 個項目)
                  </Text>
                  {attachmentStats.allItems.slice(0, 15).map(item => (
                    <View key={item.id} style={styles.attachmentListItem}>
                      <Text style={styles.attachmentItemIcon}>
                        {item.type === 'receipt'
                          ? (item.mimeType === 'application/pdf' ? '📄' : '📷')
                          : item.type === 'card_statement'
                          ? '💳'
                          : '⚡'}
                      </Text>
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text style={styles.attachmentItemTitle} numberOfLines={1}>
                          {item.title}
                        </Text>
                        <Text style={styles.attachmentItemSub} numberOfLines={1}>
                          {item.date} · {item.subtitle}
                        </Text>
                      </View>
                      {item.amountText ? (
                        <Text style={styles.attachmentItemAmount}>{item.amountText}</Text>
                      ) : null}
                    </View>
                  ))}
                  {attachmentStats.allItems.length > 15 ? (
                    <Text style={styles.attachmentMoreHint}>
                      ...其餘 {attachmentStats.allItems.length - 15} 個項目完整收錄於匯出之 HTML 封存庫中
                    </Text>
                  ) : null}
                </View>
              ) : (
                <View style={styles.emptyAttachmentBox}>
                  <Text style={styles.emptyAttachmentIcon}>📭</Text>
                  <Text style={styles.emptyAttachmentText}>目前尚無上傳任何收據照片或電子帳單</Text>
                </View>
              )}
            </ScrollView>
          ) : exportTab === 'restore' ? (
            !isOwner ? (
              <View style={styles.restoreLockedBox}>
                <Text style={styles.restoreLockedIcon}>🔒</Text>
                <Text style={styles.restoreLockedTitle}>僅限帳本管理員使用</Text>
                <Text style={styles.restoreLockedDesc}>
                  回復備份將大範圍更新家庭帳本的成員名冊、卡片與歷史明細。為保護帳本資料安全，此操作僅限帳本管理員執行。
                </Text>
              </View>
            ) : (
              <ScrollView
                style={styles.restoreScrollArea}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
              >
                <View style={styles.exportTipBox}>
                  <Text style={styles.exportTipText} allowFontScaling={false} maxFontSizeMultiplier={1.08}>
                    💡 支援由甜心記帳本匯出的 .json 備份檔。您可點擊「選擇本機 .json 備份檔案」直接讀取，或使用剪貼簿貼上備份內容進行還原。
                  </Text>
                </View>

                {/* 方式一：選擇備份檔案 */}
                <View style={styles.restoreFileSection}>
                  <TouchableOpacity
                    style={styles.selectFileBtn}
                    onPress={handleFileSelectBtnPress}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.selectFileBtnIcon}>📂</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.selectFileBtnText}>
                        選擇本機 .json 備份檔案
                      </Text>
                      <Text style={styles.selectFileBtnSub}>
                        點擊選取手機或電腦中的備份檔案，自動載入並解析
                      </Text>
                    </View>
                  </TouchableOpacity>
                  {Platform.OS === 'web' && (
                    <input
                      id="backup-file-input"
                      type="file"
                      accept=".json,application/json"
                      style={{ display: 'none' }}
                      onChange={handleWebFileSelect}
                    />
                  )}
                </View>

                {/* 方式二：貼上備份內容 */}
                <View style={styles.restoreInputSection}>
                  <View style={styles.restoreInputHeader}>
                    <Text style={styles.restoreInputLabel}>貼上 JSON 備份文字：</Text>
                    <TouchableOpacity onPress={handlePasteClipboard} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                      <Text style={styles.pasteClipboardText}>📋 讀取剪貼簿貼上</Text>
                    </TouchableOpacity>
                  </View>
                  <TextInput
                    multiline
                    style={styles.restoreTextInput}
                    placeholder="請在此貼上 JSON 備份內容，或長按選擇貼上..."
                    placeholderTextColor={isDark ? colors.text.muted : '#94A3B8'}
                    value={restoreJsonInput}
                    onChangeText={setRestoreJsonInput}
                    textAlignVertical="top"
                  />
                  {restoreJsonInput.trim().length > 0 && (
                    <TouchableOpacity
                      style={styles.clearRestoreInputBtn}
                      onPress={() => setRestoreJsonInput('')}
                    >
                      <Text style={styles.clearRestoreInputText}>✕ 清除內容</Text>
                    </TouchableOpacity>
                  )}
                </View>

                {/* 備份資訊預覽 */}
                {parsedBackupPreview ? (
                  <View style={styles.previewCard}>
                    <View style={styles.previewCardHeader}>
                      <Text style={styles.previewCardTitle}>📦 備份檔解析成功</Text>
                      <View style={styles.previewBadge}>
                        <Text style={styles.previewBadgeText}>格式驗證通過 ✓</Text>
                      </View>
                    </View>
                    <View style={styles.previewGrid}>
                      <View style={styles.previewGridItem}>
                        <Text style={styles.previewItemLabel}>備份版本</Text>
                        <Text style={[styles.previewItemValue, { color: '#059669', fontWeight: '800' }]}>
                          v{parsedBackupPreview.version}
                        </Text>
                      </View>
                      <View style={styles.previewGridItem}>
                        <Text style={styles.previewItemLabel}>備份時間</Text>
                        <Text style={styles.previewItemValue}>{parsedBackupPreview.exportedAt}</Text>
                      </View>
                      <View style={styles.previewGridItem}>
                        <Text style={styles.previewItemLabel}>交易明細筆數</Text>
                        <Text style={[styles.previewItemValue, { color: colors.brand.primaryText, fontWeight: '800' }]}>
                          {parsedBackupPreview.txCount} 筆
                        </Text>
                      </View>
                      <View style={styles.previewGridItem}>
                        <Text style={styles.previewItemLabel}>家庭成員</Text>
                        <Text style={styles.previewItemValue}>{parsedBackupPreview.memberCount} 位</Text>
                      </View>
                      <View style={styles.previewGridItem}>
                        <Text style={styles.previewItemLabel}>支付卡片與帳戶</Text>
                        <Text style={styles.previewItemValue}>{parsedBackupPreview.cardCount} 張</Text>
                      </View>
                      <View style={styles.previewGridItem}>
                        <Text style={styles.previewItemLabel}>家庭課表</Text>
                        <Text style={styles.previewItemValue}>{parsedBackupPreview.timetableCount} 份</Text>
                      </View>
                      <View style={styles.previewGridItem}>
                        <Text style={styles.previewItemLabel}>附件與帳單</Text>
                        <Text style={[styles.previewItemValue, { color: '#8B5CF6', fontWeight: '800' }]}>
                          {parsedBackupPreview.receiptCount > 0 || parsedBackupPreview.statementCount > 0
                            ? `${parsedBackupPreview.receiptCount} 份憑證 / ${parsedBackupPreview.statementCount} 份帳單`
                            : '無附件'}
                        </Text>
                      </View>
                      <View style={styles.previewGridItem}>
                        <Text style={styles.previewItemLabel}>來源應用</Text>
                        <Text style={styles.previewItemValue} numberOfLines={1}>{parsedBackupPreview.appName}</Text>
                      </View>
                    </View>

                    {/* 還原模式選擇 */}
                    <Text style={styles.restoreModeTitle}>選擇還原方式：</Text>
                    <View style={styles.restoreModeRow}>
                      <TouchableOpacity
                        style={[styles.restoreModeOption, restoreMode === 'merge' && styles.restoreModeOptionActive]}
                        onPress={() => setRestoreMode('merge')}
                        activeOpacity={0.8}
                      >
                        <Text style={[styles.restoreModeOptionTitle, restoreMode === 'merge' && styles.restoreModeOptionTitleActive]}>
                          🔄 安全合併 (推薦)
                        </Text>
                        <Text style={styles.restoreModeOptionDesc}>
                          保留現有成員與資料，補入備份檔中缺少的家庭成員、卡片與歷史明細（依 ID 自動去重，安全不重複）
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[styles.restoreModeOption, restoreMode === 'overwrite' && styles.restoreModeOptionActiveDanger]}
                        onPress={() => setRestoreMode('overwrite')}
                        activeOpacity={0.8}
                      >
                        <Text style={[styles.restoreModeOptionTitle, restoreMode === 'overwrite' && styles.restoreModeOptionTitleActiveDanger]}>
                          ⚠️ 完全覆蓋
                        </Text>
                        <Text style={styles.restoreModeOptionDesc}>
                          以備份檔資料為準，完全還原至備份當時的成員名冊、卡片與明細狀態（當前登入者身分將受到保護）
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {/* 開始還原按鈕 */}
                    <TouchableOpacity
                      style={[styles.confirmRestoreBtn, isRestoring && { opacity: 0.7 }]}
                      onPress={handleConfirmRestore}
                      disabled={isRestoring}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.confirmRestoreBtnText}>
                        {isRestoring ? '⏳ 正在還原中...' : '🚀 確認開始回復資料'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : restoreJsonInput.trim().length > 0 ? (
                  <View style={styles.invalidJsonBox}>
                    <Text style={styles.invalidJsonText}>⚠️ 無法解析此內容為有效的甜心記帳本備份格式，請確認 JSON 是否完整</Text>
                  </View>
                ) : null}
              </ScrollView>
            )
          ) : (
            <>
              {/* 說明橫幅 */}
              <View style={styles.exportTipBox}>
                <Text style={styles.exportTipText} allowFontScaling={false} maxFontSizeMultiplier={1.08}>
                  {exportTab === 'csv'
                    ? '💡 格式通用於微軟 Excel、Google 試算表與 Apple Numbers，已注入 UTF-8 BOM 繁體中文防亂碼保護。'
                    : '💡 完整封存明細、成員、分類、卡片帳戶、週期規則 (含分期)、付款方式及家庭課表之 7 大全要素高精度結構封包（含預算與載具規則）。'}
                </Text>
                <Text style={styles.exportTipSubtext} allowFontScaling={false} maxFontSizeMultiplier={1.08}>
                  {Platform.OS === 'web'
                    ? (exportTab === 'csv'
                        ? '💻 點擊「💾 下載 .csv 報表」將直接儲存至電腦「下載」資料夾。'
                        : '💻 點擊「💾 下載 .json 檔案」將直接儲存至電腦「下載」資料夾。')
                    : (exportTab === 'csv'
                        ? '📱 點擊「💾 下載 .csv 報表」將透過手機瀏覽器直接下載實體檔案至手機「下載」資料夾。'
                        : '📱 點擊「💾 下載 .json 檔案」將透過手機瀏覽器直接下載實體備份檔至手機「下載」資料夾；亦可點擊「📋 一鍵複製文字」快速備份至剪貼簿。')}
                </Text>
                <View style={styles.exportLastBackupRow}>
                  <Text style={styles.exportLastBackupText} allowFontScaling={false} maxFontSizeMultiplier={1.08}>
                    ⏱️ 上次備份記錄：{formatLastBackupText(lastBackupAt)}
                  </Text>
                </View>
              </View>

              {/* 內容預覽 (杜絕 Android selectable 大文字卡死) */}
              <ScrollView style={styles.csvBox}>
                <Text
                  style={styles.csvText}
                  selectable={Platform.OS === 'web'}
                >
                  {previewText}
                </Text>
              </ScrollView>

              {/* 操作按鈕群 */}
              <View style={styles.exportActionRow}>
                <TouchableOpacity
                  style={styles.exportCopyBtn}
                  onPress={handleCopyExportContent}
                  disabled={isExporting}
                  activeOpacity={0.8}
                >
                  <Text style={styles.exportCopyBtnText}>📋 一鍵複製文字</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.exportDownloadBtn, isExporting && { opacity: 0.7 }]}
                  onPress={handleDownloadOrExport}
                  disabled={isExporting}
                  activeOpacity={0.8}
                >
                  {isExporting ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <ActivityIndicator size="small" color="#FFFFFF" />
                      <Text style={styles.exportDownloadBtnText}>處理下載中...</Text>
                    </View>
                  ) : (
                    <Text style={styles.exportDownloadBtnText}>
                      {exportTab === 'csv' ? '💾 下載 .csv 報表' : '💾 下載 .json 檔案'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>

              {lastDownloadUrl && (
                <View style={{ marginTop: -2, marginBottom: 10 }}>
                  <TouchableOpacity
                    style={styles.exportShareLinkBtn}
                    onPress={handleShareDownloadLink}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.exportShareLinkBtnText}>📤 分享下載連結給家人 (LINE / 雲端硬碟)</Text>
                  </TouchableOpacity>
                </View>
              )}
            </>
          )}

          <TouchableOpacity style={styles.closeExportBtn} onPress={onClose} activeOpacity={0.8}>
            <Text style={styles.closeExportBtnText}>關閉</Text>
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
      backgroundColor: isDark ? 'rgba(0,0,0,0.75)' : 'rgba(0,0,0,0.5)',
      justifyContent: 'flex-end',
    },
    backdrop: {
      ...StyleSheet.absoluteFill,
    },
    sheetHandleBarWrap: {
      alignItems: 'center',
      paddingBottom: 10,
    },
    sheetHandleBar: {
      width: 38,
      height: 4,
      borderRadius: 2,
      backgroundColor: '#CBD5E1',
    },
    exportCard: {
      backgroundColor: isDark ? colors.background.modal : '#FFFFFF',
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      paddingTop: 10,
      paddingHorizontal: 18,
      paddingBottom: Platform.OS === 'ios' ? 30 : 18,
      width: '100%',
      maxWidth: 600,
      alignSelf: 'center',
      maxHeight: '90%',
      borderTopWidth: isDark ? 1 : 0,
      borderTopColor: isDark ? colors.border.default : 'transparent',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: -4 },
      shadowOpacity: 0.16,
      shadowRadius: 14,
      elevation: 10,
    },
    modalHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 14,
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
    statusBanner: {
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 10,
      marginBottom: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    statusBannerSuccess: {
      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : '#ECFDF5',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0',
    },
    statusBannerError: {
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEF2F2',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : '#FECACA',
    },
    statusBannerInfo: {
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    statusBannerText: {
      fontSize: 12,
      fontWeight: '600',
      flex: 1,
      lineHeight: 16,
    },
    statusBannerCloseBtn: {
      padding: 4,
    },
    statusBannerCloseText: {
      fontSize: 14,
      fontWeight: 'bold',
      color: isDark ? colors.text.muted : '#9CA3AF',
    },
    exportShareLinkBtn: {
      backgroundColor: '#10B981',
      borderRadius: 10,
      paddingVertical: 11,
      paddingHorizontal: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    exportShareLinkBtnText: {
      fontSize: 13,
      fontWeight: 'bold',
      color: '#FFFFFF',
    },
    exportTabRow: {
      flexDirection: 'row',
      backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
      borderRadius: 10,
      padding: 4,
      marginBottom: 14,
    },
    exportTabBtn: {
      flex: 1,
      paddingVertical: 8,
      alignItems: 'center',
      borderRadius: 8,
    },
    exportTabBtnActive: {
      backgroundColor: isDark ? colors.background.modal : '#FFFFFF',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.1,
      shadowRadius: 2,
      elevation: 2,
    },
    exportTabBtnText: {
      fontSize: 13,
      fontWeight: '600',
      color: isDark ? colors.text.muted : '#6B7280',
    },
    exportTabBtnTextActive: {
      color: colors.brand.primaryText,
      fontWeight: 'bold',
    },
    restoreLockedBox: {
      padding: 24,
      alignItems: 'center',
      backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
      borderRadius: 12,
      marginVertical: 10,
    },
    restoreLockedIcon: {
      fontSize: 36,
      marginBottom: 10,
    },
    restoreLockedTitle: {
      fontSize: 16,
      fontWeight: 'bold',
      color: isDark ? colors.text.primary : '#1F2937',
      marginBottom: 6,
    },
    restoreLockedDesc: {
      fontSize: 13,
      color: isDark ? colors.text.muted : '#6B7280',
      textAlign: 'center',
      lineHeight: 18,
      marginBottom: 16,
    },
    claimAdminBtnMini: {
      backgroundColor: colors.brand.primary,
      borderRadius: 8,
      paddingVertical: 10,
      paddingHorizontal: 16,
    },
    claimAdminBtnMiniText: {
      color: colors.brand.onPrimary,
      fontSize: 13,
      fontWeight: 'bold',
    },
    restoreScrollArea: {
      maxHeight: Math.round(SCREEN_HEIGHT * 0.62),
      flexShrink: 1,
    },
    attachmentScrollArea: {
      maxHeight: Math.round(SCREEN_HEIGHT * 0.62),
      flexShrink: 1,
    },
    exportTipBox: {
      backgroundColor: colors.brand.primarySubtle,
      borderRadius: 10,
      padding: 12,
      marginBottom: 12,
    },
    exportTipText: {
      fontSize: 12,
      color: colors.brand.primaryText,
      lineHeight: 16,
    },
    exportTipSubtext: {
      fontSize: 11,
      color: colors.text.secondary,
      lineHeight: 15,
      marginTop: 4,
    },
    exportLastBackupRow: {
      marginTop: 6,
      borderTopWidth: 1,
      borderTopColor: colors.brand.primaryBorder,
      paddingTop: 6,
    },
    exportLastBackupText: {
      fontSize: 11,
      color: isDark ? colors.text.muted : '#6B7280',
    },
    restoreFileSection: {
      marginBottom: 12,
    },
    selectFileBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
      borderWidth: 1,
      borderColor: isDark ? colors.border.default : '#CBD5E1',
      borderStyle: 'dashed',
      borderRadius: 10,
      padding: 12,
      gap: 10,
    },
    selectFileBtnIcon: {
      fontSize: 24,
    },
    selectFileBtnText: {
      fontSize: 13,
      fontWeight: 'bold',
      color: isDark ? colors.text.primary : '#1E293B',
    },
    selectFileBtnSub: {
      fontSize: 11,
      color: isDark ? colors.text.muted : '#64748B',
      marginTop: 2,
    },
    restoreInputSection: {
      marginBottom: 14,
    },
    restoreInputHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 6,
    },
    restoreInputLabel: {
      fontSize: 13,
      fontWeight: '600',
      color: isDark ? colors.text.secondary : '#374151',
    },
    pasteClipboardText: {
      fontSize: 12,
      color: colors.brand.primaryText,
      fontWeight: 'bold',
    },
    restoreTextInput: {
      backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
      borderWidth: 1,
      borderColor: isDark ? colors.border.default : '#E5E7EB',
      borderRadius: 10,
      padding: 10,
      fontSize: 12,
      fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
      color: isDark ? colors.text.primary : '#1F2937',
      minHeight: 90,
      maxHeight: 140,
    },
    clearRestoreInputBtn: {
      alignSelf: 'flex-end',
      marginTop: 4,
    },
    clearRestoreInputText: {
      fontSize: 11,
      color: '#EF4444',
    },
    previewCard: {
      backgroundColor: isDark ? colors.background.cardSubtle : '#F0FDF4',
      borderWidth: 1,
      borderColor: '#86EFAC',
      borderRadius: 12,
      padding: 12,
      marginBottom: 14,
    },
    previewCardHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 10,
    },
    previewCardTitle: {
      fontSize: 14,
      fontWeight: 'bold',
      color: '#15803D',
    },
    previewBadge: {
      backgroundColor: '#DCFCE7',
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 4,
    },
    previewBadgeText: {
      fontSize: 11,
      color: '#166534',
      fontWeight: 'bold',
    },
    previewGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 12,
    },
    previewGridItem: {
      width: '48%',
      backgroundColor: isDark ? colors.background.modal : '#FFFFFF',
      padding: 8,
      borderRadius: 8,
    },
    previewItemLabel: {
      fontSize: 11,
      color: isDark ? colors.text.muted : '#6B7280',
    },
    previewItemValue: {
      fontSize: 13,
      fontWeight: '600',
      color: isDark ? colors.text.primary : '#1F2937',
      marginTop: 2,
    },
    restoreModeTitle: {
      fontSize: 13,
      fontWeight: 'bold',
      color: isDark ? colors.text.secondary : '#374151',
      marginBottom: 8,
    },
    restoreModeRow: {
      gap: 8,
      marginBottom: 12,
    },
    restoreModeOption: {
      padding: 10,
      backgroundColor: isDark ? colors.background.modal : '#FFFFFF',
      borderRadius: 8,
      borderWidth: 1,
      borderColor: isDark ? colors.border.default : '#E5E7EB',
    },
    restoreModeOptionActive: {
      borderColor: colors.status.incomeBorder,
      backgroundColor: colors.status.incomeBg,
    },
    restoreModeOptionActiveDanger: {
      borderColor: colors.status.expenseBorder,
      backgroundColor: colors.status.expenseBg,
    },
    restoreModeOptionTitle: {
      fontSize: 13,
      fontWeight: 'bold',
      color: isDark ? colors.text.primary : '#1F2937',
      marginBottom: 2,
    },
    restoreModeOptionTitleActive: {
      color: isDark ? '#6EE7B7' : '#059669',
    },
    restoreModeOptionTitleActiveDanger: {
      color: isDark ? '#FCA5A5' : '#DC2626',
    },
    restoreModeOptionDesc: {
      fontSize: 11,
      color: isDark ? colors.text.muted : '#6B7280',
      lineHeight: 15,
    },
    confirmRestoreBtn: {
      backgroundColor: '#10B981',
      borderRadius: 10,
      paddingVertical: 12,
      alignItems: 'center',
    },
    confirmRestoreBtnText: {
      color: '#FFFFFF',
      fontSize: 14,
      fontWeight: 'bold',
    },
    invalidJsonBox: {
      padding: 10,
      backgroundColor: '#FEF2F2',
      borderRadius: 8,
      marginBottom: 12,
    },
    invalidJsonText: {
      fontSize: 12,
      color: '#DC2626',
    },
    csvBox: {
      maxHeight: 180,
      backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
      borderWidth: 1,
      borderColor: isDark ? colors.border.default : '#E2E8F0',
      borderRadius: 8,
      padding: 10,
      marginBottom: 12,
    },
    csvText: {
      fontSize: 11,
      fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
      color: isDark ? colors.text.primary : '#334155',
    },
    exportActionRow: {
      flexDirection: 'row',
      gap: 10,
      marginBottom: 10,
    },
    exportCopyBtn: {
      flex: 1,
      backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
      borderRadius: 10,
      paddingVertical: 11,
      alignItems: 'center',
    },
    exportCopyBtnText: {
      fontSize: 13,
      fontWeight: 'bold',
      color: isDark ? colors.text.secondary : '#374151',
    },
    exportDownloadBtn: {
      flex: 1,
      backgroundColor: colors.brand.primary,
      borderRadius: 10,
      paddingVertical: 11,
      alignItems: 'center',
    },
    exportDownloadBtnText: {
      fontSize: 13,
      fontWeight: 'bold',
      color: colors.brand.onPrimary,
    },
    attachmentStatsCard: {
      backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
      borderWidth: 1,
      borderColor: isDark ? colors.border.default : '#E2E8F0',
      borderRadius: 12,
      padding: 12,
      marginBottom: 12,
    },
    attachmentStatsHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      marginBottom: 10,
    },
    attachmentStatsTitle: {
      fontSize: 14,
      fontWeight: 'bold',
      color: isDark ? colors.text.primary : '#1F2937',
    },
    attachmentStatsSub: {
      fontSize: 12,
      color: '#059669',
      fontWeight: '600',
    },
    attachmentStatsGrid: {
      flexDirection: 'row',
      gap: 6,
    },
    attachmentStatBox: {
      flex: 1,
      backgroundColor: isDark ? colors.background.modal : '#FFFFFF',
      borderWidth: 1,
      borderColor: isDark ? colors.border.default : '#E5E7EB',
      borderRadius: 8,
      paddingVertical: 8,
      paddingHorizontal: 4,
      alignItems: 'center',
    },
    attachmentStatNum: {
      fontSize: 15,
      fontWeight: '800',
      color: isDark ? colors.text.primary : '#1F2937',
      marginBottom: 2,
    },
    attachmentStatLabel: {
      fontSize: 10,
      color: isDark ? colors.text.muted : '#6B7280',
    },
    attachmentListSection: {
      marginTop: 8,
      marginBottom: 12,
    },
    attachmentListHeader: {
      fontSize: 13,
      fontWeight: 'bold',
      color: isDark ? colors.text.secondary : '#475569',
      marginBottom: 8,
    },
    attachmentListItem: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
      borderWidth: 1,
      borderColor: isDark ? colors.border.default : '#F1F5F9',
      borderRadius: 8,
      padding: 8,
      marginBottom: 6,
    },
    attachmentItemIcon: {
      fontSize: 18,
      marginRight: 8,
    },
    attachmentItemTitle: {
      fontSize: 13,
      fontWeight: '600',
      color: isDark ? colors.text.primary : '#1F2937',
    },
    attachmentItemSub: {
      fontSize: 11,
      color: isDark ? colors.text.muted : '#64748B',
      marginTop: 1,
    },
    attachmentItemAmount: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    attachmentMoreHint: {
      fontSize: 11,
      textAlign: 'center',
      color: isDark ? colors.text.muted : '#94A3B8',
      marginVertical: 6,
    },
    emptyAttachmentBox: {
      alignItems: 'center',
      paddingVertical: 24,
    },
    emptyAttachmentIcon: {
      fontSize: 32,
      marginBottom: 6,
    },
    emptyAttachmentText: {
      fontSize: 13,
      color: isDark ? colors.text.muted : '#94A3B8',
    },
    closeExportBtn: {
      paddingVertical: 10,
      alignItems: 'center',
    },
    closeExportBtnText: {
      fontSize: 13,
      color: isDark ? colors.text.muted : '#6B7280',
    },
  });
