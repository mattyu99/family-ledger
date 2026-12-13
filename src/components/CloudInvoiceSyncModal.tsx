import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Modal,
  View,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  Linking,
  ActivityIndicator,
  Clipboard,
} from 'react-native';
import { Text, TextInput } from './common/Text';
import { showAlert, showConfirm } from '../lib/alert';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { useLedger } from '../context/LedgerContext';
import {
  buildMatchedCloudReviewDisplayText,
  buildMergeDuplicateCloudInvoiceUpdates,
  canReviewCloudInvoiceTransaction,
  CLOUD_REVIEW_WINDOW_DAYS,
  CloudSyncChangeFilter,
  extractLocalYmdFromIso,
  findExistingCarrierAccount,
  findPotentialDuplicateManualTransaction,
  formatCloudCarrierDisplayLabel,
  getPendingCloudReviewTransactions,
  getPendingSyncPreviewItems,
  getRecentCloudSyncedTransactions,
  parseMofInvoiceCsv,
  processCloudInvoicesSync,
  generateMockCloudInvoices,
  SyncProcessResult,
} from '../lib/cloudInvoiceSync';
import { CloudInvoiceItem, CarrierRule, PaymentAccount, Transaction } from '../types/database';
import {
  isMobileBarcodeAccount,
  isMobileBarcodeCode,
  isValidMobileBarcode,
  MOBILE_BARCODE_ICON_PERSONAL,
  MOBILE_BARCODE_ICON_SHARED,
  normalizeMobileBarcode,
  resolveFamilyMobileBarcodes,
} from '../lib/code39';
import {
  loadCarrierRules,
  addOrUpdateCarrierRule,
  removeCarrierRule,
} from '../lib/carrierRules';
import * as DocumentPicker from 'expo-document-picker';

interface CloudInvoiceSyncModalProps {
  visible: boolean;
  onClose: () => void;
  onSelectTransaction?: (transaction: Transaction) => void;
  onOpenAllCloudSyncedInLedger?: (
    initialFilter?: CloudSyncChangeFilter,
    options?: { viewMode?: 'all' | 'unreviewed'; memberId?: string }
  ) => void;
  onOpenMobileBarcode?: (barcode?: string) => void;
}

const RECENT_PREVIEW_LIMIT = 10;

export const CloudInvoiceSyncModal: React.FC<CloudInvoiceSyncModalProps> = ({
  visible,
  onClose,
  onSelectTransaction,
  onOpenAllCloudSyncedInLedger,
  onOpenMobileBarcode,
}) => {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const {
    transactions,
    paymentAccounts,
    members,
    currentUser,
    currentLedger,
    categories,
    updateTransaction,
    deleteTransaction,
    addTransaction,
    addPaymentAccount,
    updatePaymentAccount,
    deletePaymentAccount,
    getMemberById,
    isAdminMode,
    isOwner,
  } = useLedger();
  const canManageAllBarcodes = Boolean(isOwner || isAdminMode);

  const [isSyncing, setIsSyncing] = useState(false);
  const [isExecutingImport, setIsExecutingImport] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncProcessResult | null>(null);
  const [parsedInvoices, setParsedInvoices] = useState<CloudInvoiceItem[] | null>(null);
  const [rawCsvText, setRawCsvText] = useState('');
  const [showRawTextInput, setShowRawTextInput] = useState(false);
  const [isReadingFile, setIsReadingFile] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  // 載具分流字典（隱喻的第三張卡）
  const [carrierRules, setCarrierRules] = useState<CarrierRule[]>([]);
  const [changingRuleTarget, setChangingRuleTarget] = useState<CarrierRule | null>(null);

  // 登記未登記載具互動彈窗
  const [quickBindCarrier, setQuickBindCarrier] = useState<{
    carrierNo: string;
    carrierName?: string;
    invoiceCount: number;
    totalAmount: number;
  } | null>(null);
  const [quickBindTab, setQuickBindTab] = useState<'rule' | 'bind_card' | 'new_card'>('rule');
  const [quickBindSetShared, setQuickBindSetShared] = useState(false);
  const [isBindingCarrier, setIsBindingCarrier] = useState(false);
  const isBindingCarrierRef = useRef(false);

  // 成員手機條碼管理狀態（雲端儲存於 paymentAccounts type === 'carrier'）
  const [editingBarcodeMemberId, setEditingBarcodeMemberId] = useState<string | null>(null);
  const [editingBarcodeInput, setEditingBarcodeInput] = useState('');
  const [editingBarcodeSetShared, setEditingBarcodeSetShared] = useState(false);
  const [isSavingMobileBarcode, setIsSavingMobileBarcode] = useState(false);

  // 本次匯入異動紀錄與集中檢視分頁
  const [lastImportSession, setLastImportSession] = useState<{
    syncedAt: string;
    updatedItems: { id: string; changedFields: string[] }[];
    createdIds: string[];
  } | null>(null);
  const [syncHistoryTab, setSyncHistoryTab] = useState<CloudSyncChangeFilter>('all');
  const [showAllRecentHistory, setShowAllRecentHistory] = useState(false);
  const [reviewOwnerScope, setReviewOwnerScope] = useState<'all' | 'mine'>('all');
  const [showAllPendingReviews, setShowAllPendingReviews] = useState(false);
  const [isBatchReviewing, setIsBatchReviewing] = useState(false);
  const [reviewingTxId, setReviewingTxId] = useState<string | null>(null);
  const [mergingTxId, setMergingTxId] = useState<string | null>(null);

  const bodyScrollRef = useRef<ScrollView>(null);
  const savedScrollYRef = useRef<number>(0);
  const shouldRestoreScrollRef = useRef<boolean>(false);

  const restoreSavedScrollIfNeeded = useCallback(() => {
    if (!visible || !shouldRestoreScrollRef.current) return;
    const targetY = savedScrollYRef.current;
    if (targetY <= 0) {
      shouldRestoreScrollRef.current = false;
      return;
    }
    requestAnimationFrame(() => {
      bodyScrollRef.current?.scrollTo({ y: targetY, animated: false });
    });
  }, [visible]);

  useEffect(() => {
    if (!visible || !shouldRestoreScrollRef.current) return;
    const timer = setTimeout(() => {
      restoreSavedScrollIfNeeded();
      shouldRestoreScrollRef.current = false;
    }, 100);
    return () => clearTimeout(timer);
  }, [visible, restoreSavedScrollIfNeeded]);

  const handleOpenTransactionFromModal = (tx: Transaction) => {
    shouldRestoreScrollRef.current = true;
    onSelectTransaction?.(tx);
  };

  // 載入當前帳本的載具分流字典
  useEffect(() => {
    if (visible && currentLedger?.id) {
      loadCarrierRules(currentLedger.id).then(setCarrierRules);
    }
  }, [visible, currentLedger?.id]);

  // 取消或關閉彈窗時清空未匯入之解析預覽與暫存提示（保留 lastImportSession 供點擊明細返回）
  const resetPendingDraftState = () => {
    setParsedInvoices(null);
    setSyncResult(null);
    setRawCsvText('');
    setStatusBanner(null);
    setShowRawTextInput(false);
    setQuickBindCarrier(null);
    setQuickBindSetShared(false);
    setChangingRuleTarget(null);
    setEditingBarcodeMemberId(null);
    setEditingBarcodeInput('');
    setEditingBarcodeSetShared(false);
  };

  const handleRequestClose = () => {
    shouldRestoreScrollRef.current = false;
    savedScrollYRef.current = 0;
    resetPendingDraftState();
    onClose();
  };

  // 彙整跨裝置待核對雲端發票清單（近 14 天內同步且尚未標記已核對；剛匯入時優先顯示本次待核對）
  const syncedChangeListState = useMemo(() => {
    const allCloudHistory = getRecentCloudSyncedTransactions(transactions);
    const pending14dAll = getPendingCloudReviewTransactions(transactions);
    const sessionHasItems =
      !!lastImportSession &&
      (lastImportSession.updatedItems.length > 0 || lastImportSession.createdIds.length > 0);

    const isSessionMode = sessionHasItems && !showAllRecentHistory;

    type DisplayChangeItem = {
      transaction: Transaction;
      syncType: 'matched_cloud' | 'cloud_imported';
      changedFields?: string[];
      syncedAt: string;
    };

    let rawScopeItems: DisplayChangeItem[] = [];
    if (isSessionMode && lastImportSession) {
      const txMap = new Map(transactions.map(t => [t.id, t]));
      for (const upd of lastImportSession.updatedItems) {
        const tx = txMap.get(upd.id);
        if (tx && !tx.cloud_reviewed_at) {
          rawScopeItems.push({
            transaction: tx,
            syncType: 'matched_cloud',
            changedFields: upd.changedFields,
            syncedAt: tx.cloud_synced_at || lastImportSession.syncedAt,
          });
        }
      }
      for (const cid of lastImportSession.createdIds) {
        const tx = txMap.get(cid);
        if (tx && !tx.cloud_reviewed_at) {
          rawScopeItems.push({
            transaction: tx,
            syncType: 'cloud_imported',
            syncedAt: tx.cloud_synced_at || lastImportSession.syncedAt,
          });
        }
      }
    } else {
      rawScopeItems = pending14dAll.map(item => ({
        transaction: item.transaction,
        syncType: item.syncType,
        syncedAt: item.syncedAt,
      }));
    }

    const globalScopeCount = rawScopeItems.length;
    const myScopeCount = currentUser?.id
      ? rawScopeItems.filter(i => i.transaction.paid_by === currentUser.id).length
      : 0;

    const baseItems =
      members.length > 1 && reviewOwnerScope === 'mine' && currentUser?.id
        ? rawScopeItems.filter(i => i.transaction.paid_by === currentUser.id)
        : rawScopeItems;

    const matchedCount = baseItems.filter(i => i.syncType === 'matched_cloud').length;
    const importedCount = baseItems.filter(i => i.syncType === 'cloud_imported').length;
    const filteredItems =
      syncHistoryTab === 'all'
        ? baseItems
        : baseItems.filter(i => i.syncType === syncHistoryTab);

    const reviewableItems = filteredItems.filter(
      item =>
        !item.transaction.cloud_reviewed_at &&
        canReviewCloudInvoiceTransaction(item.transaction, currentUser, currentLedger, isAdminMode)
    );

    const pending14dScoped =
      members.length > 1 && reviewOwnerScope === 'mine' && currentUser?.id
        ? pending14dAll.filter(i => i.transaction.paid_by === currentUser.id)
        : pending14dAll;
    const pending14dMatchingFilterCount =
      syncHistoryTab === 'all'
        ? pending14dScoped.length
        : pending14dScoped.filter(i => i.syncType === syncHistoryTab).length;

    return {
      isSessionMode,
      sessionHasItems,
      totalAllCloudCount: allCloudHistory.length,
      totalPending14dCount: pending14dAll.length,
      pending14dMatchingFilterCount,
      globalScopeCount,
      myScopeCount,
      totalCount: baseItems.length,
      matchedCount,
      importedCount,
      filteredTotalCount: filteredItems.length,
      hasMoreItems: filteredItems.length > RECENT_PREVIEW_LIMIT,
      displayedItems: showAllPendingReviews ? filteredItems : filteredItems.slice(0, RECENT_PREVIEW_LIMIT),
      reviewableItems,
    };
  }, [
    transactions,
    lastImportSession,
    showAllRecentHistory,
    syncHistoryTab,
    reviewOwnerScope,
    showAllPendingReviews,
    currentUser,
    currentLedger,
    isAdminMode,
    members.length,
  ]);

  const handleMarkSingleReviewed = async (tx: Transaction) => {
    if (reviewingTxId || isBatchReviewing || mergingTxId) return;
    setReviewingTxId(tx.id);
    try {
      await updateTransaction(tx.id, {
        cloud_reviewed_at: new Date().toISOString(),
        silentSync: true,
      });
    } finally {
      setReviewingTxId(null);
    }
  };

  const executeMergeDuplicateToManual = async (cloudTx: Transaction, manualTx: Transaction) => {
    if (mergingTxId || isBatchReviewing || reviewingTxId) return;
    setMergingTxId(cloudTx.id);
    try {
      const updates = buildMergeDuplicateCloudInvoiceUpdates(cloudTx, manualTx);
      await updateTransaction(manualTx.id, {
        ...updates,
        silentSync: true,
      });
      await deleteTransaction(cloudTx.id);
      setStatusBanner({
        type: 'success',
        message: `✅ 已將發票合併至「${manualTx.merchant || '原手動記帳'}」，並移除重複的雲端新增！`,
      });
    } catch (err: any) {
      showAlert('合併失敗', err?.message || '合併過程中發生未知錯誤');
    } finally {
      setMergingTxId(null);
    }
  };

  const handleConfirmMergeDuplicateToManual = (cloudTx: Transaction, manualTx: Transaction) => {
    if (mergingTxId || isBatchReviewing || reviewingTxId) return;
    const manualDate = extractLocalYmdFromIso(manualTx.transacted_at);
    showConfirm(
      '🔗 合併雲端發票至原手動記帳',
      `確定要將雲端新增的「${cloudTx.merchant || '未命名消費'}（NT$ ${Number(cloudTx.amount).toLocaleString()}）」之發票號碼與商品明細，合併補入 ${manualDate} 的手動記帳「${manualTx.merchant || '未命名消費'}」，並刪除這筆重複的雲端新增嗎？\n\n（會完整保留您原本手動設定的分類、付款方式與個人備註）`,
      () => {
        executeMergeDuplicateToManual(cloudTx, manualTx);
      }
    );
  };

  const executeBatchMarkReviewed = async (
    itemsToReview: typeof syncedChangeListState.reviewableItems
  ) => {
    if (isBatchReviewing || reviewingTxId || mergingTxId || itemsToReview.length === 0) return;
    setIsBatchReviewing(true);
    try {
      const nowIso = new Date().toISOString();
      for (const item of itemsToReview) {
        await updateTransaction(item.transaction.id, {
          cloud_reviewed_at: nowIso,
          silentSync: true,
        });
      }
    } finally {
      setIsBatchReviewing(false);
    }
  };

  const handleBatchMarkReviewed = () => {
    if (isBatchReviewing || reviewingTxId || mergingTxId || syncedChangeListState.reviewableItems.length === 0) return;
    const safeItems: typeof syncedChangeListState.reviewableItems = [];
    let duplicateCount = 0;

    for (const item of syncedChangeListState.reviewableItems) {
      const isDup =
        item.syncType === 'cloud_imported' &&
        !!findPotentialDuplicateManualTransaction(item.transaction, transactions);
      if (isDup) {
        duplicateCount += 1;
      } else {
        safeItems.push(item);
      }
    }

    if (safeItems.length === 0) {
      showAlert(
        '⚠️ 請先確認疑似重複項目',
        `目前列表中的 ${duplicateCount} 筆都標記為疑似重複，請逐筆檢視後點「🔗 合併至原記帳」或「✓ 正確」，避免誤將重複帳一次核過。`
      );
      return;
    }

    if (duplicateCount > 0) {
      showConfirm(
        '確認整批核對',
        `確定要將其餘 ${safeItems.length} 筆無重複疑慮的發票標記為「已核對無誤」嗎？\n\n⚠️ 系統將自動略過 ${duplicateCount} 筆疑似重複項目，留給您逐筆決定要合併或保留。（核對不會刪除或修改帳目金額）`,
        () => {
          executeBatchMarkReviewed(safeItems);
        }
      );
      return;
    }

    showConfirm(
      '確認全部核對',
      `確定要將目前列表中的 ${safeItems.length} 筆發票全部標記為「已核對無誤」嗎？\n\n（僅移出待核對清單，不會刪除或修改任何帳目）`,
      () => {
        executeBatchMarkReviewed(safeItems);
      }
    );
  };

  // 取得現有各成員登記之實體金融卡片對應（排除網購會員載具 type === 'carrier'）
  const cardMappings = useMemo(() => {
    return paymentAccounts
      .filter(acc => acc.type !== 'carrier')
      .map(acc => {
        const owner = acc.user_id ? getMemberById(acc.user_id) : undefined;
        const cardDisplay =
          acc.card_number || (acc.last_four_digits ? `末四碼 ${acc.last_four_digits}` : '未填卡號');
        return {
          account: acc,
          ownerName: owner?.display_name || '全家共用',
          cardDisplay,
          isConfigured: !!(acc.card_number || acc.last_four_digits),
        };
      });
  }, [paymentAccounts, getMemberById]);

  // 解析 CSV 核心邏輯
  const handleProcessCsvText = (
    text: string,
    sourceLabel: string = '檔案',
    overrideRules?: CarrierRule[],
    overrideAccounts?: PaymentAccount[]
  ) => {
    if (!text || !text.trim()) {
      setStatusBanner({
        type: 'error',
        message: '發票內容為空，請確認已選取或貼上正確的發票資料。',
      });
      return;
    }

    try {
      const invoices = parseMofInvoiceCsv(text);
      if (invoices.length === 0) {
        setStatusBanner({
          type: 'error',
          message: '未偵測到有效發票紀錄，請確認檔案格式是否包含 M|發票主檔 與 D|明細。',
        });
        return;
      }

      setParsedInvoices(invoices);
      setRawCsvText(text);

      const defaultCategory = categories.find(c => c.type === 'expense') || categories[0];
      const defaultPayerId = currentUser?.id || members[0]?.id || '';
      const ledgerId = currentLedger?.id || '';

      const activeRules = overrideRules || carrierRules;
      const activeAccounts = overrideAccounts || paymentAccounts;

      const preview = processCloudInvoicesSync(
        invoices,
        transactions,
        activeAccounts,
        members,
        defaultPayerId,
        ledgerId,
        defaultCategory?.id || '',
        activeRules,
        categories
      );

      setSyncResult(preview);
      const pendingCount = preview.stats.newCount + preview.stats.updatedCount;
      setStatusBanner(
        pendingCount === 0
          ? {
              type: 'info',
              message: `ℹ️ 已自【${sourceLabel}】解析 ${preview.stats.totalInvoices} 筆發票，全數皆已同步過，無需重複匯入。`,
            }
          : {
              type: 'success',
              message: `✅ 已自【${sourceLabel}】成功解析 ${preview.stats.totalInvoices} 筆發票，總額 NT$ ${preview.stats.totalAmount.toLocaleString()}！請檢視分流預覽並確認匯入。`,
            }
      );
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        message: `解析失敗：${err.message || '檔案格式錯誤'}`,
      });
    }
  };

  // Web 端檔案選擇事件處理
  const handleWebCsvFileSelect = (event: any) => {
    const file = event.target?.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      const text = e.target?.result as string;
      if (text) {
        handleProcessCsvText(text, file.name);
      }
    };
    reader.readAsText(file, 'utf-8');
    event.target.value = '';
  };

  // 點選檔案選取按鈕（跨平台分流：支援 Web 與手機原生檔案選取器）
  const handleFileSelectBtnPress = async () => {
    if (Platform.OS === 'web') {
      if (typeof document !== 'undefined') {
        const el = document.getElementById('mof-csv-file-input');
        el?.click();
      }
      return;
    }

    try {
      setIsReadingFile(true);
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          'text/csv',
          'text/comma-separated-values',
          'application/vnd.ms-excel',
          'text/plain',
          'text/*',
          '*/*',
        ],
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
        handleProcessCsvText(text.trim(), asset.name || '發票 CSV 檔');
      } else {
        setStatusBanner({
          type: 'error',
          message: '選取的發票檔案內容為空，請確認檔案是否正確。',
        });
      }
    } catch (err: any) {
      console.warn('DocumentPicker 讀取發票 CSV 失敗，降級提示操作指引:', err);
      showConfirm(
        '📂 手機端讀取發票 CSV 指引',
        '若手機系統未支援直接開檔，可使用剪貼簿快速讀取：\n\n1. 請於信箱中開啟財政部通知信之附件 CSV 檔並「全選複製」\n2. 回到此處點擊「確定」直接讀取剪貼簿貼上\n\n系統將自動秒速辨識並完成卡號分流！',
        () => {
          handlePasteClipboard();
        }
      );
    } finally {
      setIsReadingFile(false);
    }
  };

  // 從系統剪貼簿讀取
  const handlePasteClipboard = async () => {
    try {
      let text = '';
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        text = await navigator.clipboard.readText();
      } else if (Clipboard && typeof Clipboard.getString === 'function') {
        text = await Clipboard.getString();
      }

      if (text && text.trim()) {
        handleProcessCsvText(text.trim(), '剪貼簿');
      } else {
        setStatusBanner({
          type: 'info',
          message: '剪貼簿中無內容，請先開啟財政部發票 CSV 檔案複製內容後再點擊貼上。',
        });
      }
    } catch {
      setStatusBanner({
        type: 'info',
        message: '無法自動讀取剪貼簿，可點擊「✍️ 手動貼上」展開文字框直接貼上。',
      });
    }
  };

  // 執行正式匯入寫入帳本資料庫
  const handleExecuteImport = async () => {
    if (!syncResult) return;
    setIsExecutingImport(true);

    try {
      let updatedCount = 0;
      let newCount = 0;
      const updatedItems: { id: string; changedFields: string[] }[] = [];
      const createdIds: string[] = [];

      // 1. 執行更新媒合成功的既有手動交易 (排除已完全同步過無變更者)
      for (const item of syncResult.updatedTransactions) {
        if (!item.isAlreadySynced) {
          await updateTransaction(item.transactionId, {
            ...item.updates,
            skipRecordMerchant: true,
          });
          updatedItems.push({
            id: item.transactionId,
            changedFields: item.changedFields || ['發票號碼'],
          });
          updatedCount++;
        }
      }

      // 2. 執行新增全新雲端發票
      for (const item of syncResult.newTransactions) {
        const createdId = await addTransaction({
          amount: item.data.amount,
          type: 'expense',
          category_id: item.data.category_id,
          paid_by: item.data.paid_by,
          merchant: item.data.merchant,
          payment_method: item.data.payment_method,
          account_id: item.data.account_id,
          note: item.data.note,
          invoice_number: item.data.invoice_number,
          invoice_random_code: item.data.invoice_random_code,
          transacted_at: item.data.transacted_at,
          invoice_sync_status: 'cloud_imported',
          cloud_synced_at: item.data.cloud_synced_at,
          cloud_carrier_name: item.data.cloud_carrier_name,
          invoice_items: item.data.invoice_items,
          skipRecordMerchant: true,
        });
        if (createdId) createdIds.push(createdId);
        newCount++;
      }

      setLastImportSession({
        syncedAt: new Date().toISOString(),
        updatedItems,
        createdIds,
      });
      setSyncHistoryTab('all');
      setShowAllRecentHistory(false);

      setStatusBanner({
        type: 'success',
        message: `🎉 匯入完成！成功補齊 ${updatedCount} 筆手動帳目，依卡號自動新增 ${newCount} 筆雲端支出！請於下方異動清單集中核對。`,
      });
      setParsedInvoices(null);
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        message: `匯入時發生錯誤：${err.message || '請稍候重試'}`,
      });
    } finally {
      setIsExecutingImport(false);
    }
  };

  // 解析全家成員的手機條碼與共用歸屬
  const mobileBarcodeResolution = useMemo(
    () =>
      resolveFamilyMobileBarcodes(
        paymentAccounts,
        members,
        currentUser?.id,
        currentLedger?.id
      ),
    [paymentAccounts, members, currentUser?.id, currentLedger?.id]
  );

  // 卡片內顯示的成員範圍：日常模式只顯示自己（與全家共用持有人），管理員模式才列出全體成員
  const visibleBarcodeMembers = useMemo(() => {
    if (canManageAllBarcodes) {
      if (!currentUser?.id) return members;
      return [...members].sort((a, b) => {
        if (a.id === currentUser.id) return -1;
        if (b.id === currentUser.id) return 1;
        return 0;
      });
    }
    const list: typeof members = [];
    const me = currentUser?.id ? members.find(m => m.id === currentUser.id) : undefined;
    if (me) list.push(me);
    const sharedOwnerId = mobileBarcodeResolution.sharedEntry?.memberId;
    if (
      mobileBarcodeResolution.currentUserEntry &&
      sharedOwnerId &&
      sharedOwnerId !== currentUser?.id
    ) {
      const sharedOwner = members.find(m => m.id === sharedOwnerId);
      if (sharedOwner) list.push(sharedOwner);
    }
    return list;
  }, [canManageAllBarcodes, members, currentUser?.id, mobileBarcodeResolution]);

  // 彙整網購會員載具清單（排除手機條碼，保留網購與會員分流字典）
  const allCarrierRules = useMemo(() => {
    const fromAccounts: CarrierRule[] = paymentAccounts
      .filter(a => a.type === 'carrier' && !isMobileBarcodeAccount(a))
      .map(a => ({
        id: a.id,
        ledger_id: a.ledger_id,
        carrier_no: a.card_number || '',
        carrier_name: a.name,
        user_id: a.user_id || '',
        created_at: a.created_at,
        updated_at: a.updated_at,
      }));
    const existingNos = new Set(fromAccounts.map(r => r.carrier_no.trim().toLowerCase()));
    const legacyOnly = carrierRules.filter(
      r => !isMobileBarcodeCode(r.carrier_no) && !existingNos.has(r.carrier_no.trim().toLowerCase())
    );
    return [...fromAccounts, ...legacyOnly];
  }, [paymentAccounts, carrierRules]);

  // 共用：將指定成員綁定手機條碼至雲端（支援新增／覆寫與切換「⭐ 全家共用」）
  const persistMemberMobileBarcode = async (
    targetMemberId: string,
    rawBarcode: string,
    makeShared: boolean
  ): Promise<{ ok: boolean; accounts: PaymentAccount[]; barcode: string; memberName: string }> => {
    const normalized = normalizeMobileBarcode(rawBarcode);
    const targetMember = getMemberById(targetMemberId);
    const memberName = targetMember?.custom_name || targetMember?.display_name || '家庭成員';

    if (!isValidMobileBarcode(normalized)) {
      showAlert(
        '手機條碼格式不正確',
        '財政部手機條碼為「/」開頭共 8 碼（僅允許大寫英數與 + - .），例如：/ABC+123。'
      );
      return { ok: false, accounts: paymentAccounts, barcode: normalized, memberName };
    }

    const conflictEntry = mobileBarcodeResolution.entries.find(
      e => e.barcode === normalized && e.memberId !== targetMemberId
    );
    if (conflictEntry) {
      showAlert(
        '手機條碼已被綁定',
        `條碼 ${normalized} 目前已登記給【${conflictEntry.ownerName}】，同一支條碼不可重複綁定給多位成員。`
      );
      return { ok: false, accounts: paymentAccounts, barcode: normalized, memberName };
    }

    let nextAccounts = [...paymentAccounts];
    const allowShared = canManageAllBarcodes && makeShared;

    // 若本次啟用「全家共用」，先將其他既有共用手機條碼切換為一般個人標記（避開空字串被忽略）
    if (allowShared) {
      for (const entry of mobileBarcodeResolution.entries) {
        if (entry.isShared && entry.memberId !== targetMemberId) {
          await updatePaymentAccount(entry.account.id, {
            icon: MOBILE_BARCODE_ICON_PERSONAL,
          });
          nextAccounts = nextAccounts.map(a =>
            a.id === entry.account.id ? { ...a, icon: MOBILE_BARCODE_ICON_PERSONAL } : a
          );
        }
      }
    }

    const existingMemberEntry = mobileBarcodeResolution.entries.find(
      e => e.memberId === targetMemberId
    );
    const targetIcon = allowShared
      ? MOBILE_BARCODE_ICON_SHARED
      : MOBILE_BARCODE_ICON_PERSONAL;
    const accountName = `${memberName}的手機條碼`;

    if (existingMemberEntry) {
      await updatePaymentAccount(existingMemberEntry.account.id, {
        name: accountName,
        card_number: normalized,
        icon: targetIcon,
      });
      nextAccounts = nextAccounts.map(a =>
        a.id === existingMemberEntry.account.id
          ? { ...a, name: accountName, card_number: normalized, icon: targetIcon }
          : a
      );
    } else {
      const createdAcc = await addPaymentAccount({
        name: accountName,
        type: 'carrier',
        user_id: targetMemberId,
        card_number: normalized,
        balance: 0,
        icon: targetIcon,
        sort_order: nextAccounts.length + 1,
      });
      const existsInPrev = nextAccounts.some(a => a.id === createdAcc.id);
      nextAccounts = existsInPrev
        ? nextAccounts.map(a => (a.id === createdAcc.id ? createdAcc : a))
        : [...nextAccounts, createdAcc];
    }

    return { ok: true, accounts: nextAccounts, barcode: normalized, memberName };
  };

  const handleStartEditMemberBarcode = (memberId: string) => {
    const existing = mobileBarcodeResolution.entries.find(e => e.memberId === memberId);
    setEditingBarcodeMemberId(memberId);
    setEditingBarcodeInput(existing?.barcode || '');
    setEditingBarcodeSetShared(Boolean(existing?.isShared));
  };

  const handleCancelEditMemberBarcode = () => {
    setEditingBarcodeMemberId(null);
    setEditingBarcodeInput('');
    setEditingBarcodeSetShared(false);
  };

  const handleSaveMemberBarcode = async () => {
    if (!editingBarcodeMemberId || isSavingMobileBarcode) return;
    setIsSavingMobileBarcode(true);
    try {
      const res = await persistMemberMobileBarcode(
        editingBarcodeMemberId,
        editingBarcodeInput,
        editingBarcodeSetShared
      );
      if (!res.ok) return;

      handleCancelEditMemberBarcode();
      if (rawCsvText) {
        handleProcessCsvText(rawCsvText, '手機條碼已更新', undefined, res.accounts);
      }
      showAlert(
        '✅ 手機條碼已儲存',
        `已為【${res.memberName}】儲存手機條碼 ${res.barcode}${
          canManageAllBarcodes && editingBarcodeSetShared ? '，並設為⭐全家共用條碼' : ''
        }！`
      );
    } catch (err: any) {
      showAlert('儲存失敗', err?.message || '儲存手機條碼時發生錯誤');
    } finally {
      setIsSavingMobileBarcode(false);
    }
  };

  const handleToggleSharedMemberBarcode = async (entry: typeof mobileBarcodeResolution.entries[number]) => {
    if (!canManageAllBarcodes || isSavingMobileBarcode) return;
    setIsSavingMobileBarcode(true);
    try {
      let nextAccounts = [...paymentAccounts];
      if (entry.isShared) {
        await updatePaymentAccount(entry.account.id, {
          icon: MOBILE_BARCODE_ICON_PERSONAL,
        });
        nextAccounts = nextAccounts.map(a =>
          a.id === entry.account.id ? { ...a, icon: MOBILE_BARCODE_ICON_PERSONAL } : a
        );
      } else {
        for (const other of mobileBarcodeResolution.entries) {
          if (other.isShared && other.account.id !== entry.account.id) {
            await updatePaymentAccount(other.account.id, {
              icon: MOBILE_BARCODE_ICON_PERSONAL,
            });
            nextAccounts = nextAccounts.map(a =>
              a.id === other.account.id ? { ...a, icon: MOBILE_BARCODE_ICON_PERSONAL } : a
            );
          }
        }
        await updatePaymentAccount(entry.account.id, {
          icon: MOBILE_BARCODE_ICON_SHARED,
        });
        nextAccounts = nextAccounts.map(a =>
          a.id === entry.account.id ? { ...a, icon: MOBILE_BARCODE_ICON_SHARED } : a
        );
      }

      if (editingBarcodeMemberId === entry.memberId) {
        setEditingBarcodeSetShared(!entry.isShared);
      }
    } catch (err: any) {
      showAlert('切換失敗', err?.message || '更新共用狀態時發生錯誤');
    } finally {
      setIsSavingMobileBarcode(false);
    }
  };

  const handleDeleteMemberBarcode = (entry: typeof mobileBarcodeResolution.entries[number]) => {
    showConfirm(
      '確認移除手機條碼',
      `確定要移除【${entry.ownerName}】的手機條碼 ${entry.barcode} 嗎？移除後匯入該條碼的發票將不再自動歸屬給此成員。`,
      async () => {
        await deletePaymentAccount(entry.account.id);
        const nextAccounts = paymentAccounts.filter(a => a.id !== entry.account.id);
        if (editingBarcodeMemberId === entry.memberId) {
          handleCancelEditMemberBarcode();
        }
        if (rawCsvText) {
          handleProcessCsvText(rawCsvText, '已移除手機條碼', undefined, nextAccounts);
        }
      }
    );
  };

  const handleBindMobileBarcodeToMember = async (memberId: string) => {
    if (!quickBindCarrier || isBindingCarrierRef.current) return;
    isBindingCarrierRef.current = true;
    setIsBindingCarrier(true);
    try {
      const res = await persistMemberMobileBarcode(
        memberId,
        quickBindCarrier.carrierNo,
        quickBindSetShared
      );
      if (!res.ok) return;

      setQuickBindCarrier(null);
      setQuickBindSetShared(false);
      if (rawCsvText) {
        handleProcessCsvText(rawCsvText, '手機條碼已登記', undefined, res.accounts);
      }
      showAlert(
        '🎉 手機條碼已登記',
        `已將 ${res.barcode} 歸屬給【${res.memberName}】${
          canManageAllBarcodes && quickBindSetShared ? '，並設為⭐全家共用條碼' : ''
        }！`
      );
    } catch (err: any) {
      showAlert('登記失敗', err?.message || '發生未知錯誤');
    } finally {
      isBindingCarrierRef.current = false;
      setIsBindingCarrier(false);
    }
  };

  // 動作 1：登記為「網購與會員載具」（直接收納於 paymentAccounts type === 'carrier'）
  const handleCreateCarrierRule = async (memberId: string) => {
    if (!quickBindCarrier || !currentLedger?.id || isBindingCarrierRef.current) return;
    isBindingCarrierRef.current = true;
    setIsBindingCarrier(true);
    const member = getMemberById(memberId);
    const memberName = member?.display_name || '家庭成員';

    try {
      const trimmedCarrierNo = quickBindCarrier.carrierNo.trim();
      const defaultName =
        quickBindCarrier.carrierName ||
        (trimmedCarrierNo.includes('@')
          ? '跨境電商載具'
          : `【${memberName}】網購載具`);

      const existingCarrier = findExistingCarrierAccount(
        paymentAccounts,
        trimmedCarrierNo,
        currentLedger.id
      );

      let nextAccounts: PaymentAccount[];
      if (existingCarrier) {
        const nextName = existingCarrier.name || defaultName;
        await updatePaymentAccount(existingCarrier.id, {
          user_id: memberId,
          name: nextName,
        });
        nextAccounts = paymentAccounts.map(a =>
          a.id === existingCarrier.id ? { ...a, user_id: memberId, name: nextName } : a
        );
        setQuickBindCarrier(null);

        if (rawCsvText) {
          handleProcessCsvText(rawCsvText, '載具已更新', undefined, nextAccounts);
        }

        showAlert(
          '✅ 載具歸屬已更新',
          `「${nextName}」已登記過此載具代碼，已直接將歸屬成員更新為【${memberName}】（不重複建立）！`
        );
        return;
      }

      const createdAcc = await addPaymentAccount({
        name: defaultName,
        type: 'carrier',
        user_id: memberId,
        card_number: trimmedCarrierNo,
        balance: 0,
        color: '#EC4899',
        icon: trimmedCarrierNo.includes('@') ? '📧' : '🛍️',
        sort_order: paymentAccounts.length + 1,
      });

      const existsInPrev = paymentAccounts.some(a => a.id === createdAcc.id);
      nextAccounts = existsInPrev
        ? paymentAccounts.map(a => (a.id === createdAcc.id ? createdAcc : a))
        : [...paymentAccounts, createdAcc];

      setQuickBindCarrier(null);

      if (rawCsvText) {
        handleProcessCsvText(rawCsvText, '載具已建立', undefined, nextAccounts);
      }

      showAlert(
        '🎉 網購載具已建立',
        `已成功建立「${createdAcc.name || defaultName}」！日後發票將自動歸屬給【${memberName}】，且可隨時在「卡片與資產管理」中查閱！`
      );
    } catch (err: any) {
      showAlert('建立失敗', err.message || '發生未知錯誤');
    } finally {
      isBindingCarrierRef.current = false;
      setIsBindingCarrier(false);
    }
  };

  // 動作 2：綁定至「現有實體金融卡片」（真卡絕不重複）
  const handleBindToExistingCard = async (accountId: string) => {
    if (!quickBindCarrier || isBindingCarrierRef.current) return;
    const targetAccount = paymentAccounts.find(a => a.id === accountId);
    if (!targetAccount) return;

    isBindingCarrierRef.current = true;
    setIsBindingCarrier(true);

    try {
      const existingTokens = targetAccount.card_number
        ? targetAccount.card_number.split(/[,;\s]+/).map(t => t.trim()).filter(Boolean)
        : [];
      if (!existingTokens.includes(quickBindCarrier.carrierNo.trim())) {
        existingTokens.push(quickBindCarrier.carrierNo.trim());
      }
      const updatedCardNumber = existingTokens.join(', ');

      await updatePaymentAccount(targetAccount.id, {
        card_number: updatedCardNumber,
      });

      const nextAccounts = paymentAccounts.map(a =>
        a.id === targetAccount.id ? { ...a, card_number: updatedCardNumber } : a
      );

      setQuickBindCarrier(null);

      if (rawCsvText) {
        handleProcessCsvText(rawCsvText, '已綁定至現有卡片', undefined, nextAccounts);
      }

      showAlert(
        '🎉 成功綁定至現有卡片',
        `已將載具代號綁定至【${targetAccount.name}】！發票將直接對應此卡，絕不產生多餘重複卡片！`
      );
    } catch (err: any) {
      showAlert('綁定失敗', err.message || '發生未知錯誤');
    } finally {
      isBindingCarrierRef.current = false;
      setIsBindingCarrier(false);
    }
  };

  // 動作 3：建立全新實體金融卡片
  const handleCreateNewPhysicalCard = async (memberId: string) => {
    if (!quickBindCarrier || isBindingCarrierRef.current) return;
    isBindingCarrierRef.current = true;
    setIsBindingCarrier(true);

    const member = getMemberById(memberId);
    const memberName = member?.display_name || '家庭成員';

    const isStored =
      quickBindCarrier.carrierName?.includes('悠遊') ||
      quickBindCarrier.carrierName?.includes('一卡通') ||
      /^\d{10,16}$/.test(quickBindCarrier.carrierNo);

    try {
      const createdCard = await addPaymentAccount({
        name: `${memberName}的${quickBindCarrier.carrierName || (isStored ? '悠遊/一卡通' : '信用卡')}`,
        type: isStored ? 'stored_value' : 'credit_card',
        user_id: memberId,
        card_number: quickBindCarrier.carrierNo.trim(),
        last_four_digits: quickBindCarrier.carrierNo.trim().slice(-4),
        balance: 0,
        icon: isStored ? '🚌' : '💳',
        sort_order: paymentAccounts.length,
      });

      const nextAccounts = [...paymentAccounts, createdCard];

      setQuickBindCarrier(null);

      if (rawCsvText) {
        handleProcessCsvText(rawCsvText, '新卡片已建立', undefined, nextAccounts);
      }

      showAlert(
        '🎉 新卡片建立成功',
        `已為【${memberName}】建立實體卡片！`
      );
    } catch (err: any) {
      showAlert('建卡失敗', err.message || '發生未知錯誤');
    } finally {
      isBindingCarrierRef.current = false;
      setIsBindingCarrier(false);
    }
  };

  // 修改載具分流字典的歸屬成員
  const handleChangeRuleMemberConfirm = async (newMemberId: string) => {
    if (!changingRuleTarget || !currentLedger?.id) return;
    const member = getMemberById(newMemberId);
    const memberName = member?.display_name || '家庭成員';

    try {
      const isAccount = paymentAccounts.some(a => a.id === changingRuleTarget.id);
      let nextAccounts: PaymentAccount[] | undefined;
      let nextRules: CarrierRule[] | undefined;

      if (isAccount) {
        await updatePaymentAccount(changingRuleTarget.id, {
          user_id: newMemberId,
        });
        nextAccounts = paymentAccounts.map(a =>
          a.id === changingRuleTarget.id ? { ...a, user_id: newMemberId } : a
        );
      } else {
        const updatedRule = await addOrUpdateCarrierRule(currentLedger.id, {
          carrier_no: changingRuleTarget.carrier_no,
          carrier_name: changingRuleTarget.carrier_name,
          user_id: newMemberId,
        });
        nextRules = carrierRules.map(r => (r.id === updatedRule.id ? updatedRule : r));
        setCarrierRules(nextRules);
      }

      setChangingRuleTarget(null);

      if (rawCsvText) {
        handleProcessCsvText(rawCsvText, '變更歸屬成員', nextRules, nextAccounts);
      }

      showAlert(
        '✅ 歸屬人變更成功',
        `已將「${changingRuleTarget.carrier_name || changingRuleTarget.carrier_no}」之分流歸屬改為【${memberName}】！`
      );
    } catch (err: any) {
      showAlert('更新失敗', err.message || '發生未知錯誤');
    }
  };

  // 刪除載具分流規則（解綁）
  const handleDeleteCarrierRule = (rule: CarrierRule) => {
    showConfirm(
      '確認解除綁定',
      `確定要解除「${rule.carrier_name || rule.carrier_no}」的分流規則嗎？解除後相關發票將不再自動歸屬特定成員。`,
      async () => {
        if (!currentLedger?.id) return;
        const isAccount = paymentAccounts.some(a => a.id === rule.id);
        let nextAccounts: PaymentAccount[] | undefined;
        let nextRules: CarrierRule[] | undefined;

        if (isAccount) {
          await deletePaymentAccount(rule.id);
          nextAccounts = paymentAccounts.filter(a => a.id !== rule.id);
        } else {
          nextRules = await removeCarrierRule(currentLedger.id, rule.id);
          setCarrierRules(nextRules);
        }
        if (rawCsvText) {
          handleProcessCsvText(rawCsvText, '已解除分流規則', nextRules, nextAccounts);
        }
      }
    );
  };

  // 開啟未登記載具登記彈窗時自動推薦最合適模式
  const handleOpenQuickBind = (unreg: {
    carrierNo: string;
    carrierName?: string;
    invoiceCount: number;
    totalAmount: number;
  }) => {
    setQuickBindCarrier(unreg);
    setQuickBindSetShared(false);
    const name = unreg.carrierName || '';
    if (name.includes('悠遊') || name.includes('信用卡') || name.includes('金融卡')) {
      setQuickBindTab('bind_card'); // 實體卡預設推薦「綁定至現有真卡」
    } else {
      setQuickBindTab('rule'); // 蝦皮、PSN、MOMO 預設推薦「建立分流規則」
    }
  };

  // 執行雲端發票智慧同步（展示與測試模式）
  const handleRunSync = async () => {
    setIsSyncing(true);
    setSyncResult(null);

    try {
      await new Promise(resolve => setTimeout(resolve, 800));

      const mockInvoices = generateMockCloudInvoices(paymentAccounts);
      const defaultCategory = categories.find(c => c.type === 'expense') || categories[0];
      const defaultPayerId = currentUser?.id || members[0]?.id || '';
      const ledgerId = currentLedger?.id || '';

      const result = processCloudInvoicesSync(
        mockInvoices,
        transactions,
        paymentAccounts,
        members,
        defaultPayerId,
        ledgerId,
        defaultCategory?.id || '',
        carrierRules,
        categories
      );

      const updatedItems: { id: string; changedFields: string[] }[] = [];
      const createdIds: string[] = [];

      for (const item of result.updatedTransactions) {
        if (!item.isAlreadySynced) {
          await updateTransaction(item.transactionId, {
            ...item.updates,
            skipRecordMerchant: true,
          });
          updatedItems.push({
            id: item.transactionId,
            changedFields: item.changedFields || ['發票號碼'],
          });
        }
      }

      for (const item of result.newTransactions) {
        const createdId = await addTransaction({
          amount: item.data.amount,
          type: 'expense',
          category_id: item.data.category_id,
          paid_by: item.data.paid_by,
          merchant: item.data.merchant,
          payment_method: item.data.payment_method,
          account_id: item.data.account_id,
          note: item.data.note,
          invoice_number: item.data.invoice_number,
          invoice_random_code: item.data.invoice_random_code,
          transacted_at: item.data.transacted_at,
          invoice_sync_status: 'cloud_imported',
          cloud_synced_at: item.data.cloud_synced_at,
          cloud_carrier_name: item.data.cloud_carrier_name,
          invoice_items: item.data.invoice_items,
          skipRecordMerchant: true,
        });
        if (createdId) createdIds.push(createdId);
      }

      setLastImportSession({
        syncedAt: new Date().toISOString(),
        updatedItems,
        createdIds,
      });
      setSyncHistoryTab('all');
      setShowAllRecentHistory(false);

      setSyncResult(result);
    } catch (err: any) {
      showAlert('同步失敗', err.message || '發生未知錯誤');
    } finally {
      setIsSyncing(false);
    }
  };

  // 開啟財政部官方平台申請
  const handleOpenMofWebsite = () => {
    Linking.openURL('https://www.einvoice.nat.gov.tw/');
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={handleRequestClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
        style={styles.modalOverlay}
      >
        <View
          style={[
            styles.modalContent,
            { backgroundColor: isDark ? colors.background.card : '#FFFFFF' },
          ]}
        >
          {/* Web 端隱藏原生檔案選取器 */}
          {Platform.OS === 'web' && (
            <input
              id="mof-csv-file-input"
              type="file"
              accept=".csv,text/csv,text/plain"
              style={{ display: 'none' }}
              onChange={handleWebCsvFileSelect}
            />
          )}

          {/* 標題欄 */}
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.headerTitle, { color: colors.text.primary }]} maxFontSizeMultiplier={1.15} numberOfLines={1}>
                ☁️ 財政部雲端發票智慧同步
              </Text>
              <Text style={[styles.headerSubtitle, { color: colors.text.secondary }]} maxFontSizeMultiplier={1.08}>
                消費發票 CSV 匯入 · 依卡號與網購載具自動分流家庭成員
              </Text>
            </View>
            <TouchableOpacity onPress={handleRequestClose} style={styles.closeBtn} activeOpacity={0.7}>
              <Text style={{ fontSize: 18, color: colors.text.secondary }} maxFontSizeMultiplier={1.15}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            ref={bodyScrollRef}
            style={styles.bodyScroll}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            scrollEventThrottle={16}
            onScroll={(e) => {
              if (visible && !shouldRestoreScrollRef.current) {
                savedScrollYRef.current = e.nativeEvent.contentOffset.y;
              }
            }}
            onContentSizeChange={() => {
              restoreSavedScrollIfNeeded();
            }}
          >
            {/* 狀態提示橫幅 */}
            {statusBanner && (
              <View
                style={[
                  styles.statusBannerBox,
                  {
                    backgroundColor:
                      statusBanner.type === 'success'
                        ? isDark
                          ? 'rgba(16, 185, 129, 0.2)'
                          : '#ECFDF5'
                        : statusBanner.type === 'error'
                        ? isDark
                          ? 'rgba(239, 68, 68, 0.2)'
                          : '#FEF2F2'
                        : colors.brand.primarySubtle,
                    borderColor:
                      statusBanner.type === 'success'
                        ? '#10B981'
                        : statusBanner.type === 'error'
                        ? '#EF4444'
                        : colors.brand.primary,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.statusBannerText,
                    {
                      color:
                        statusBanner.type === 'success'
                          ? isDark ? '#6EE7B7' : '#065F46'
                          : statusBanner.type === 'error'
                          ? isDark ? '#FCA5A5' : '#991B1B'
                          : colors.brand.primaryText,
                    },
                  ]}
                >
                  {statusBanner.message}
                </Text>
              </View>
            )}

            {/* 共通性載具（手機條碼）置頂管理與共用設定 */}
            <View
              style={[
                styles.barcodeCard,
                {
                  backgroundColor: colors.background.cardSubtle,
                  borderColor: colors.border.default,
                },
              ]}
            >
              <View style={styles.cardHeaderRow}>
                <Text
                  style={[styles.cardHeaderTitle, { flex: 1, marginRight: 8 }]}
                  maxFontSizeMultiplier={1.15}
                >
                  📱 共通性載具（手機條碼）
                </Text>
                {mobileBarcodeResolution.effectiveEntry && onOpenMobileBarcode && (
                  <TouchableOpacity
                    style={[
                      styles.showBarcodeActionBtn,
                      {
                        backgroundColor: colors.brand.primarySubtle,
                        borderColor: colors.brand.primaryBorder,
                      },
                    ]}
                    onPress={() =>
                      onOpenMobileBarcode(mobileBarcodeResolution.effectiveEntry?.barcode)
                    }
                    activeOpacity={0.75}
                  >
                    <Text
                      style={styles.showBarcodeActionBtnText}
                      maxFontSizeMultiplier={1.1}
                      numberOfLines={1}
                    >
                      📱 出示條碼
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              <Text style={styles.barcodeHintText} maxFontSizeMultiplier={1.15}>
                {canManageAllBarcodes
                  ? '每位成員可登記自己的手機條碼（匯入發票自動分流）；可指定 1 支為「⭐ 全家共用」，未設定的家人將自動沿用。'
                  : '可設定個人手機條碼（匯入發票自動分流）；管理員解鎖後可管理全家成員並指定 1 支「⭐ 全家共用」。'}
              </Text>

              <View style={styles.memberBarcodeList}>
                {visibleBarcodeMembers.map(member => {
                  const entry = mobileBarcodeResolution.entries.find(
                    e => e.memberId === member.id
                  );
                  const isMe = member.id === currentUser?.id;
                  const canEditThisMember = canManageAllBarcodes || isMe;
                  const isEditingThis = editingBarcodeMemberId === member.id;
                  const sharedFallback =
                    !entry ? mobileBarcodeResolution.sharedEntry : undefined;
                  const trimmedEditCode = normalizeMobileBarcode(editingBarcodeInput);
                  const editCodeValid =
                    !trimmedEditCode || isValidMobileBarcode(trimmedEditCode);
                  const canClickBarcodeToShow = Boolean(
                    entry && onOpenMobileBarcode && (isMe || entry.isShared)
                  );

                  return (
                    <View
                      key={member.id}
                      style={[
                        styles.memberBarcodeItem,
                        {
                          backgroundColor: colors.background.card,
                          borderColor: entry?.isShared
                            ? colors.brand.primary
                            : colors.border.default,
                        },
                      ]}
                    >
                      <View style={styles.memberBarcodeTopRow}>
                        <View style={styles.memberBarcodeNameWrap}>
                          <Text
                            style={[
                              styles.memberBarcodeName,
                              { color: colors.text.primary },
                            ]}
                            maxFontSizeMultiplier={1.15}
                          >
                            {member.custom_name || member.display_name}
                            {isMe ? '（我）' : ''}
                          </Text>
                          {entry ? (
                            <View
                              style={[
                                styles.barcodeRoleBadge,
                                entry.isShared
                                  ? styles.barcodeRoleBadgeShared
                                  : styles.barcodeRoleBadgePersonal,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.barcodeRoleBadgeText,
                                  entry.isShared
                                    ? styles.barcodeRoleBadgeTextShared
                                    : styles.barcodeRoleBadgeTextPersonal,
                                ]}
                                maxFontSizeMultiplier={1.08}
                              >
                                {entry.isShared ? '⭐ 全家共用' : '👤 個人'}
                              </Text>
                            </View>
                          ) : sharedFallback ? (
                            <View style={styles.barcodeRoleBadgeInherit}>
                              <Text
                                style={styles.barcodeRoleBadgeInheritText}
                                maxFontSizeMultiplier={1.08}
                              >
                                🏠 沿用共用
                              </Text>
                            </View>
                          ) : null}
                        </View>

                        {canEditThisMember && !isEditingThis && (
                          <TouchableOpacity
                            style={[
                              styles.memberBarcodeEditBtn,
                              {
                                backgroundColor: colors.brand.primarySubtle,
                                borderColor: colors.brand.primaryBorder,
                              },
                            ]}
                            onPress={() => handleStartEditMemberBarcode(member.id)}
                            activeOpacity={0.75}
                          >
                            <Text
                              style={styles.editBarcodeBtnText}
                              maxFontSizeMultiplier={1.1}
                              numberOfLines={1}
                            >
                              {entry ? '✏️ 編輯' : '➕ 設定'}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>

                      {entry ? (
                        <View style={styles.memberBarcodeDetailRow}>
                          <TouchableOpacity
                            style={styles.memberBarcodeCodeTouch}
                            onPress={() =>
                              canClickBarcodeToShow && onOpenMobileBarcode?.(entry.barcode)
                            }
                            disabled={!canClickBarcodeToShow}
                            activeOpacity={0.7}
                          >
                            <Text
                              style={styles.barcodeText}
                              maxFontSizeMultiplier={1.15}
                            >
                              {entry.barcode}
                            </Text>
                          </TouchableOpacity>

                          <View style={styles.memberBarcodeActionGroup}>
                            {canManageAllBarcodes && (
                              <TouchableOpacity
                                style={[
                                  styles.toggleSharedChip,
                                  entry.isShared && styles.toggleSharedChipActive,
                                ]}
                                onPress={() => handleToggleSharedMemberBarcode(entry)}
                                disabled={isSavingMobileBarcode}
                                activeOpacity={0.75}
                              >
                                <Text
                                  style={[
                                    styles.toggleSharedChipText,
                                    entry.isShared && styles.toggleSharedChipTextActive,
                                  ]}
                                  maxFontSizeMultiplier={1.08}
                                  numberOfLines={1}
                                >
                                  {entry.isShared ? '取消共用' : '⭐ 設為共用'}
                                </Text>
                              </TouchableOpacity>
                            )}
                            {canEditThisMember && (
                              <TouchableOpacity
                                style={styles.deleteRuleBtn}
                                onPress={() => handleDeleteMemberBarcode(entry)}
                                disabled={isSavingMobileBarcode}
                                activeOpacity={0.7}
                              >
                                <Text style={styles.deleteRuleBtnText}>🗑️</Text>
                              </TouchableOpacity>
                            )}
                          </View>
                        </View>
                      ) : (
                        <Text
                          style={[
                            styles.memberBarcodeEmptyText,
                            { color: colors.text.secondary },
                          ]}
                          maxFontSizeMultiplier={1.12}
                        >
                          {sharedFallback
                            ? `自動沿用【${sharedFallback.ownerName}】的 ${sharedFallback.barcode}`
                            : '尚未設定手機條碼'}
                        </Text>
                      )}

                      {isEditingThis && (
                        <View
                          style={[
                            styles.barcodeEditBox,
                            {
                              backgroundColor: colors.background.cardSubtle,
                              borderColor: colors.border.default,
                            },
                          ]}
                        >
                          <TextInput
                            style={[
                              styles.barcodeInput,
                              {
                                backgroundColor: colors.background.input,
                                color: colors.text.primary,
                                borderColor: editCodeValid
                                  ? colors.brand.primary
                                  : '#EF4444',
                              },
                            ]}
                            value={editingBarcodeInput}
                            onChangeText={setEditingBarcodeInput}
                            placeholder="輸入 8 碼手機條碼，例如 /ABC+123"
                            placeholderTextColor="#94A3B8"
                            autoCapitalize="characters"
                            maxLength={8}
                          />
                          {!editCodeValid && (
                            <Text style={styles.barcodeValidationError}>
                              須為「/」開頭共 8 碼（僅限大寫英數與 + - .）
                            </Text>
                          )}

                          {canManageAllBarcodes && (
                            <TouchableOpacity
                              style={[
                                styles.sharedCheckRow,
                                editingBarcodeSetShared && {
                                  borderColor: colors.brand.primary,
                                  backgroundColor: colors.brand.primarySubtle,
                                },
                              ]}
                              onPress={() =>
                                setEditingBarcodeSetShared(prev => !prev)
                              }
                              activeOpacity={0.75}
                            >
                              <Text
                                style={[
                                  styles.sharedCheckText,
                                  { color: colors.text.primary },
                                ]}
                                maxFontSizeMultiplier={1.12}
                              >
                                {editingBarcodeSetShared ? '☑️ ' : '⬜ '}
                                設為⭐全家共用條碼（未設條碼家人自動沿用）
                              </Text>
                            </TouchableOpacity>
                          )}

                          <View style={styles.barcodeEditBtnRow}>
                            <TouchableOpacity
                              style={[
                                styles.barcodeEditCancelBtn,
                                { borderColor: colors.border.default },
                              ]}
                              onPress={handleCancelEditMemberBarcode}
                              disabled={isSavingMobileBarcode}
                              activeOpacity={0.75}
                            >
                              <Text
                                style={[
                                  styles.barcodeEditCancelBtnText,
                                  { color: colors.text.secondary },
                                ]}
                                maxFontSizeMultiplier={1.1}
                              >
                                取消
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[
                                styles.barcodeEditSaveBtn,
                                { backgroundColor: colors.brand.primary },
                                isSavingMobileBarcode && { opacity: 0.6 },
                              ]}
                              onPress={handleSaveMemberBarcode}
                              disabled={isSavingMobileBarcode}
                              activeOpacity={0.8}
                            >
                              <Text
                                style={[
                                  styles.barcodeEditSaveBtnText,
                                  { color: colors.brand.onPrimary },
                                ]}
                                maxFontSizeMultiplier={1.1}
                              >
                                {isSavingMobileBarcode ? '儲存中...' : '儲存條碼'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
            </View>

            {/* 1. 核心發票 CSV 檔案匯入專區 */}
            <View
              style={[
                styles.csvImportHeroCard,
                {
                  backgroundColor: colors.brand.primarySubtle,
                  borderColor: colors.brand.primaryBorder,
                },
              ]}
            >
              <View style={styles.heroHeaderRow}>
                <Text
                  style={styles.heroTitle}
                  maxFontSizeMultiplier={1.12}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                >
                  📂 匯入發票 CSV 檔案
                </Text>
                <View style={styles.heroBadge}>
                  <Text style={styles.heroBadgeText} maxFontSizeMultiplier={1.05} numberOfLines={1}>最推薦</Text>
                </View>
              </View>
              <Text style={styles.heroDesc} maxFontSizeMultiplier={1.08}>
                每月初財政部寄送的「消費發票彙整通知」CSV 附件，匯入後系統自動解析商品細項，並依卡號分流家庭成員！
              </Text>

              {/* 匯入動作按鈕列（方案 1B：滿版主鈕 + 雙等寬次鈕） */}
              <View style={styles.actionBtnGroup}>
                <TouchableOpacity
                  style={[
                    styles.primaryActionBtn,
                    isReadingFile && { opacity: 0.7 },
                  ]}
                  onPress={handleFileSelectBtnPress}
                  disabled={isReadingFile}
                  activeOpacity={0.8}
                >
                  {isReadingFile ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                      <ActivityIndicator size="small" color={colors.brand.onPrimary} />
                      <Text style={styles.primaryActionBtnText} maxFontSizeMultiplier={1.08} numberOfLines={1}>讀取中...</Text>
                    </View>
                  ) : (
                    <Text style={styles.primaryActionBtnText} maxFontSizeMultiplier={1.08} numberOfLines={1}>📂 選擇發票 CSV 檔案</Text>
                  )}
                </TouchableOpacity>

                <View style={styles.secondaryActionRow}>
                  <TouchableOpacity
                    style={[styles.secondaryActionBtn, { flex: 1 }]}
                    onPress={handlePasteClipboard}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.secondaryActionBtnText} maxFontSizeMultiplier={1.08} numberOfLines={1}>📋 讀取剪貼簿</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.secondaryActionBtn,
                      { flex: 1 },
                      showRawTextInput && {
                        backgroundColor: colors.background.modal,
                        borderColor: colors.brand.primary,
                      },
                    ]}
                    onPress={() => setShowRawTextInput(!showRawTextInput)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.secondaryActionBtnText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                      {showRawTextInput ? '▲ 收合文字框' : '✍️ 手動貼上'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* 手動文字輸入區塊（可收合） */}
              {showRawTextInput && (
                <View style={styles.rawInputBox}>
                  <TextInput
                    style={[
                      styles.rawTextInput,
                      {
                        backgroundColor: colors.background.input,
                        color: colors.text.primary,
                        borderColor: colors.border.default,
                      },
                    ]}
                    multiline
                    numberOfLines={5}
                    value={rawCsvText}
                    onChangeText={setRawCsvText}
                    placeholder="在此貼上財政部 CSV 內容 (包含 M| 與 D| 表頭)..."
                    placeholderTextColor="#94A3B8"
                  />
                  <TouchableOpacity
                    style={styles.parseRawBtn}
                    onPress={() => handleProcessCsvText(rawCsvText, '手動貼上')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.parseRawBtnText}>🔍 開始解析發票內容</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {/* 2. 發票解析即時預覽與確認區塊 */}
            {parsedInvoices && syncResult && (
              <View
                style={[
                  styles.previewSectionBox,
                  {
                    backgroundColor: colors.background.cardSubtle,
                    borderColor: '#10B981',
                  },
                ]}
              >
                <View style={styles.previewHeaderRow}>
                  <Text style={styles.previewTitle}>📊 發票分流預覽報告</Text>
                  <TouchableOpacity
                    onPress={() => {
                      setParsedInvoices(null);
                      setSyncResult(null);
                      setRawCsvText('');
                    }}
                  >
                    <Text style={styles.clearPreviewBtnText}>清除重新選取</Text>
                  </TouchableOpacity>
                </View>

                {/* 數據總覽 */}
                <View style={styles.statsSummaryGrid}>
                  <View style={styles.statsSummaryCol}>
                    <Text style={styles.statsSummaryLabel}>發票張數</Text>
                    <Text style={styles.statsSummaryVal}>{syncResult.stats.totalInvoices} 張</Text>
                  </View>
                  <View style={styles.statsSummaryCol}>
                    <Text style={styles.statsSummaryLabel}>總計消費額</Text>
                    <Text style={[styles.statsSummaryVal, { color: colors.brand.primaryText }]}>
                      NT$ {syncResult.stats.totalAmount.toLocaleString()}
                    </Text>
                  </View>
                  <View style={styles.statsSummaryCol}>
                    <Text style={styles.statsSummaryLabel}>自動分流</Text>
                    <Text style={[styles.statsSummaryVal, { color: isDark ? '#34D399' : '#10B981' }]}>
                      {syncResult.stats.newCount} 筆
                    </Text>
                  </View>
                  <View style={styles.statsSummaryCol}>
                    <Text style={styles.statsSummaryLabel}>補齊手動記帳</Text>
                    <Text style={[styles.statsSummaryVal, { color: isDark ? '#FBBF24' : '#F59E0B' }]}>
                      {syncResult.stats.updatedCount} 筆
                    </Text>
                  </View>
                </View>

                {syncResult.stats.alreadySyncedCount > 0 && (
                  <View style={styles.alreadySyncedNote}>
                    <Text style={styles.alreadySyncedNoteText}>
                      🛡️ 系統已自動辨識並略過 {syncResult.stats.alreadySyncedCount} 筆過去已匯入過的相同發票，絕不重複記帳！
                    </Text>
                  </View>
                )}

                {/* 3. 未登記載具提示與登記導引 */}
                {syncResult.unregisteredCarriers.length > 0 && (
                  <View style={styles.unregWarningBox}>
                    <Text style={styles.unregWarningTitle}>💡 偵測到尚未建立對應的載具</Text>
                    <Text style={styles.unregWarningDesc}>
                      以下載具已有發票，目前暫歸主要管理者。您可以點擊「➕ 登記」綁定現有卡片或建立網購分流規則：
                    </Text>
                    {syncResult.unregisteredCarriers.map(unreg => (
                      <View key={unreg.carrierNo} style={styles.unregCarrierRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.unregCarrierName}>
                            {unreg.carrierName || '載具代碼'}
                          </Text>
                          <Text style={styles.unregCarrierNo}>
                            代碼：{unreg.carrierNo}（共 {unreg.invoiceCount} 筆，NT$ {unreg.totalAmount.toLocaleString()}）
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={styles.quickAddCardBtn}
                          onPress={() => handleOpenQuickBind(unreg)}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.quickAddCardBtnText}>➕ 登記此載具</Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                )}

                {/* 本次預計更新明細預覽（僅顯示實際待補齊或待新增項目） */}
                {(() => {
                  const { items: pendingPreviewItems, totalPendingCount } = getPendingSyncPreviewItems(syncResult, 4);
                  if (totalPendingCount === 0) return null;

                  const previewTitle =
                    totalPendingCount <= 4
                      ? `📝 本次預計更新明細（共 ${totalPendingCount} 筆）：`
                      : `📝 本次預計更新明細（前 ${pendingPreviewItems.length} 筆／共 ${totalPendingCount} 筆）：`;

                  return (
                    <>
                      <Text style={styles.invoicePreviewListTitle}>
                        {previewTitle}
                      </Text>
                      {pendingPreviewItems.map(item => {
                        const inv = item.invoice;
                        const itemsSummary =
                          inv.items && inv.items.length > 0
                            ? inv.items.map(i => `${i.name} ($${i.amount})`).join('、')
                            : '無明細清單';
                        const inferredCat =
                          item.kind === 'new' && item.categoryId
                            ? categories.find(c => c.id === item.categoryId)
                            : undefined;

                        return (
                          <View
                            key={`${item.kind}_${inv.invoiceNumber}`}
                            style={[
                              styles.previewInvoiceItem,
                              {
                                backgroundColor: colors.background.card,
                                borderColor: colors.border.default,
                              },
                            ]}
                          >
                            <View style={styles.previewInvoiceTopRow}>
                              <Text style={[styles.previewInvoiceMerchant, { color: colors.text.primary }]} numberOfLines={1}>
                                {item.displayMerchant}
                              </Text>
                              <Text style={styles.previewInvoiceAmount}>
                                NT$ {inv.amount.toLocaleString()}
                              </Text>
                            </View>
                            <View style={[styles.previewInvoiceMetaRow, { flexWrap: 'wrap', gap: 6 }]}>
                              <Text style={styles.previewInvoiceDate}>
                                📅 {inv.invoiceDate} · 發票 {inv.invoiceNumber}
                              </Text>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                                {item.kind === 'new' ? (
                                  <View
                                    style={[
                                      styles.previewCarrierBadge,
                                      { backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#D1FAE5' },
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.previewCarrierBadgeText,
                                        { color: isDark ? '#6EE7B7' : '#047857' },
                                      ]}
                                      maxFontSizeMultiplier={1.08}
                                    >
                                      {inferredCat
                                        ? `🏷️ ${inferredCat.icon ? `${inferredCat.icon} ` : ''}${inferredCat.name}`
                                        : '✨ 自動新增'}
                                    </Text>
                                  </View>
                                ) : (
                                  <View
                                    style={[
                                      styles.previewCarrierBadge,
                                      { backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7' },
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.previewCarrierBadgeText,
                                        { color: isDark ? '#FCD34D' : '#B45309' },
                                      ]}
                                      maxFontSizeMultiplier={1.08}
                                    >
                                      ✏️ 補齊既有
                                    </Text>
                                  </View>
                                )}
                                <View style={styles.previewCarrierBadge}>
                                  <Text style={styles.previewCarrierBadgeText} maxFontSizeMultiplier={1.08}>
                                    {inv.carrierName || (inv.carrierNo?.startsWith('/') ? '手機條碼' : '載具')}
                                  </Text>
                                </View>
                              </View>
                            </View>
                            {item.kind === 'updated' && item.changedFields && item.changedFields.length > 0 && (
                              <Text
                                style={[
                                  styles.previewInvoiceItems,
                                  {
                                    color: isDark ? '#FCD34D' : '#B45309',
                                    fontWeight: '700',
                                    marginBottom: 2,
                                  },
                                ]}
                                numberOfLines={1}
                              >
                                ✨ 將補齊：{item.changedFields.join('、')}
                              </Text>
                            )}
                            <Text
                              style={[styles.previewInvoiceItems, { color: colors.text.secondary }]}
                              numberOfLines={1}
                            >
                              🛒 {itemsSummary}
                            </Text>
                          </View>
                        );
                      })}
                    </>
                  );
                })()}

                {/* 確認執行匯入按鈕 */}
                {(() => {
                  const pendingImportCount = syncResult.stats.newCount + syncResult.stats.updatedCount;
                  const isNoPending = pendingImportCount === 0;
                  return (
                    <TouchableOpacity
                      style={[
                        styles.confirmImportBtn,
                        isNoPending && {
                          backgroundColor: colors.background.cardSubtle,
                          borderWidth: 1,
                          borderColor: colors.border.default,
                        },
                        isExecutingImport && { opacity: 0.7 },
                      ]}
                      onPress={handleExecuteImport}
                      disabled={isExecutingImport || isNoPending}
                      activeOpacity={0.85}
                    >
                      {isExecutingImport ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <ActivityIndicator color="#FFFFFF" size="small" />
                          <Text style={styles.confirmImportBtnText}>正在同步寫入帳本資料庫...</Text>
                        </View>
                      ) : (
                        <Text
                          style={[
                            styles.confirmImportBtnText,
                            isNoPending && { color: colors.text.muted },
                          ]}
                        >
                          {isNoPending
                            ? '✅ 全部發票均已同步，無需匯入'
                            : `✅ 確認匯入並同步至帳本 (共 ${pendingImportCount} 筆更新)`}
                        </Text>
                      )}
                    </TouchableOpacity>
                  );
                })()}
              </View>
            )}

            {/* 2.5 跨裝置待核對雲端發票工作台（近 14 天同步；全部核完自動收合為精簡入口） */}
            {(syncedChangeListState.totalAllCloudCount > 0 || syncedChangeListState.sessionHasItems) && (
              syncedChangeListState.globalScopeCount === 0 ? (
                <View
                  style={[
                    styles.reviewClearedBanner,
                    {
                      backgroundColor: colors.background.cardSubtle,
                      borderColor: colors.border.default,
                    },
                  ]}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[styles.reviewClearedTitle, { color: isDark ? '#34D399' : '#047857' }]}
                      maxFontSizeMultiplier={1.08}
                    >
                      {syncedChangeListState.isSessionMode
                        ? '✅ 本次同步異動已全部核對完成'
                        : `✅ 近 ${CLOUD_REVIEW_WINDOW_DAYS} 天雲端發票皆已核對`}
                    </Text>
                    <Text
                      style={[styles.reviewClearedSub, { color: colors.text.secondary }]}
                      maxFontSizeMultiplier={1.08}
                    >
                      {`帳本累計已同步 ${syncedChangeListState.totalAllCloudCount} 筆雲端發票`}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    {syncedChangeListState.isSessionMode && syncedChangeListState.totalPending14dCount > 0 && (
                      <TouchableOpacity
                        style={[
                          styles.syncModeSwitchBtn,
                          {
                            backgroundColor: colors.brand.primarySubtle,
                            borderColor: colors.brand.primaryBorder,
                          },
                        ]}
                        onPress={() => setShowAllRecentHistory(true)}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.syncModeSwitchText, { color: colors.brand.primaryText }]} maxFontSizeMultiplier={1.08}>
                          {`待核對 (${syncedChangeListState.totalPending14dCount})`}
                        </Text>
                      </TouchableOpacity>
                    )}
                    {onOpenAllCloudSyncedInLedger && syncedChangeListState.totalAllCloudCount > 0 && (
                      <TouchableOpacity
                        style={[
                          styles.syncModeSwitchBtn,
                          {
                            backgroundColor: colors.brand.primarySubtle,
                            borderColor: colors.brand.primaryBorder,
                          },
                        ]}
                        onPress={() => {
                          shouldRestoreScrollRef.current = false;
                          savedScrollYRef.current = 0;
                          resetPendingDraftState();
                          onOpenAllCloudSyncedInLedger('all', {
                            viewMode: 'all',
                            memberId: 'all',
                          });
                        }}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.syncModeSwitchText, { color: colors.brand.primaryText }]} maxFontSizeMultiplier={1.08}>
                          看全部 ➔
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              ) : (
                <View
                  style={[
                    styles.syncChangesCard,
                    {
                      backgroundColor: colors.background.cardSubtle,
                      borderColor: colors.brand.primaryBorder,
                    },
                  ]}
                >
                  <View style={styles.syncChangesHeaderRow}>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[styles.syncChangesTitle, { color: colors.brand.primaryText }]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.8}
                        maxFontSizeMultiplier={1.08}
                      >
                        {syncedChangeListState.isSessionMode
                          ? `📋 本次待核對 (${syncedChangeListState.totalCount} 筆)`
                          : `🔍 待核對發票 (${CLOUD_REVIEW_WINDOW_DAYS}天內 · ${syncedChangeListState.totalCount}筆)`}
                      </Text>
                      <Text
                        style={[styles.syncChangesSubtitle, { color: colors.text.secondary }]}
                        maxFontSizeMultiplier={1.08}
                      >
                        確認補齊對象與自動新增分類是否正確，核對後將跨裝置同步移出清單
                      </Text>
                    </View>
                  </View>

                  {/* 頂部操作列：雙段切換開關（全家｜只看我） + 一鍵全部核對 + 本次/近14天切換 */}
                  <View style={styles.reviewActionToolbar}>
                    {members.length > 1 && !!currentUser?.id && (
                      <View
                        style={[
                          styles.reviewScopeSwitch,
                          {
                            backgroundColor: colors.background.modal,
                            borderColor: colors.border.default,
                          },
                        ]}
                      >
                        <TouchableOpacity
                          style={[
                            styles.reviewScopeOption,
                            reviewOwnerScope === 'all' && {
                              backgroundColor: colors.brand.primarySubtle,
                              borderColor: colors.brand.primaryBorder,
                            },
                          ]}
                          onPress={() => setReviewOwnerScope('all')}
                          activeOpacity={0.75}
                        >
                          <Text
                            style={[
                              styles.reviewScopeOptionText,
                              { color: reviewOwnerScope === 'all' ? colors.brand.primaryText : colors.text.secondary },
                            ]}
                            maxFontSizeMultiplier={1.08}
                            numberOfLines={1}
                          >
                            {`全家 ${syncedChangeListState.globalScopeCount}`}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.reviewScopeOption,
                            reviewOwnerScope === 'mine' && {
                              backgroundColor: colors.brand.primarySubtle,
                              borderColor: colors.brand.primaryBorder,
                            },
                          ]}
                          onPress={() => setReviewOwnerScope('mine')}
                          activeOpacity={0.75}
                        >
                          <Text
                            style={[
                              styles.reviewScopeOptionText,
                              { color: reviewOwnerScope === 'mine' ? colors.brand.primaryText : colors.text.secondary },
                            ]}
                            maxFontSizeMultiplier={1.08}
                            numberOfLines={1}
                          >
                            {`只看我 ${syncedChangeListState.myScopeCount}`}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}

                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 'auto', flexShrink: 0 }}>
                      {syncedChangeListState.sessionHasItems && (
                        <TouchableOpacity
                          style={[
                            styles.syncModeSwitchBtn,
                            {
                              backgroundColor: colors.background.modal,
                              borderColor: colors.border.default,
                            },
                          ]}
                          onPress={() => setShowAllRecentHistory(!showAllRecentHistory)}
                          activeOpacity={0.75}
                        >
                          <Text
                            style={[styles.syncModeSwitchText, { color: colors.text.secondary }]}
                            maxFontSizeMultiplier={1.08}
                            numberOfLines={1}
                          >
                            {showAllRecentHistory ? '只看本次' : `近 ${CLOUD_REVIEW_WINDOW_DAYS} 天`}
                          </Text>
                        </TouchableOpacity>
                      )}
                      {syncedChangeListState.reviewableItems.length > 0 && (
                        <TouchableOpacity
                          style={[
                            styles.batchReviewBtn,
                            {
                              backgroundColor: isDark ? 'rgba(16, 185, 129, 0.22)' : '#DCFCE7',
                              borderColor: isDark ? 'rgba(52, 211, 153, 0.45)' : '#86EFAC',
                            },
                            isBatchReviewing && { opacity: 0.6 },
                          ]}
                          onPress={handleBatchMarkReviewed}
                          disabled={isBatchReviewing}
                          activeOpacity={0.75}
                        >
                          <Text
                            style={[styles.batchReviewBtnText, { color: isDark ? '#6EE7B7' : '#15803D' }]}
                            maxFontSizeMultiplier={1.08}
                            numberOfLines={1}
                          >
                            {isBatchReviewing ? '核對中...' : `✓ 全部核對 ${syncedChangeListState.reviewableItems.length}`}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>

                  {/* 三態分類切換列 */}
                  <View
                    style={[
                      styles.syncTabRow,
                      { backgroundColor: colors.background.modal, borderWidth: 1, borderColor: colors.border.default },
                    ]}
                  >
                    <TouchableOpacity
                      style={[
                        styles.syncTabBtn,
                        syncHistoryTab === 'all' && [
                          styles.syncTabBtnActive,
                          { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primaryBorder, borderWidth: 1 },
                        ],
                      ]}
                      onPress={() => setSyncHistoryTab('all')}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[
                          styles.syncTabBtnText,
                          { color: colors.text.secondary },
                          syncHistoryTab === 'all' && { color: colors.brand.primaryText },
                        ]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.78}
                        maxFontSizeMultiplier={1.08}
                      >
                        全部 ({syncedChangeListState.totalCount})
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.syncTabBtn,
                        syncHistoryTab === 'matched_cloud' && [
                          styles.syncTabBtnActive,
                          isDark && { backgroundColor: colors.background.card },
                        ],
                      ]}
                      onPress={() => setSyncHistoryTab('matched_cloud')}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[
                          styles.syncTabBtnText,
                          { color: colors.text.secondary },
                          syncHistoryTab === 'matched_cloud' && { color: isDark ? '#FBBF24' : '#B45309' },
                        ]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.78}
                        maxFontSizeMultiplier={1.08}
                      >
                        ✏️ 補齊 ({syncedChangeListState.matchedCount})
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.syncTabBtn,
                        syncHistoryTab === 'cloud_imported' && [
                          styles.syncTabBtnActive,
                          isDark && { backgroundColor: colors.background.card },
                        ],
                      ]}
                      onPress={() => setSyncHistoryTab('cloud_imported')}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[
                          styles.syncTabBtnText,
                          { color: colors.text.secondary },
                          syncHistoryTab === 'cloud_imported' && { color: isDark ? '#34D399' : '#047857' },
                        ]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.78}
                        maxFontSizeMultiplier={1.08}
                      >
                        🆕 新增 ({syncedChangeListState.importedCount})
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {syncedChangeListState.displayedItems.length === 0 ? (
                    <Text
                      style={[styles.syncEmptyHint, { color: colors.text.secondary }]}
                      maxFontSizeMultiplier={1.08}
                    >
                      此篩選條件目前沒有待核對交易。
                    </Text>
                  ) : (
                    syncedChangeListState.displayedItems.map(item => {
                      const tx = item.transaction;
                      const isMatched = item.syncType === 'matched_cloud';
                      const payerName = tx.paid_by
                        ? (getMemberById(tx.paid_by)?.display_name || tx.payer_profile?.display_name || '成員')
                        : '成員';
                      const dateLabel = extractLocalYmdFromIso(tx.transacted_at);
                      const carrierLabel = formatCloudCarrierDisplayLabel(tx.cloud_carrier_name);
                      const inferredCat = !isMatched
                        ? (categories.find(c => c.id === tx.category_id) || tx.category)
                        : undefined;
                      const canReview = canReviewCloudInvoiceTransaction(tx, currentUser, currentLedger, isAdminMode);
                      const isThisReviewing = reviewingTxId === tx.id;
                      const isThisMerging = mergingTxId === tx.id;
                      const matchedReviewDisplay = isMatched
                        ? buildMatchedCloudReviewDisplayText(tx, item.changedFields)
                        : null;
                      const potentialDup = !isMatched
                        ? findPotentialDuplicateManualTransaction(tx, transactions)
                        : undefined;
                      const potentialDupDate = potentialDup ? extractLocalYmdFromIso(potentialDup.transacted_at) : '';
                      const canMergePotentialDup = !!(
                        potentialDup &&
                        canReview &&
                        canReviewCloudInvoiceTransaction(potentialDup, currentUser, currentLedger, isAdminMode)
                      );

                      return (
                        <View
                          key={tx.id}
                          style={[
                            styles.syncChangeItemCard,
                            {
                              backgroundColor: isDark ? colors.background.card : '#FFFFFF',
                              borderColor: isDark ? colors.border.default : '#E2E8F0',
                            },
                          ]}
                        >
                          <TouchableOpacity
                            onPress={() => handleOpenTransactionFromModal(tx)}
                            activeOpacity={0.75}
                          >
                            <View style={styles.syncChangeTopRow}>
                              <View
                                style={[
                                  styles.syncChangeTypeBadge,
                                  isMatched
                                    ? {
                                        backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
                                        borderColor: isDark ? 'rgba(251, 191, 36, 0.45)' : '#FCD34D',
                                      }
                                    : {
                                        backgroundColor: colors.brand.primarySubtle,
                                        borderColor: colors.brand.primaryBorder,
                                      },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.syncChangeTypeBadgeText,
                                    {
                                      color: isMatched
                                        ? (isDark ? '#FCD34D' : '#B45309')
                                        : colors.brand.primaryText,
                                    },
                                  ]}
                                  numberOfLines={1}
                                  maxFontSizeMultiplier={1.08}
                                >
                                  {isMatched ? '✏️ 修改補齊' : '🆕 雲端新增'}
                                </Text>
                              </View>
                              <Text
                                style={[styles.syncChangeMerchant, { color: colors.text.primary }]}
                                numberOfLines={1}
                                maxFontSizeMultiplier={1.12}
                              >
                                {tx.merchant || '未命名消費'}
                              </Text>
                              <Text
                                style={[styles.syncChangeAmount, { color: isDark ? '#FCA5A5' : '#DC2626' }]}
                                maxFontSizeMultiplier={1.12}
                              >
                                -NT$ {Number(tx.amount).toLocaleString()}
                              </Text>
                            </View>

                            <Text
                              style={[styles.syncChangeMetaText, { color: colors.text.secondary }]}
                              numberOfLines={1}
                              maxFontSizeMultiplier={1.08}
                            >
                              {dateLabel}
                              {tx.invoice_number ? ` · ☁️ ${tx.invoice_number}` : ''}
                            </Text>
                            <Text
                              style={[styles.syncChangeMetaSubText, { color: colors.text.secondary }]}
                              numberOfLines={1}
                              maxFontSizeMultiplier={1.08}
                            >
                              {payerName}
                              {carrierLabel ? ` · ${carrierLabel}` : ''}
                            </Text>

                            {isMatched && matchedReviewDisplay ? (
                              <>
                                <Text
                                  style={[styles.syncChangeDiffHint, { color: isDark ? '#FBBF24' : '#B45309' }]}
                                  numberOfLines={2}
                                  maxFontSizeMultiplier={1.08}
                                >
                                  {matchedReviewDisplay.primaryHint}
                                </Text>
                                {!!matchedReviewDisplay.itemSummary && (
                                  <Text
                                    style={[styles.syncChangeItemSummary, { color: colors.text.secondary }]}
                                    numberOfLines={1}
                                    maxFontSizeMultiplier={1.08}
                                  >
                                    🛒 {matchedReviewDisplay.itemSummary}
                                  </Text>
                                )}
                              </>
                            ) : inferredCat ? (
                              <Text
                                style={[styles.syncChangeDiffHint, { color: isDark ? '#34D399' : '#047857' }]}
                                numberOfLines={1}
                                maxFontSizeMultiplier={1.08}
                              >
                                自動分類：{inferredCat.icon ? `${inferredCat.icon} ` : ''}{inferredCat.name}
                              </Text>
                            ) : null}
                          </TouchableOpacity>

                          {potentialDup && (
                            <View
                              style={[
                                styles.duplicateWarnPill,
                                {
                                  backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#FFFBEB',
                                  borderColor: isDark ? 'rgba(251, 191, 36, 0.4)' : '#FDE68A',
                                },
                              ]}
                            >
                              <Text
                                style={[styles.duplicateWarnText, { color: isDark ? '#FCD34D' : '#B45309' }]}
                                maxFontSizeMultiplier={1.08}
                              >
                                {`⚠️ ${potentialDupDate} 有同金額手動記帳（${potentialDup.merchant || '未命名消費'}），請確認是否重複`}
                              </Text>
                              <View style={styles.duplicateActionRow}>
                                <TouchableOpacity
                                  style={[
                                    styles.duplicateActionBtn,
                                    {
                                      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#FFFFFF',
                                      borderColor: isDark ? 'rgba(251, 191, 36, 0.45)' : '#F59E0B',
                                    },
                                  ]}
                                  onPress={() => handleOpenTransactionFromModal(potentialDup)}
                                  activeOpacity={0.75}
                                >
                                  <Text
                                    style={[styles.duplicateActionBtnText, { color: isDark ? '#FDE68A' : '#B45309' }]}
                                    numberOfLines={1}
                                    maxFontSizeMultiplier={1.08}
                                  >
                                    👁️ 查看原記帳
                                  </Text>
                                </TouchableOpacity>

                                {canMergePotentialDup && (
                                  <TouchableOpacity
                                    style={[
                                      styles.duplicateActionBtn,
                                      {
                                        backgroundColor: isDark ? 'rgba(217, 119, 6, 0.34)' : '#FEF3C7',
                                        borderColor: isDark ? '#FBBF24' : '#D97706',
                                      },
                                      (isThisMerging || isThisReviewing || isBatchReviewing) && { opacity: 0.6 },
                                    ]}
                                    onPress={() => handleConfirmMergeDuplicateToManual(tx, potentialDup)}
                                    disabled={isThisMerging || isThisReviewing || isBatchReviewing}
                                    activeOpacity={0.75}
                                  >
                                    <Text
                                      style={[styles.duplicateActionBtnText, { color: isDark ? '#FEF3C7' : '#92400E' }]}
                                      numberOfLines={1}
                                      maxFontSizeMultiplier={1.08}
                                    >
                                      {isThisMerging ? '合併中...' : '🔗 合併至原記帳'}
                                    </Text>
                                  </TouchableOpacity>
                                )}
                              </View>
                            </View>
                          )}

                          <View style={[styles.reviewCardFooterRow, { borderTopColor: colors.border.default }]}>
                            {canReview ? (
                              <TouchableOpacity
                                style={[
                                  styles.singleReviewBtn,
                                  {
                                    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#DCFCE7',
                                    borderColor: isDark ? 'rgba(52, 211, 153, 0.45)' : '#86EFAC',
                                  },
                                  (isThisReviewing || isBatchReviewing || isThisMerging) && { opacity: 0.6 },
                                ]}
                                onPress={() => handleMarkSingleReviewed(tx)}
                                disabled={isThisReviewing || isBatchReviewing || isThisMerging}
                                activeOpacity={0.75}
                              >
                                <Text
                                  style={[styles.singleReviewBtnText, { color: isDark ? '#6EE7B7' : '#15803D' }]}
                                  maxFontSizeMultiplier={1.08}
                                >
                                  {isThisReviewing ? '核對中...' : '✓ 正確'}
                                </Text>
                              </TouchableOpacity>
                            ) : (
                              <Text style={[styles.waitOtherReviewText, { color: colors.text.muted }]} maxFontSizeMultiplier={1.08}>
                                {`⏳ 待 ${payerName} 核對`}
                              </Text>
                            )}

                            <TouchableOpacity
                              style={styles.reviewEditLinkBtn}
                              onPress={() => handleOpenTransactionFromModal(tx)}
                              activeOpacity={0.75}
                            >
                              <Text
                                style={[styles.syncChangeActionHint, { color: colors.brand.primaryText }]}
                                maxFontSizeMultiplier={1.08}
                              >
                                {canReview ? '編輯 / 調整 ›' : '查看明細 ›'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })
                  )}

                  {syncedChangeListState.hasMoreItems && (
                    <TouchableOpacity
                      style={[styles.expandReviewBtn, { borderColor: colors.border.default }]}
                      onPress={() => setShowAllPendingReviews(!showAllPendingReviews)}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.expandReviewBtnText, { color: colors.brand.primaryText }]} maxFontSizeMultiplier={1.08}>
                        {showAllPendingReviews
                          ? '收合預覽 ▴'
                          : `展開查看全部 (${syncedChangeListState.filteredTotalCount} 筆) ▾`}
                      </Text>
                    </TouchableOpacity>
                  )}

                  {onOpenAllCloudSyncedInLedger && syncedChangeListState.totalPending14dCount > 0 && (
                    <TouchableOpacity
                      style={[
                        styles.viewAllInLedgerBtn,
                        {
                          backgroundColor: colors.brand.primarySubtle,
                          borderColor: colors.brand.primaryBorder,
                        },
                      ]}
                      onPress={() => {
                        shouldRestoreScrollRef.current = false;
                        savedScrollYRef.current = 0;
                        resetPendingDraftState();
                        if (syncedChangeListState.pending14dMatchingFilterCount > 0) {
                          const targetMemberId =
                            members.length > 1 && reviewOwnerScope === 'mine' && currentUser?.id
                              ? currentUser.id
                              : 'all';
                          onOpenAllCloudSyncedInLedger(syncHistoryTab, {
                            viewMode: 'unreviewed',
                            memberId: targetMemberId,
                          });
                        } else {
                          onOpenAllCloudSyncedInLedger('all', {
                            viewMode: 'unreviewed',
                            memberId: 'all',
                          });
                        }
                      }}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[styles.viewAllInLedgerBtnText, { color: colors.brand.primaryText }]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.82}
                        maxFontSizeMultiplier={1.08}
                      >
                        {syncedChangeListState.pending14dMatchingFilterCount > 0
                          ? `🔍 到明細頁查看待核對 (${syncedChangeListState.pending14dMatchingFilterCount} 筆) ➔`
                          : `🔍 到明細頁查看全部待核對 (${syncedChangeListState.totalPending14dCount} 筆) ➔`}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              )
            )}

            {/* 4. 實體金融卡片載具對照（錢包裡的真卡） */}
            <View style={styles.sectionBox}>
              <Text style={[styles.sectionTitle, { color: colors.text.primary }]}>
                💳 實體金融卡片載具對應（真金白銀）
              </Text>
              <Text style={[styles.sectionDesc, { color: colors.text.secondary }]}>
                發票出現這些卡號時，系統會自動歸入該真實卡片與持卡人，絕不重複多建卡片：
              </Text>

              {cardMappings.length === 0 ? (
                <Text style={styles.emptyCardHint}>目前尚未建立任何卡片，可至「設定」新增。</Text>
              ) : (
                cardMappings.map(({ account, ownerName, cardDisplay }) => (
                  <View
                    key={account.id}
                    style={[
                      styles.cardItemRow,
                      {
                        backgroundColor: colors.background.cardSubtle,
                        borderColor: colors.border.default,
                      },
                    ]}
                  >
                    <View style={styles.cardItemIconBox}>
                      <Text style={{ fontSize: 18 }}>
                        {account.type === 'stored_value' ? '🚌' : '💳'}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.cardItemName, { color: colors.text.primary }]}>
                        {account.name}
                      </Text>
                      <Text style={[styles.cardItemDetail, { color: colors.text.secondary }]}>
                        卡號/代碼：{cardDisplay}
                      </Text>
                    </View>
                    <View style={styles.cardOwnerPill}>
                      <Text style={styles.cardOwnerPillText}>👤 歸屬【{ownerName}】</Text>
                    </View>
                  </View>
                ))
              )}
            </View>

            {/* 5. 網購與會員分流字典（隱喻的第三張卡） */}
            <View style={styles.sectionBox}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={[styles.sectionTitle, { color: colors.text.primary }]}>
                  🛍️ 網購與會員分流字典（隱喻的第三張卡）
                </Text>
                <View style={styles.ruleCountBadge}>
                  <Text style={styles.ruleCountBadgeText}>{allCarrierRules.length} 條規則</Text>
                </View>
              </View>
              <Text style={[styles.sectionDesc, { color: colors.text.secondary }]}>
                專門處理蝦皮、MOMO、Netflix 等非實體卡載具，只記錄歸屬成員，不污染卡片資產：
              </Text>

              {allCarrierRules.length === 0 ? (
                <View style={styles.emptyRuleBox}>
                  <Text style={styles.emptyRuleHint}>
                    目前尚無分流規則。匯入發票時若有蝦皮、MOMO 等載具，點擊「登記」即可一鍵加入！
                  </Text>
                </View>
              ) : (
                allCarrierRules.map(rule => {
                  const owner = getMemberById(rule.user_id);
                  const ownerName = owner?.display_name || '未指定成員';
                  return (
                    <View
                      key={rule.id}
                      style={[
                        styles.ruleItemRow,
                        {
                          backgroundColor: colors.background.cardSubtle,
                          borderColor: colors.border.default,
                        },
                      ]}
                    >
                      <View style={styles.ruleItemIconBox}>
                        <Text style={{ fontSize: 18 }}>
                          {rule.carrier_name?.includes('蝦皮')
                            ? '🛍️'
                            : rule.carrier_name?.includes('PSN') || rule.carrier_name?.includes('Netflix')
                            ? '🎮'
                            : '🏷️'}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.ruleItemName, { color: colors.text.primary }]}>
                          {rule.carrier_name || '網購載具'}
                        </Text>
                        <Text style={[styles.ruleItemDetail, { color: colors.text.secondary }]}>
                          代碼：{rule.carrier_no}
                        </Text>
                      </View>
                      <View style={styles.ruleActionGroup}>
                        <TouchableOpacity
                          style={styles.ruleOwnerBadgeBtn}
                          onPress={() => setChangingRuleTarget(rule)}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.ruleOwnerBadgeText}>👤【{ownerName}】 ✏️換人</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.deleteRuleBtn}
                          onPress={() => handleDeleteCarrierRule(rule)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.deleteRuleBtnText}>🗑️</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </View>

            {/* 官方 Email 發票通知設定指引 */}
            <View
              style={[
                styles.emailGuideBox,
                {
                  backgroundColor: isDark ? 'rgba(245, 158, 11, 0.1)' : '#FFFBEB',
                  borderColor: isDark ? 'rgba(245, 158, 11, 0.3)' : '#FDE68A',
                },
              ]}
            >
              <Text style={styles.emailGuideTitle}>
                📧 如何開啟財政部每月/每期發票自動寄送？
              </Text>
              <Text style={styles.emailGuideText}>
                1. 登入「財政部電子發票整合服務平台」➔ 進入「手機條碼專區」。{'\n'}
                2. 展開「通知設定」➔「寄送消費資訊」。{'\n'}
                3. 勾選「每月寄送」或「每期寄送」（建議勾選每期寄送，一次涵蓋雙月完整發票）。{'\n'}
                4. 收到官方寄達的 Email 附件 CSV 後，直接匯入此處即可！
              </Text>
              <TouchableOpacity
                style={styles.openMofBtn}
                onPress={handleOpenMofWebsite}
                activeOpacity={0.7}
              >
                <Text style={styles.openMofBtnText}>🔗 前往財政部電子發票平台設定 ➔</Text>
              </TouchableOpacity>
            </View>

            {/* 同步模擬測試按鈕 (保留供測試與演示) */}
            <View style={styles.actionCard}>
              <Text style={styles.actionCardTitle}>⚡ 模擬雲端發票自動比對測試</Text>
              <Text style={styles.actionCardDesc}>
                無 CSV 檔案時，亦可立即模擬抓取 3 筆測試發票（含悠遊卡咖啡、全聯買菜、中油加油）驗證比對引擎：
              </Text>

              <TouchableOpacity
                style={[styles.runSyncBtn, isSyncing && { opacity: 0.7 }]}
                onPress={handleRunSync}
                disabled={isSyncing}
                activeOpacity={0.8}
              >
                {isSyncing ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <ActivityIndicator color="#FFFFFF" size="small" />
                    <Text style={styles.runSyncBtnText}>正在執行智慧比對測試...</Text>
                  </View>
                ) : (
                  <Text style={styles.runSyncBtnText}>🚀 執行模擬雲端同步測試</Text>
                )}
              </TouchableOpacity>
            </View>
          </ScrollView>

          {/* 登記新載具彈窗（手機條碼專屬歸屬 / 網購分流 / 綁定真卡 / 建立真卡） */}
          {quickBindCarrier && (
            <View style={styles.quickBindOverlay}>
              <View
                style={[
                  styles.quickBindCard,
                  { backgroundColor: isDark ? colors.background.card : '#FFFFFF' },
                ]}
              >
                <Text style={[styles.quickBindTitle, { color: colors.text.primary }]}>
                  {isMobileBarcodeCode(quickBindCarrier.carrierNo)
                    ? `📱 登記手機條碼：${normalizeMobileBarcode(quickBindCarrier.carrierNo)}`
                    : `💡 登記新載具：${quickBindCarrier.carrierName || '載具代碼'}`}
                </Text>
                <Text style={[styles.quickBindDesc, { color: colors.text.secondary }]}>
                  載具代碼：{quickBindCarrier.carrierNo}（共 {quickBindCarrier.invoiceCount} 筆，NT$ {quickBindCarrier.totalAmount.toLocaleString()}）
                </Text>

                {isMobileBarcodeCode(quickBindCarrier.carrierNo) ? (
                  <View style={{ marginVertical: 8 }}>
                    <Text style={styles.tabGuideHint}>
                      📌 選擇這支手機條碼屬於哪位家庭成員，往後匯入此條碼的發票將自動歸屬給他：
                    </Text>

                    {canManageAllBarcodes && (
                      <TouchableOpacity
                        style={[
                          styles.sharedCheckRow,
                          { marginBottom: 8 },
                          quickBindSetShared && {
                            borderColor: colors.brand.primary,
                            backgroundColor: colors.brand.primarySubtle,
                          },
                        ]}
                        onPress={() => setQuickBindSetShared(prev => !prev)}
                        activeOpacity={0.75}
                      >
                        <Text
                          style={[styles.sharedCheckText, { color: colors.text.primary }]}
                          maxFontSizeMultiplier={1.12}
                        >
                          {quickBindSetShared ? '☑️ ' : '⬜ '}
                          同時設為⭐全家共用條碼
                        </Text>
                      </TouchableOpacity>
                    )}

                    <ScrollView style={{ maxHeight: 220 }}>
                      {members
                        .filter(m => canManageAllBarcodes || m.id === currentUser?.id)
                        .map(member => {
                          const existingEntry = mobileBarcodeResolution.entries.find(
                            e => e.memberId === member.id
                          );
                          return (
                            <TouchableOpacity
                              key={member.id}
                              style={[
                                styles.quickBindMemberItem,
                                { borderColor: isDark ? colors.border.default : '#E2E8F0' },
                                isBindingCarrier && { opacity: 0.6 },
                              ]}
                              onPress={() => handleBindMobileBarcodeToMember(member.id)}
                              disabled={isBindingCarrier}
                              activeOpacity={0.7}
                            >
                              <Text style={{ fontSize: 20, marginRight: 10 }}>📱</Text>
                              <View style={{ flex: 1 }}>
                                <Text style={[styles.quickBindMemberName, { color: colors.text.primary }]}>
                                  {member.custom_name || member.display_name}
                                </Text>
                                <Text style={{ fontSize: 11, color: colors.text.secondary }}>
                                  {existingEntry
                                    ? `目前條碼：${existingEntry.barcode}（將替換）`
                                    : member.role === 'owner'
                                    ? '👑 帳本管理員'
                                    : '家庭成員'}
                                </Text>
                              </View>
                              <Text style={{ color: colors.brand.primaryText, fontWeight: '700', fontSize: 13 }}>
                                {isBindingCarrier ? '處理中...' : '綁定給此成員 ➔'}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                    </ScrollView>
                  </View>
                ) : (
                  <>
                    {/* 模式切換 Tabs */}
                <View style={styles.bindTabRow}>
                  <TouchableOpacity
                    style={[styles.bindTabBtn, quickBindTab === 'rule' && styles.bindTabBtnActive]}
                    onPress={() => setQuickBindTab('rule')}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.bindTabBtnText,
                        quickBindTab === 'rule' && styles.bindTabBtnTextActive,
                      ]}
                      maxFontSizeMultiplier={1.05}
                      numberOfLines={1}
                    >
                      🛍️ 網購分流規則
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.bindTabBtn, quickBindTab === 'bind_card' && styles.bindTabBtnActive]}
                    onPress={() => setQuickBindTab('bind_card')}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.bindTabBtnText,
                        quickBindTab === 'bind_card' && styles.bindTabBtnTextActive,
                      ]}
                      maxFontSizeMultiplier={1.05}
                      numberOfLines={1}
                    >
                      🔗 綁定現有卡片
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.bindTabBtn, quickBindTab === 'new_card' && styles.bindTabBtnActive]}
                    onPress={() => setQuickBindTab('new_card')}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.bindTabBtnText,
                        quickBindTab === 'new_card' && styles.bindTabBtnTextActive,
                      ]}
                      maxFontSizeMultiplier={1.05}
                      numberOfLines={1}
                    >
                      ➕ 建立新卡
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* 模式 1：網購與會員載具分流規則（隱喻的第三張卡） */}
                {quickBindTab === 'rule' && (
                  <View style={{ marginVertical: 8 }}>
                    <Text style={styles.tabGuideHint}>
                      📌 適合蝦皮、MOMO、Netflix 等非金融帳戶。純粹記錄一律算哪位成員的支出，不污染卡片資產：
                    </Text>
                    <ScrollView style={{ maxHeight: 200 }}>
                      {members.map(member => (
                        <TouchableOpacity
                          key={member.id}
                          style={[
                            styles.quickBindMemberItem,
                            { borderColor: isDark ? colors.border.default : '#E2E8F0' },
                            isBindingCarrier && { opacity: 0.6 },
                          ]}
                          onPress={() => handleCreateCarrierRule(member.id)}
                          disabled={isBindingCarrier}
                          activeOpacity={0.7}
                        >
                          <Text style={{ fontSize: 20, marginRight: 10 }}>👤</Text>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.quickBindMemberName, { color: colors.text.primary }]}>
                              {member.display_name}
                            </Text>
                            <Text style={{ fontSize: 11, color: colors.text.secondary }}>
                              {member.role === 'owner' ? '👑 帳本管理員' : '家庭成員'}
                            </Text>
                          </View>
                          <Text style={{ color: colors.brand.primaryText, fontWeight: '700', fontSize: 13 }}>
                            {isBindingCarrier ? '處理中...' : '指定給此成員 ➔'}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                )}

                {/* 模式 2：綁定至現有實體金融卡片（真卡絕不重複） */}
                {quickBindTab === 'bind_card' && (
                  <View style={{ marginVertical: 8 }}>
                    <Text style={styles.tabGuideHint}>
                      📌 適合台新街口卡 (356558...)、聯邦卡、悠遊卡等實體卡。直接綁入現有卡片，絕不重複建卡：
                    </Text>
                    <ScrollView style={{ maxHeight: 200 }}>
                      {paymentAccounts.filter(a => a.type !== 'carrier').length === 0 ? (
                        <Text style={{ color: colors.text.secondary, padding: 12, textAlign: 'center' }}>
                          目前帳本尚無建立卡片，請先建立或切換至其他選項。
                        </Text>
                      ) : (
                        paymentAccounts
                          .filter(a => a.type !== 'carrier')
                          .map(account => {
                          const owner = account.user_id ? getMemberById(account.user_id) : undefined;
                          return (
                            <TouchableOpacity
                              key={account.id}
                              style={[
                                styles.quickBindMemberItem,
                                { borderColor: isDark ? colors.border.default : '#E2E8F0' },
                                isBindingCarrier && { opacity: 0.6 },
                              ]}
                              onPress={() => handleBindToExistingCard(account.id)}
                              disabled={isBindingCarrier}
                              activeOpacity={0.7}
                            >
                              <Text style={{ fontSize: 20, marginRight: 10 }}>
                                {account.type === 'stored_value' ? '🚌' : '💳'}
                              </Text>
                              <View style={{ flex: 1 }}>
                                <Text style={[styles.quickBindMemberName, { color: colors.text.primary }]}>
                                  {account.name}
                                </Text>
                                <Text style={{ fontSize: 11, color: colors.text.secondary }}>
                                  持卡人：{owner?.display_name || '全家共用'} · {account.last_four_digits ? `末四碼 ${account.last_four_digits}` : '一般帳戶'}
                                </Text>
                              </View>
                              <Text style={{ color: '#10B981', fontWeight: '700', fontSize: 13 }}>
                                {isBindingCarrier ? '處理中...' : '綁定至此卡 ➔'}
                              </Text>
                            </TouchableOpacity>
                          );
                        })
                      )}
                    </ScrollView>
                  </View>
                )}

                {/* 模式 3：建立全新實體卡片 */}
                {quickBindTab === 'new_card' && (
                  <View style={{ marginVertical: 8 }}>
                    <Text style={styles.tabGuideHint}>
                      📌 只有在皮夾裡真的一張全新信用卡或悠遊卡時才建立：
                    </Text>
                    <ScrollView style={{ maxHeight: 200 }}>
                      {members.map(member => (
                        <TouchableOpacity
                          key={member.id}
                          style={[
                            styles.quickBindMemberItem,
                            { borderColor: isDark ? colors.border.default : '#E2E8F0' },
                            isBindingCarrier && { opacity: 0.6 },
                          ]}
                          onPress={() => handleCreateNewPhysicalCard(member.id)}
                          disabled={isBindingCarrier}
                          activeOpacity={0.7}
                        >
                          <Text style={{ fontSize: 20, marginRight: 10 }}>👤</Text>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.quickBindMemberName, { color: colors.text.primary }]}>
                              {member.display_name}
                            </Text>
                            <Text style={{ fontSize: 11, color: colors.text.secondary }}>
                              以 {member.display_name} 名義建立新卡片
                            </Text>
                          </View>
                          <Text style={{ color: '#F59E0B', fontWeight: '700', fontSize: 13 }}>
                            {isBindingCarrier ? '處理中...' : '建立全新卡 ➔'}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                )}
                  </>
                )}

                <TouchableOpacity
                  style={[styles.quickBindCancelBtn, isBindingCarrier && { opacity: 0.5 }]}
                  onPress={() => {
                    setQuickBindCarrier(null);
                    setQuickBindSetShared(false);
                  }}
                  disabled={isBindingCarrier}
                  activeOpacity={0.7}
                >
                  <Text style={{ color: colors.text.secondary, fontWeight: '600' }}>取消</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* 修改載具分流字典歸屬人彈窗 */}
          {changingRuleTarget && (
            <View style={styles.quickBindOverlay}>
              <View
                style={[
                  styles.quickBindCard,
                  { backgroundColor: isDark ? colors.background.card : '#FFFFFF' },
                ]}
              >
                <Text style={[styles.quickBindTitle, { color: colors.text.primary }]}>
                  ✏️ 修改分流歸屬人：{changingRuleTarget.carrier_name || changingRuleTarget.carrier_no}
                </Text>
                <Text style={[styles.quickBindDesc, { color: colors.text.secondary }]}>
                  載具代碼：{changingRuleTarget.carrier_no}{'\n'}
                  請選擇往後這張載具開立的發票要改算在誰的頭上：
                </Text>

                <ScrollView style={{ maxHeight: 220, marginVertical: 10 }}>
                  {members.map(member => (
                    <TouchableOpacity
                      key={member.id}
                      style={[
                        styles.quickBindMemberItem,
                        { borderColor: isDark ? colors.border.default : '#E2E8F0' },
                        member.id === changingRuleTarget.user_id && {
                          backgroundColor: colors.brand.primarySubtle,
                          borderColor: colors.brand.primary,
                        },
                      ]}
                      onPress={() => handleChangeRuleMemberConfirm(member.id)}
                      activeOpacity={0.7}
                    >
                      <Text style={{ fontSize: 20, marginRight: 10 }}>👤</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.quickBindMemberName, { color: colors.text.primary }]}>
                          {member.display_name} {member.id === changingRuleTarget.user_id && '（目前歸屬）'}
                        </Text>
                      </View>
                      <Text style={{ color: colors.brand.primaryText, fontWeight: '700', fontSize: 13 }}>
                        改歸此成員 ➔
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>

                <TouchableOpacity
                  style={styles.quickBindCancelBtn}
                  onPress={() => setChangingRuleTarget(null)}
                  activeOpacity={0.7}
                >
                  <Text style={{ color: colors.text.secondary, fontWeight: '600' }}>取消</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) => StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(0, 0, 0, 0.75)' : 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    maxHeight: '90%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 16,
    paddingBottom: Platform.OS === 'ios' ? 36 : 20,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingBottom: 12,
    borderBottomWidth: 0.5,
    borderBottomColor: isDark ? colors.border.default : '#E2E8F0',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  headerSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
  },
  bodyScroll: {
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  statusBannerBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  statusBannerText: {
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 18,
  },
  csvImportHeroCard: {
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  heroHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  heroTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    fontWeight: '800',
    color: colors.brand.primaryText,
  },
  heroBadge: {
    flexShrink: 0,
    backgroundColor: colors.brand.primary,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  heroBadgeText: {
    color: colors.brand.onPrimary,
    fontSize: 11,
    fontWeight: '700',
  },
  heroDesc: {
    fontSize: 12.5,
    color: colors.text.secondary,
    lineHeight: 18,
    marginBottom: 14,
  },
  actionBtnGroup: {
    gap: 8,
  },
  secondaryActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  primaryActionBtn: {
    width: '100%',
    backgroundColor: colors.brand.primary,
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryActionBtnText: {
    color: colors.brand.onPrimary,
    fontSize: 13.5,
    fontWeight: '700',
  },
  secondaryActionBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 9,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryActionBtnText: {
    color: colors.brand.primaryText,
    fontSize: 13,
    fontWeight: '700',
  },
  rawInputBox: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.brand.primaryBorder,
  },
  rawTextInput: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    fontSize: 12,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    textAlignVertical: 'top',
    height: 100,
  },
  parseRawBtn: {
    backgroundColor: colors.brand.primary,
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
    marginTop: 8,
  },
  parseRawBtnText: {
    color: colors.brand.onPrimary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  previewSectionBox: {
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
  },
  previewHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  previewTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: isDark ? '#6EE7B7' : '#065F46',
  },
  clearPreviewBtnText: {
    fontSize: 12,
    color: isDark ? '#F87171' : '#EF4444',
    fontWeight: '600',
  },
  statsSummaryGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.14)' : '#ECFDF5',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  statsSummaryCol: {
    alignItems: 'center',
    flex: 1,
  },
  statsSummaryLabel: {
    fontSize: 11,
    color: isDark ? '#6EE7B7' : '#047857',
    marginBottom: 2,
  },
  statsSummaryVal: {
    fontSize: 14,
    fontWeight: '800',
    color: isDark ? '#A7F3D0' : '#065F46',
  },
  alreadySyncedNote: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.12)' : '#F0FDF4',
    padding: 8,
    borderRadius: 8,
    marginBottom: 12,
    borderWidth: 0.5,
    borderColor: isDark ? 'rgba(52, 211, 153, 0.35)' : '#86EFAC',
  },
  alreadySyncedNoteText: {
    fontSize: 11.5,
    color: isDark ? '#6EE7B7' : '#15803D',
    lineHeight: 16,
  },
  unregWarningBox: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.14)' : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(251, 191, 36, 0.35)' : '#FDE68A',
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
  },
  unregWarningTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: isDark ? '#FCD34D' : '#B45309',
    marginBottom: 4,
  },
  unregWarningDesc: {
    fontSize: 11.5,
    color: isDark ? '#FDE68A' : '#92400E',
    lineHeight: 16,
    marginBottom: 8,
  },
  unregCarrierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    padding: 8,
    borderRadius: 8,
    borderWidth: 0.5,
    borderColor: isDark ? 'rgba(251, 191, 36, 0.4)' : '#FCD34D',
    marginBottom: 6,
  },
  unregCarrierName: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.primary,
  },
  unregCarrierNo: {
    fontSize: 11,
    color: isDark ? colors.text.muted : '#64748B',
    marginTop: 2,
  },
  quickAddCardBtn: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  quickAddCardBtnText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '700',
  },
  invoicePreviewListTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? colors.text.secondary : '#475569',
    marginBottom: 8,
  },
  previewInvoiceItem: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginBottom: 6,
  },
  previewInvoiceTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  previewInvoiceMerchant: {
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
    marginRight: 8,
  },
  previewInvoiceAmount: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.brand.primaryText,
  },
  previewInvoiceMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 4,
  },
  previewInvoiceDate: {
    fontSize: 11,
    color: colors.text.muted,
  },
  previewCarrierBadge: {
    backgroundColor: colors.brand.primarySubtle,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  previewCarrierBadgeText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: colors.brand.primaryText,
  },
  previewInvoiceItems: {
    fontSize: 11,
    marginTop: 2,
  },
  confirmImportBtn: {
    backgroundColor: '#10B981',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  confirmImportBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  barcodeCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  cardHeaderTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  editBarcodeBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.brand.primaryText,
  },
  barcodeDisplayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 4,
  },
  barcodeText: {
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: 1.5,
    color: colors.brand.primaryText,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  showBarcodeActionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    flexShrink: 0,
  },
  showBarcodeActionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  memberBarcodeList: {
    marginTop: 10,
    gap: 8,
  },
  memberBarcodeItem: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 6,
  },
  memberBarcodeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  memberBarcodeNameWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  memberBarcodeName: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  barcodeRoleBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  barcodeRoleBadgeShared: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.22)' : '#FEF3C7',
  },
  barcodeRoleBadgePersonal: {
    backgroundColor: colors.brand.primarySubtle,
  },
  barcodeRoleBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  barcodeRoleBadgeTextShared: {
    color: isDark ? '#FCD34D' : '#92400E',
  },
  barcodeRoleBadgeTextPersonal: {
    color: colors.brand.primaryText,
  },
  barcodeRoleBadgeInherit: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : '#ECFDF5',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  barcodeRoleBadgeInheritText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: isDark ? '#6EE7B7' : '#065F46',
  },
  memberBarcodeEditBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    flexShrink: 0,
  },
  memberBarcodeDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  memberBarcodeCodeTouch: {
    paddingVertical: 2,
  },
  memberBarcodeActionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  toggleSharedChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
  },
  toggleSharedChipActive: {
    borderColor: isDark ? 'rgba(245, 158, 11, 0.45)' : '#F59E0B',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FFFBEB',
  },
  toggleSharedChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  toggleSharedChipTextActive: {
    color: isDark ? '#FCD34D' : '#B45309',
  },
  memberBarcodeEmptyText: {
    fontSize: 12,
  },
  barcodeEditBox: {
    marginTop: 4,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    gap: 8,
  },
  barcodeValidationError: {
    fontSize: 11,
    fontWeight: '600',
    color: '#EF4444',
  },
  sharedCheckRow: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
  },
  sharedCheckText: {
    fontSize: 12,
    fontWeight: '600',
  },
  barcodeEditBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  barcodeEditCancelBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  barcodeEditCancelBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  barcodeEditSaveBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  barcodeEditSaveBtnText: {
    fontSize: 12.5,
    fontWeight: '800',
  },
  barcodeInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    fontSize: 16,
    fontWeight: '700',
    marginVertical: 4,
  },
  verifiedPill: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  verifiedPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: isDark ? '#6EE7B7' : '#15803D',
  },
  barcodeHintText: {
    fontSize: 11.5,
    color: isDark ? colors.text.muted : '#64748B',
    marginTop: 4,
    lineHeight: 16,
  },
  sectionBox: {
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    marginBottom: 3,
  },
  sectionDesc: {
    fontSize: 12,
    marginBottom: 10,
    lineHeight: 16,
  },
  cardItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 8,
  },
  cardItemIconBox: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: colors.brand.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  cardItemName: {
    fontSize: 13,
    fontWeight: '700',
  },
  cardItemDetail: {
    fontSize: 11.5,
    marginTop: 2,
  },
  cardOwnerPill: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 0.5,
    borderColor: colors.brand.primaryBorder,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  cardOwnerPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  emptyCardHint: {
    fontSize: 12,
    color: colors.text.muted,
    fontStyle: 'italic',
  },
  ruleCountBadge: {
    backgroundColor: colors.brand.primarySubtle,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  ruleCountBadgeText: {
    color: colors.brand.primaryText,
    fontSize: 11,
    fontWeight: '700',
  },
  emptyRuleBox: {
    padding: 12,
    borderRadius: 8,
    backgroundColor: 'rgba(148, 163, 184, 0.08)',
    alignItems: 'center',
  },
  emptyRuleHint: {
    fontSize: 12,
    color: isDark ? colors.text.muted : '#64748B',
    lineHeight: 18,
    textAlign: 'center',
  },
  ruleItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 8,
  },
  ruleItemIconBox: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  ruleItemName: {
    fontSize: 13,
    fontWeight: '700',
  },
  ruleItemDetail: {
    fontSize: 11.5,
    marginTop: 2,
  },
  ruleActionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ruleOwnerBadgeBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 0.5,
    borderColor: colors.brand.primaryBorder,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  ruleOwnerBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  deleteRuleBtn: {
    padding: 6,
  },
  deleteRuleBtnText: {
    fontSize: 14,
  },
  emailGuideBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  emailGuideTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: isDark ? '#FCD34D' : '#92400E',
    marginBottom: 6,
  },
  emailGuideText: {
    fontSize: 12,
    color: isDark ? '#FDE68A' : '#78350F',
    lineHeight: 18,
    marginBottom: 8,
  },
  actionCard: {
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    padding: 14,
    marginBottom: 20,
  },
  actionCardTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text.primary,
    marginBottom: 4,
  },
  actionCardDesc: {
    fontSize: 12,
    color: colors.text.secondary,
    lineHeight: 16,
    marginBottom: 12,
  },
  runSyncBtn: {
    backgroundColor: colors.brand.primary,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  runSyncBtnText: {
    color: colors.brand.onPrimary,
    fontSize: 13.5,
    fontWeight: '700',
  },
  openMofBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  openMofBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#B45309',
  },
  quickBindOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
    zIndex: 999,
  },
  quickBindCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 16,
    padding: 18,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 10,
  },
  quickBindTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    marginBottom: 4,
  },
  quickBindDesc: {
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 10,
  },
  bindTabRow: {
    flexDirection: 'row',
    backgroundColor: 'rgba(148, 163, 184, 0.12)',
    borderRadius: 8,
    padding: 3,
    marginBottom: 10,
  },
  bindTabBtn: {
    flex: 1,
    paddingVertical: 7,
    alignItems: 'center',
    borderRadius: 6,
  },
  bindTabBtnActive: {
    backgroundColor: colors.brand.primary,
  },
  bindTabBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  bindTabBtnTextActive: {
    color: colors.brand.onPrimary,
  },
  tabGuideHint: {
    fontSize: 11.5,
    color: colors.brand.primaryText,
    lineHeight: 16,
    marginBottom: 8,
  },
  quickBindMemberItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderWidth: 1,
    borderRadius: 10,
    marginBottom: 8,
  },
  quickBindMemberName: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  quickBindCancelBtn: {
    alignItems: 'center',
    paddingVertical: 10,
    marginTop: 6,
  },
  syncChangesCard: {
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
  },
  syncChangesHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  syncChangesTitle: {
    fontSize: 14.5,
    fontWeight: '800',
  },
  syncChangesSubtitle: {
    fontSize: 11.5,
    lineHeight: 16,
    marginTop: 3,
  },
  syncModeSwitchBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  syncModeSwitchText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  syncTabRow: {
    flexDirection: 'row',
    borderRadius: 10,
    padding: 3,
    gap: 4,
    marginBottom: 10,
  },
  syncTabBtn: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncTabBtnActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 2,
    elevation: 1,
  },
  syncTabBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  syncEmptyHint: {
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 14,
  },
  syncChangeItemCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 11,
    marginBottom: 8,
  },
  syncChangeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 5,
  },
  syncChangeTypeBadge: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  syncChangeTypeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  syncChangeMerchant: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '700',
  },
  syncChangeAmount: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  syncChangeMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  syncChangeMetaText: {
    flex: 1,
    fontSize: 11.5,
    lineHeight: 16,
  },
  syncChangeMetaSubText: {
    fontSize: 11.5,
    lineHeight: 16,
    marginTop: 2,
  },
  syncChangeActionHint: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  syncChangeDiffHint: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 4,
  },
  syncChangeItemSummary: {
    fontSize: 11,
    marginTop: 2,
    lineHeight: 16,
  },
  viewAllInLedgerBtn: {
    marginTop: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewAllInLedgerBtnText: {
    fontSize: 13,
    fontWeight: '800',
  },
  reviewClearedBanner: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  reviewClearedTitle: {
    fontSize: 13,
    fontWeight: '800',
  },
  reviewClearedSub: {
    fontSize: 11.5,
    marginTop: 2,
  },
  reviewActionToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  reviewScopeSwitch: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 9,
    padding: 2,
    gap: 2,
  },
  reviewScopeOption: {
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewScopeOptionText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  batchReviewBtn: {
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  batchReviewBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  duplicateWarnPill: {
    marginTop: 6,
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  duplicateWarnText: {
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 15,
  },
  duplicateActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 7,
  },
  duplicateActionBtn: {
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 9,
    paddingVertical: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  duplicateActionBtnText: {
    fontSize: 11,
    fontWeight: '800',
  },
  reviewCardFooterRow: {
    marginTop: 8,
    paddingTop: 7,
    borderTopWidth: 0.5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  singleReviewBtn: {
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  singleReviewBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  waitOtherReviewText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  reviewEditLinkBtn: {
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  expandReviewBtn: {
    marginTop: 4,
    marginBottom: 4,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 7,
    alignItems: 'center',
  },
  expandReviewBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
