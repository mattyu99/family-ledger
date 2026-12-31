import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Modal,
  View,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Platform,
  Dimensions,
  StatusBar,
  BackHandler,
} from 'react-native';
import { Text } from './common/Text';

import {
  parseTaiwanInvoiceQRCode,
  mergeParsedInvoiceData,
  ParsedInvoiceData,
} from '../lib/invoice';
import { recognizeInvoiceWithGemini, isGeminiAIAvailable } from '../lib/geminiInvoice';
import { useLedger } from '../context/LedgerContext';
import { useTheme } from '../theme/ThemeContext';

// 安全動態載入原生相機與影像模組，避免舊版 APK 缺少二進位驅動時啟動黑屏
let CameraViewComponent: any = null;
let useCameraPermissionsHook: any = null;
let scanFromURLAsyncFn: any = null;
let isNativeCameraAvailable = false;

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const cameraPkg = require('expo-camera');
  if (cameraPkg?.CameraView && cameraPkg?.useCameraPermissions) {
    CameraViewComponent = cameraPkg.CameraView;
    useCameraPermissionsHook = cameraPkg.useCameraPermissions;
    scanFromURLAsyncFn = cameraPkg.scanFromURLAsync;
    isNativeCameraAvailable = true;
  }
} catch {
  isNativeCameraAvailable = false;
}

let ImagePickerModule: any = null;
let isImagePickerAvailable = false;

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pickerPkg = require('expo-image-picker');
  if (pickerPkg?.launchImageLibraryAsync) {
    ImagePickerModule = pickerPkg;
    isImagePickerAvailable = true;
  }
} catch {
  isImagePickerAvailable = false;
}

const useCameraPermissionsSafe: () => [any, () => Promise<any>] =
  useCameraPermissionsHook ||
  (() => [null, async () => ({ granted: false })]);

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const DUAL_FRAME_TOTAL_WIDTH = Math.min(SCREEN_WIDTH * 0.88, 330);
const DUAL_FRAME_GAP = 12;
const SINGLE_BOX_SIZE = Math.floor((DUAL_FRAME_TOTAL_WIDTH - DUAL_FRAME_GAP) / 2);
const DUAL_FRAME_HEIGHT = SINGLE_BOX_SIZE;

interface InvoiceScannerModalProps {
  visible: boolean;
  onClose: () => void;
  onHardwareBackClose?: () => void;
  onScanSuccess: (data: ParsedInvoiceData) => void;
}

// 降級說明彈窗：當原生相機模組尚未存在於當前 APK 時展示，引導更新 APK 並提供替代操作
const FallbackScannerModal: React.FC<{
  visible: boolean;
  onClose: () => void;
  onHardwareBackClose?: () => void;
}> = ({
  visible,
  onClose,
  onHardwareBackClose,
}) => {
  const { isDark, colors } = useTheme();
  const closingByBackRef = useRef<boolean>(false);

  useEffect(() => {
    if (visible) {
      closingByBackRef.current = false;
    }
  }, [visible]);

  const handleHardwareBackClose = useCallback(() => {
    if (closingByBackRef.current) return;
    closingByBackRef.current = true;
    (onHardwareBackClose ?? onClose)();
  }, [onHardwareBackClose, onClose]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleHardwareBackClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, handleHardwareBackClose]);

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      onRequestClose={handleHardwareBackClose}
      statusBarTranslucent={true}
    >
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} translucent backgroundColor="transparent" />
      <View style={[styles.container, { backgroundColor: colors.background.canvas }]}>
        {/* 頂部操作列 */}
        <View
          style={[
            styles.topBar,
            {
              backgroundColor: colors.background.modal,
              borderBottomWidth: 1,
              borderBottomColor: colors.border.default,
            },
          ]}
        >
          <TouchableOpacity
            style={[
              styles.closeBtn,
              {
                backgroundColor: colors.background.cardSubtle,
                borderColor: colors.border.default,
              },
            ]}
            onPress={onClose}
            hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
            activeOpacity={0.7}
          >
            <Text style={[styles.closeBtnText, { color: colors.text.primary }]}>✕ 關閉</Text>
          </TouchableOpacity>
          <Text style={[styles.topTitle, { color: colors.text.primary }]}>📷 掃描發票</Text>
          <View style={{ width: 60 }} />
        </View>

        <View style={[styles.fallbackContainer, { backgroundColor: colors.background.canvas }]}>
          <View
            style={[
              styles.fallbackCard,
              {
                backgroundColor: colors.background.modal,
                borderColor: colors.border.default,
              },
            ]}
          >
            <Text style={styles.fallbackIcon}>📦</Text>
            <Text style={[styles.fallbackTitle, { color: colors.text.primary }]}>需要安裝最新 App (APK)</Text>
            <Text style={[styles.fallbackSubtitle, { color: colors.brand.primaryText }]}>相機硬體驅動需透過安裝檔更新</Text>

            <View style={[styles.fallbackDivider, { backgroundColor: colors.border.default }]} />

            <Text style={[styles.fallbackDesc, { color: colors.text.secondary }]}>
              「發票雙 QR Code 智慧掃描」包含最新的相機硬體原生驅動。
              {'\n\n'}
              您目前手機安裝的 App 為較早版本，已透過雲端為您排程編譯最新版安裝檔 (APK)，安裝後即可啟用完整相機掃描！
            </Text>

            <View
              style={[
                styles.fallbackTipBox,
                {
                  backgroundColor: colors.background.cardSubtle,
                  borderLeftColor: colors.brand.primary,
                },
              ]}
            >
              <Text style={[styles.fallbackTipTitle, { color: colors.brand.primaryText }]}>💡 免等安裝，現在即可使用：</Text>
              <Text style={[styles.fallbackTipText, { color: colors.text.muted }]}>
                在記帳頁面點擊「📋 貼上」按鈕，直接貼上電子發票或載具之 77 碼條碼文字，系統將自動解析號碼、金額與明細！
              </Text>
            </View>

            <TouchableOpacity
              style={[styles.fallbackCloseActionBtn, { backgroundColor: colors.brand.primary }]}
              onPress={onClose}
              activeOpacity={0.8}
            >
              <Text style={[styles.fallbackCloseActionBtnText, { color: colors.brand.onPrimary }]}>我知道了，回記帳頁</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

// 原生相機功能主體：僅在原生模組確定可用時掛載
const NativeCameraModalContent: React.FC<InvoiceScannerModalProps> = ({
  visible,
  onClose,
  onHardwareBackClose,
  onScanSuccess,
}) => {
  const { colors } = useTheme();
  const { taxIdMerchantMap } = useLedger();
  const [permission, requestPermission] = useCameraPermissionsSafe();
  const [enableTorch, setEnableTorch] = useState<boolean>(false);
  const [scanned, setScanned] = useState<boolean>(false);
  const [processingImage, setProcessingImage] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const cameraRef = useRef<any>(null);

  // 雙碼連續辨識與合併狀態
  const pendingLeftRef = useRef<ParsedInvoiceData | null>(null);
  const pendingRightRef = useRef<ParsedInvoiceData | null>(null);
  const autoFinishTimerRef = useRef<any>(null);
  const countdownIntervalRef = useRef<any>(null);
  const closingByBackRef = useRef<boolean>(false);
  const [waitingForRightCode, setWaitingForRightCode] = useState<boolean>(false);
  const [countdown, setCountdown] = useState<number>(5);
  const [capturedStatus, setCapturedStatus] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const [statusMessage, setStatusMessage] = useState<string>('請將鏡頭對準電子發票 QR Code 或長條發票條碼');

  const clearTimers = useCallback(() => {
    if (autoFinishTimerRef.current) {
      clearTimeout(autoFinishTimerRef.current);
      autoFinishTimerRef.current = null;
    }
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
  }, []);

  const handleHardwareBackClose = useCallback(() => {
    if (closingByBackRef.current) return;
    closingByBackRef.current = true;
    clearTimers();
    (onHardwareBackClose ?? onClose)();
  }, [clearTimers, onHardwareBackClose, onClose]);

  const finishWithResult = (finalData: ParsedInvoiceData) => {
    clearTimers();
    setScanned(true);
    onScanSuccess(finalData);
    onClose();
  };

  // 當彈窗開啟時重設掃描狀態；卸載或關閉時清除等待右碼計時器
  useEffect(() => {
    if (visible) {
      closingByBackRef.current = false;
      setScanned(false);
      setErrorMessage(null);
      setProcessingImage(false);
      setEnableTorch(false);
      pendingLeftRef.current = null;
      pendingRightRef.current = null;
      setWaitingForRightCode(false);
      setCountdown(5);
      setCapturedStatus({ left: false, right: false });
      setStatusMessage('對準電子發票 QR Code 或長條發票一維條碼');
      clearTimers();
    } else {
      clearTimers();
    }
    return () => {
      clearTimers();
    };
  }, [visible, clearTimers]);

  // Android 返回鍵雙重保險：確保全螢幕相機彈窗能正確派發硬體返回關閉回呼
  useEffect(() => {
    if (!visible || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleHardwareBackClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, handleHardwareBackClose]);

  // 即時掃描處理 (支援單畫面雙碼無縫融合與傳統長條發票一維條碼)
  const handleBarcodeScanned = ({ data }: { data: string }) => {
    if (scanned || processingImage || !data) return;
    const parsed = parseTaiwanInvoiceQRCode(data, taxIdMerchantMap);
    if (!parsed) return;

    // 情況 A：讀取到發票核心資料 (電子發票左碼或傳統長條發票一維條碼)
    if (parsed.invoiceNumber) {
      // 若為傳統長條發票一維條碼 (無右碼)，直接秒速完成帶入！
      if (parsed.is1DBarcode) {
        setCapturedStatus({ left: true, right: false });
        finishWithResult(parsed);
        return;
      }

      setCapturedStatus(prev => ({ ...prev, left: true }));

      if (pendingRightRef.current) {
        // 先前同一畫面中已捕捉到右側溢位明細，雙碼瞬間合體！
        const merged = mergeParsedInvoiceData(parsed, pendingRightRef.current);
        finishWithResult(merged);
        return;
      }

      // 檢查發票是否有右側溢位品項 (總筆數 > 條碼所載筆數)
      const hasOverflow = Boolean(
        parsed.totalItemsCount !== undefined &&
        parsed.recordedItemsCount !== undefined &&
        parsed.totalItemsCount > parsed.recordedItemsCount
      );

      if (hasOverflow) {
        pendingLeftRef.current = parsed;
        setWaitingForRightCode(true);

        // 啟動 5 秒容錯倒數：顯示即時剩餘秒數，讓使用者有充裕時間微調鏡頭對準右碼收齊品項
        if (!autoFinishTimerRef.current) {
          let seconds = 5;
          setCountdown(seconds);
          setStatusMessage(`✅ 已鎖定左碼 (${parsed.invoiceNumber}) · 請微調鏡頭對準右碼 (${seconds}s)...`);

          countdownIntervalRef.current = setInterval(() => {
            seconds -= 1;
            if (seconds > 0) {
              setCountdown(seconds);
              setStatusMessage(`✅ 已鎖定左碼 (${parsed.invoiceNumber}) · 請微調鏡頭對準右碼 (${seconds}s)...`);
            } else {
              if (countdownIntervalRef.current) {
                clearInterval(countdownIntervalRef.current);
                countdownIntervalRef.current = null;
              }
            }
          }, 1000);

          autoFinishTimerRef.current = setTimeout(() => {
            if (pendingLeftRef.current && !scanned) {
              finishWithResult(pendingLeftRef.current);
            }
          }, 5000);
        }
      } else {
        // 品項已全數包含於左碼 (超商/一般消費 1~5 樣)，直接完成秒進！
        finishWithResult(parsed);
      }
      return;
    }

    // 情況 B：讀取到右側 QR Code (純溢位品項清單，無發票號碼)
    if (parsed.isRightQRCode || (parsed.items && parsed.items.length > 0)) {
      setCapturedStatus(prev => ({ ...prev, right: true }));

      if (pendingLeftRef.current) {
        // 左碼已在等待，右碼一出現立刻完成融合！
        const merged = mergeParsedInvoiceData(pendingLeftRef.current, parsed);
        finishWithResult(merged);
        return;
      }

      // 先抓到右碼，暫存品項並提示鏡頭移向左側
      pendingRightRef.current = parsed;
      setStatusMessage(`✅ 已捕捉右側明細 (${parsed.items?.length || 0}項) · 請對準左側條碼取得號碼與金額`);
    }
  };

  // 透過 Google Gemini 視覺 AI 辨識紙本/傳統無條碼發票
  const handleCaptureAIPhoto = async () => {
    if (processingImage) return;
    setProcessingImage(true);
    setErrorMessage(null);
    setStatusMessage('🤖 正在擷取發票影像...');

    try {
      let base64Data: string | undefined = undefined;

      // 1. 優先使用原生 CameraView 快照 (品質 0.35 產出適中體積並保留 base64，包裝 4 秒超時)
      if (cameraRef.current && typeof cameraRef.current.takePictureAsync === 'function') {
        try {
          const capturePromise = cameraRef.current.takePictureAsync({
            quality: 0.35,
            base64: true,
            skipProcessing: false,
          });
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('原生相機快照逾時')), 4000)
          );
          const photo = await Promise.race([capturePromise, timeoutPromise]);
          base64Data = photo?.base64;
        } catch (camErr) {
          console.warn('[CameraView] 快照失敗或逾時，嘗試回退系統相機模組:', camErr);
        }
      }

      // 2. 若快照未能取得 base64，回退調用 ImagePicker 之原生相機拍攝
      if (!base64Data && ImagePickerModule && typeof ImagePickerModule.launchCameraAsync === 'function') {
        setStatusMessage('🤖 正在開啟相機進行拍照...');
        const result = await ImagePickerModule.launchCameraAsync({
          quality: 0.35,
          base64: true,
          allowsEditing: false,
        });
        if (!result.canceled && result.assets?.[0]?.base64) {
          base64Data = result.assets[0].base64;
        }
      }

      if (!base64Data) {
        setErrorMessage('未能成功取得照片影像，請重試或改由相簿選取');
        setStatusMessage('對準電子發票 QR Code 或長條發票一維條碼');
        return;
      }

      setStatusMessage('🤖 影像已就緒，Google AI 正在辨識發票...');
      const aiParsed = await recognizeInvoiceWithGemini(base64Data, 'image/jpeg');
      if (aiParsed) {
        finishWithResult(aiParsed);
        return;
      } else {
        setErrorMessage('AI 未能從照片中辨識出有效發票資訊，請對焦平整重新拍攝');
        setStatusMessage('對準電子發票 QR Code 或長條發票一維條碼');
      }
    } catch (err: any) {
      console.warn('AI 拍照辨識例外:', err);
      setErrorMessage('AI 辨識發生錯誤，請稍候重試');
      setStatusMessage('對準電子發票 QR Code 或長條發票一維條碼');
    } finally {
      setProcessingImage(false);
    }
  };

  // 從手機相簿選取截圖進行辨識 (完美支援雲端發票無紙本情境，支援單截圖雙碼同時辨識，無條碼自動切換 Google AI 辨識)
  const handlePickImage = async () => {
    if (!ImagePickerModule) {
      setErrorMessage('當前版本尚未啟用圖片辨識，請使用相機掃描或「📋 貼上」按鈕');
      return;
    }

    try {
      setProcessingImage(true);
      setErrorMessage(null);
      setStatusMessage('🖼️ 正在分析圖片發票內容...');

      const pickerResult = await ImagePickerModule.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.35,
        base64: true,
      });

      if (pickerResult.canceled || !pickerResult.assets || pickerResult.assets.length === 0) {
        setProcessingImage(false);
        setStatusMessage('對準電子發票 QR Code 或長條發票一維條碼');
        return;
      }

      const asset = pickerResult.assets[0];
      const imageUri = asset.uri;
      const base64Data = asset.base64;

      // 1. 優先嘗試條碼解碼 (電子發票 QR Code 或傳統長條發票條碼)
      if (scanFromURLAsyncFn) {
        try {
          const barcodeResults = await scanFromURLAsyncFn(imageUri, [
            'qr',
            'code39',
            'code128',
            'code93',
            'codabar',
          ]);

          if (barcodeResults && barcodeResults.length > 0) {
            let leftParsed: ParsedInvoiceData | null = null;
            let rightParsed: ParsedInvoiceData | null = null;

            for (const b of barcodeResults) {
              const p = parseTaiwanInvoiceQRCode(b.data, taxIdMerchantMap);
              if (p) {
                // 若為傳統長條發票一維條碼，秒速完成帶入！
                if (p.is1DBarcode) {
                  finishWithResult(p);
                  return;
                }
                if (p.invoiceNumber) {
                  leftParsed = p;
                } else if (p.isRightQRCode || (p.items && p.items.length > 0)) {
                  rightParsed = p;
                }
              }
            }

            // 若截圖中同時辨識出左碼與右碼，直接合體收齊！
            if (leftParsed && rightParsed) {
              const merged = mergeParsedInvoiceData(leftParsed, rightParsed);
              finishWithResult(merged);
              return;
            }
            if (leftParsed) {
              finishWithResult(leftParsed);
              return;
            }
            if (rightParsed) {
              finishWithResult(rightParsed);
              return;
            }
          }
        } catch (scanErr) {
          console.warn('[BarcodeScan] 條碼解析失敗，準備回退 AI 辨識:', scanErr);
        }
      }

      // 2. 若未能辨識出條碼且已啟用 Google AI 辨識，自動調用 Gemini 進行視覺光學辨識
      if (isGeminiAIAvailable() && base64Data) {
        setStatusMessage('🤖 未偵測到條碼，正在透過 Google AI 智慧辨識紙本發票...');
        const aiParsed = await recognizeInvoiceWithGemini(base64Data, 'image/jpeg');
        if (aiParsed) {
          finishWithResult(aiParsed);
          return;
        }
      }

      setErrorMessage('在選取的圖片中未辨識到發票條碼或文字，請確認發票清晰平整');
      setStatusMessage('對準電子發票 QR Code 或長條發票一維條碼');
    } catch (err: any) {
      console.warn('解析相簿圖片失敗:', err);
      setErrorMessage('解析圖片發生錯誤，請重試或直接使用鏡頭掃描');
      setStatusMessage('對準電子發票 QR Code 或長條發票一維條碼');
    } finally {
      setProcessingImage(false);
    }
  };

  const CameraView = CameraViewComponent;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      onRequestClose={handleHardwareBackClose}
      statusBarTranslucent={true}
    >
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <View style={styles.container}>
        {/* 頂部操作列 */}
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.closeBtn}
            onPress={onClose}
            hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
            activeOpacity={0.7}
          >
            <Text style={styles.closeBtnText}>✕ 關閉</Text>
          </TouchableOpacity>
          <Text style={styles.topTitle}>📷 掃描發票</Text>
          <TouchableOpacity
            style={[styles.torchBtn, enableTorch && styles.torchBtnActive]}
            onPress={() => setEnableTorch(prev => !prev)}
            hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
            activeOpacity={0.7}
          >
            <Text style={styles.torchBtnText}>{enableTorch ? '🔦 燈光開' : '💡 補光'}</Text>
          </TouchableOpacity>
        </View>

        {/* 相機預覽或權限請求畫面 */}
        {!permission?.granted ? (
          <View style={[styles.permissionBox, { backgroundColor: colors.background.canvas }]}>
            <Text style={styles.permissionIcon}>📷</Text>
            <Text style={[styles.permissionTitle, { color: colors.text.primary }]}>需要相機權限</Text>
            <Text style={[styles.permissionDesc, { color: colors.text.secondary }]}>
              請允許開啟相機鏡頭，以便為您自動掃描並帶入電子發票資訊
            </Text>
            <TouchableOpacity
              style={[styles.permissionBtn, { backgroundColor: colors.brand.primary }]}
              onPress={requestPermission}
            >
              <Text style={[styles.permissionBtnText, { color: colors.brand.onPrimary }]}>開啟相機授權</Text>
            </TouchableOpacity>
            {isImagePickerAvailable && (
              <TouchableOpacity
                style={[
                  styles.permissionPhotoBtn,
                  {
                    backgroundColor: colors.background.cardSubtle,
                    borderWidth: 1,
                    borderColor: colors.border.default,
                  },
                ]}
                onPress={handlePickImage}
              >
                <Text style={[styles.permissionPhotoBtnText, { color: colors.text.primary }]}>🖼️ 改從相簿選取截圖</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <View style={styles.cameraWrapper}>
            {CameraView && (
              <CameraView
                ref={cameraRef}
                style={StyleSheet.absoluteFill}
                facing="back"
                enableTorch={enableTorch}
                barcodeScannerSettings={{
                  barcodeTypes: ['qr', 'code39', 'code128', 'code93', 'codabar'],
                }}
                onBarcodeScanned={scanned || processingImage ? undefined : handleBarcodeScanned}
              />
            )}

            {/* 雙條碼與傳統發票對焦輔助框 */}
            <View style={styles.overlay}>
              <View style={styles.unfocusedContainer}>
                <View style={styles.frameHeaderHint}>
                  <Text style={styles.frameHeaderHintText}>
                    對準發票條碼 · 無條碼請點下方「📸 拍照 AI 辨識」
                  </Text>
                </View>
              </View>

              <View style={styles.middleRow}>
                <View style={styles.unfocusedSide} />

                <View style={styles.dualFrameContainer}>
                  {/* 左碼或長條條碼對焦框 */}
                  <View style={[styles.singleTargetBox, capturedStatus.left && styles.singleTargetBoxSuccess]}>
                    <View style={[styles.corner, styles.cornerTL, capturedStatus.left && styles.cornerSuccess]} />
                    <View style={[styles.corner, styles.cornerTR, capturedStatus.left && styles.cornerSuccess]} />
                    <View style={[styles.corner, styles.cornerBL, capturedStatus.left && styles.cornerSuccess]} />
                    <View style={[styles.corner, styles.cornerBR, capturedStatus.left && styles.cornerSuccess]} />
                    <View style={styles.targetBoxLabelContainer}>
                      <Text style={[styles.targetBoxLabel, capturedStatus.left && styles.targetBoxLabelSuccess]}>
                        {capturedStatus.left ? '✅ 條碼已就緒' : '左碼 / 長條發票條碼'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.dualFrameDivider} />

                  {/* 右碼對焦框 (溢位明細) */}
                  <View style={[styles.singleTargetBox, capturedStatus.right && styles.singleTargetBoxSuccess]}>
                    <View style={[styles.corner, styles.cornerTL, capturedStatus.right && styles.cornerSuccess]} />
                    <View style={[styles.corner, styles.cornerTR, capturedStatus.right && styles.cornerSuccess]} />
                    <View style={[styles.corner, styles.cornerBL, capturedStatus.right && styles.cornerSuccess]} />
                    <View style={[styles.corner, styles.cornerBR, capturedStatus.right && styles.cornerSuccess]} />
                    <View style={styles.targetBoxLabelContainer}>
                      <Text style={[styles.targetBoxLabel, capturedStatus.right && styles.targetBoxLabelSuccess]}>
                        {capturedStatus.right ? '✅ 右碼已就緒' : '右碼 (商品明細)'}
                      </Text>
                    </View>
                  </View>
                </View>

                <View style={styles.unfocusedSide} />
              </View>

              <View style={styles.unfocusedContainer} />
            </View>
          </View>
        )}

        {/* 底部功能與操作指引 */}
        <View style={styles.bottomBar}>
          <Text style={[styles.guideHint, waitingForRightCode && styles.guideHintSuccess]}>
            {statusMessage}
          </Text>
          <Text style={styles.guideSub}>
            {waitingForRightCode
              ? '偵測到右側還有品項明細：鏡頭稍移至右碼即可一網打盡，亦可點擊下方立即帶入'
              : '自動帶入號碼、金額與店家 · 支援電子發票與長條收銀機發票'}
          </Text>

          {waitingForRightCode && pendingLeftRef.current && (
            <TouchableOpacity
              style={styles.skipRightBtn}
              onPress={() => finishWithResult(pendingLeftRef.current!)}
              activeOpacity={0.8}
            >
              <Text style={styles.skipRightBtnText}>⚡ 立即完成帶入 ({countdown}s 後自動帶入)</Text>
            </TouchableOpacity>
          )}

          {errorMessage && (
            <View style={styles.errorBanner}>
              <Text style={styles.errorBannerText}>{errorMessage}</Text>
            </View>
          )}

          <View style={styles.bottomActions}>
            {isGeminiAIAvailable() && (
              <TouchableOpacity
                style={styles.aiSnapBtn}
                onPress={handleCaptureAIPhoto}
                disabled={processingImage}
                activeOpacity={0.8}
              >
                {processingImage ? (
                  <View style={styles.aiSnapLoadingRow}>
                    <ActivityIndicator color="#FFFFFF" size="small" />
                    <Text style={styles.aiSnapBtnText}>AI 智慧辨識中...</Text>
                  </View>
                ) : (
                  <View style={styles.aiSnapInnerRow}>
                    <Text style={styles.aiSnapBtnIcon}>📸</Text>
                    <Text style={styles.aiSnapBtnText}>拍照 AI 辨識</Text>
                    <View style={styles.aiBadge}>
                      <Text style={styles.aiBadgeText}>無條碼/紙本發票</Text>
                    </View>
                  </View>
                )}
              </TouchableOpacity>
            )}

            <View style={styles.bottomBtnRow}>
              <TouchableOpacity
                style={styles.bottomCloseBtn}
                onPress={onClose}
                activeOpacity={0.8}
              >
                <Text style={styles.bottomCloseBtnText}>✕ 結束掃描</Text>
              </TouchableOpacity>

              {isImagePickerAvailable && (
                <TouchableOpacity
                  style={[styles.photoPickerBtn, { backgroundColor: colors.brand.primary }]}
                  onPress={handlePickImage}
                  disabled={processingImage}
                  activeOpacity={0.7}
                >
                  {processingImage ? (
                    <ActivityIndicator color={colors.brand.onPrimary} size="small" />
                  ) : (
                    <>
                      <Text style={styles.photoPickerBtnIcon}>🖼️</Text>
                      <Text style={[styles.photoPickerBtnText, { color: colors.brand.onPrimary }]}>從相簿選取截圖</Text>
                    </>
                  )}
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
};

// 安全防禦 ErrorBoundary：若原生相機在執行階段拋出例外，自動降級顯示說明頁面，絕不黑屏
interface SafeCameraBoundaryProps {
  fallback: React.ReactNode;
  children: React.ReactNode;
}

interface SafeCameraBoundaryState {
  hasError: boolean;
}

class SafeCameraBoundary extends React.Component<SafeCameraBoundaryProps, SafeCameraBoundaryState> {
  override state: SafeCameraBoundaryState = { hasError: false };

  static getDerivedStateFromError(): SafeCameraBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: unknown) {
    console.warn('[InvoiceScanner] 原生相機初始化失敗，切換至降級保護頁面:', error);
  }

  override render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

// 對外導出的發票掃描彈窗組件
export const InvoiceScannerModal: React.FC<InvoiceScannerModalProps> = ({
  visible,
  onClose,
  onHardwareBackClose,
  onScanSuccess,
}) => {
  if (!visible) return null;

  // 若原生相機模組不可用（舊版 APK 未編譯相機驅動），直接顯示降級說明彈窗
  if (!isNativeCameraAvailable || !CameraViewComponent) {
    return (
      <FallbackScannerModal
        visible={visible}
        onClose={onClose}
        onHardwareBackClose={onHardwareBackClose}
      />
    );
  }

  return (
    <SafeCameraBoundary
      fallback={
        <FallbackScannerModal
          visible={visible}
          onClose={onClose}
          onHardwareBackClose={onHardwareBackClose}
        />
      }
    >
      <NativeCameraModalContent
        visible={visible}
        onClose={onClose}
        onHardwareBackClose={onHardwareBackClose}
        onScanSuccess={onScanSuccess}
      />
    </SafeCameraBoundary>
  );
};

const ANDROID_STATUS_BAR = StatusBar.currentHeight ?? 38;
const TOP_BAR_PADDING_TOP = Platform.OS === 'ios' ? 52 : ANDROID_STATUS_BAR + 12;
const TOP_BAR_HEIGHT = Platform.OS === 'ios' ? 104 : ANDROID_STATUS_BAR + 58;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  topBar: {
    height: TOP_BAR_HEIGHT,
    paddingTop: TOP_BAR_PADDING_TOP,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(0, 0, 0, 0.88)',
    zIndex: 10,
  },
  topTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  closeBtn: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    minHeight: 38,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  closeBtnText: {
    fontSize: 14,
    color: '#FFFFFF',
    fontWeight: '700',
  },
  torchBtn: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    minHeight: 38,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  torchBtnActive: {
    backgroundColor: '#F59E0B',
    borderColor: '#F59E0B',
  },
  torchBtnText: {
    fontSize: 14,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  cameraWrapper: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'column',
  },
  unfocusedContainer: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  middleRow: {
    flexDirection: 'row',
    height: DUAL_FRAME_HEIGHT,
  },
  unfocusedSide: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  dualFrameContainer: {
    width: DUAL_FRAME_TOTAL_WIDTH,
    height: DUAL_FRAME_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'transparent',
  },
  singleTargetBox: {
    width: SINGLE_BOX_SIZE,
    height: DUAL_FRAME_HEIGHT,
    position: 'relative',
    backgroundColor: 'transparent',
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingBottom: 6,
  },
  singleTargetBoxSuccess: {
    borderColor: '#10B981',
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
  },
  dualFrameDivider: {
    width: DUAL_FRAME_GAP,
    height: DUAL_FRAME_HEIGHT,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  targetBoxLabelContainer: {
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  targetBoxLabel: {
    fontSize: 10.5,
    color: '#E2E8F0',
    fontWeight: '600',
  },
  targetBoxLabelSuccess: {
    color: '#34D399',
    fontWeight: '800',
  },
  frameHeaderHint: {
    position: 'absolute',
    bottom: 12,
    alignSelf: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  frameHeaderHintText: {
    fontSize: 12,
    color: '#F8FAFC',
    fontWeight: '700',
  },
  corner: {
    position: 'absolute',
    width: 20,
    height: 20,
    borderColor: '#10B981',
  },
  cornerSuccess: {
    borderColor: '#34D399',
  },
  cornerTL: {
    top: 0,
    left: 0,
    borderTopWidth: 4,
    borderLeftWidth: 4,
  },
  cornerTR: {
    top: 0,
    right: 0,
    borderTopWidth: 4,
    borderRightWidth: 4,
  },
  cornerBL: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
  },
  cornerBR: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 4,
    borderRightWidth: 4,
  },
  bottomBar: {
    paddingVertical: 18,
    paddingHorizontal: 16,
    backgroundColor: 'rgba(0, 0, 0, 0.92)',
    alignItems: 'center',
    paddingBottom: Platform.OS === 'ios' ? 38 : 28,
  },
  guideHint: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 4,
  },
  guideHintSuccess: {
    color: '#34D399',
    fontWeight: '800',
  },
  skipRightBtn: {
    backgroundColor: '#059669',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignSelf: 'center',
    marginTop: 4,
    marginBottom: 12,
  },
  skipRightBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  guideSub: {
    fontSize: 12,
    color: '#94A3B8',
    textAlign: 'center',
    marginBottom: 16,
  },
  errorBanner: {
    backgroundColor: 'rgba(239, 68, 68, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.45)',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginBottom: 12,
    width: '100%',
  },
  errorBannerText: {
    color: '#FCA5A5',
    fontSize: 12.5,
    textAlign: 'center',
    fontWeight: '600',
  },
  bottomActions: {
    width: '100%',
  },
  aiSnapBtn: {
    backgroundColor: '#059669',
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 16,
    marginBottom: 10,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 4,
    borderWidth: 1,
    borderColor: '#34D399',
  },
  aiSnapInnerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  aiSnapLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  aiSnapBtnIcon: {
    fontSize: 18,
  },
  aiSnapBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  aiBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    marginLeft: 4,
  },
  aiBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  bottomBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    width: '100%',
  },
  bottomCloseBtn: {
    flex: 1,
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomCloseBtnText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
  },
  photoPickerBtn: {
    flex: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 12,
    gap: 8,
  },
  photoPickerBtnIcon: {
    fontSize: 18,
  },
  photoPickerBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  permissionBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    backgroundColor: '#0F172A',
  },
  permissionIcon: {
    fontSize: 48,
    marginBottom: 16,
  },
  permissionTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  permissionDesc: {
    fontSize: 14,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  permissionBtn: {
    backgroundColor: '#10B981',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 10,
    width: '100%',
    alignItems: 'center',
    marginBottom: 12,
  },
  permissionBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  permissionPhotoBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 10,
    width: '100%',
    alignItems: 'center',
  },
  permissionPhotoBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  fallbackContainer: {
    flex: 1,
    backgroundColor: '#0F172A',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  fallbackCard: {
    backgroundColor: '#1E293B',
    borderRadius: 20,
    padding: 24,
    width: '100%',
    maxWidth: 400,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#334155',
  },
  fallbackIcon: {
    fontSize: 44,
    marginBottom: 12,
  },
  fallbackTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: '#F8FAFC',
    marginBottom: 6,
    textAlign: 'center',
  },
  fallbackSubtitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#38BDF8',
    marginBottom: 16,
    textAlign: 'center',
  },
  fallbackDivider: {
    height: 1,
    backgroundColor: '#334155',
    width: '100%',
    marginBottom: 16,
  },
  fallbackDesc: {
    fontSize: 13.5,
    color: '#CBD5E1',
    lineHeight: 21,
    textAlign: 'center',
    marginBottom: 16,
  },
  fallbackTipBox: {
    backgroundColor: '#0F172A',
    borderRadius: 12,
    padding: 12,
    width: '100%',
    borderLeftWidth: 3,
    borderLeftColor: '#10B981',
    marginBottom: 20,
  },
  fallbackTipTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#34D399',
    marginBottom: 4,
  },
  fallbackTipText: {
    fontSize: 12,
    color: '#94A3B8',
    lineHeight: 18,
  },
  fallbackCloseActionBtn: {
    backgroundColor: '#3B82F6',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 24,
    width: '100%',
    alignItems: 'center',
  },
  fallbackCloseActionBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
