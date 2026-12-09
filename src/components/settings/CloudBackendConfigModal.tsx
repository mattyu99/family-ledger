import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text, TextInput } from '../common/Text';
import { SettingsSheetModal } from './SettingsSheetModal';
import { useTheme } from '../../theme/ThemeContext';
import { useLedger } from '../../context/LedgerContext';
import {
  getSupabaseAnonKey,
  isForbiddenSecretKey,
  isOfficialSupabaseEndpoint,
  parseSupabaseProjectRef,
  SupabaseConnectionTestResult,
  testSupabaseConnection,
} from '../../lib/supabase';
import { showAlert, showConfirm } from '../../lib/alert';

export interface CloudBackendConfigModalProps {
  visible: boolean;
  onClose: () => void;
}

const maskEndpointUrl = (rawUrl: string): string => {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '未設定';
  const ref = parseSupabaseProjectRef(trimmed);
  if (ref && ref.length > 8) {
    return `https://${ref.slice(0, 4)}••••${ref.slice(-4)}.supabase.co`;
  }
  return trimmed.replace(/^https?:\/\//, '');
};

export const CloudBackendConfigModal: React.FC<CloudBackendConfigModalProps> = ({
  visible,
  onClose,
}) => {
  const { isDark, colors } = useTheme();
  const { activeEndpoint, isCustomBackend, switchCloudBackend } = useLedger();

  const [urlInput, setUrlInput] = useState('');
  const [anonKeyInput, setAnonKeyInput] = useState('');
  const [showAnonKey, setShowAnonKey] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
  const [testResult, setTestResult] = useState<SupabaseConnectionTestResult | null>(null);

  useEffect(() => {
    if (!visible) return;
    setTestResult(null);
    if (isCustomBackend && activeEndpoint.url) {
      setUrlInput(activeEndpoint.url);
      setAnonKeyInput(getSupabaseAnonKey());
    } else {
      setUrlInput('');
      setAnonKeyInput('');
    }
    setShowAnonKey(false);
  }, [visible, isCustomBackend, activeEndpoint.url]);

  const forbiddenSecretDetected = useMemo(
    () => isForbiddenSecretKey(anonKeyInput),
    [anonKeyInput],
  );

  const officialEndpointDetected = useMemo(
    () => isOfficialSupabaseEndpoint(urlInput, anonKeyInput),
    [urlInput, anonKeyInput],
  );

  const canRunCheck = Boolean(
    urlInput.trim() &&
      anonKeyInput.trim() &&
      !forbiddenSecretDetected &&
      !officialEndpointDetected &&
      !isTesting &&
      !isSwitching,
  );

  const handleTestConnection = async (): Promise<SupabaseConnectionTestResult | null> => {
    const cleanUrl = urlInput.trim();
    const cleanKey = anonKeyInput.trim();
    if (!cleanUrl || !cleanKey) {
      showAlert('欄位不完整', '請輸入 Supabase Project URL 與 Publishable / Anon Key。');
      return null;
    }
    if (isForbiddenSecretKey(cleanKey)) {
      showAlert(
        '基於安全考量禁止使用',
        '偵測到您輸入了私密金鑰（Secret / Service Role Key），請改填公開金鑰（Publishable / Anon Key）。',
      );
      return null;
    }
    if (isOfficialSupabaseEndpoint(cleanUrl, cleanKey)) {
      showAlert(
        '不需設定官方預設雲端',
        '偵測到這是官方預設雲端連線資訊，無需設為自建雲端。若要使用官方雲端，維持預設或點選「切回官方預設雲端」即可。',
      );
      return null;
    }

    setIsTesting(true);
    try {
      const result = await testSupabaseConnection(cleanUrl, cleanKey);
      setTestResult(result);
      return result;
    } finally {
      setIsTesting(false);
    }
  };

  const executeSwitchToCustom = async (cleanUrl: string, cleanKey: string) => {
    setIsSwitching(true);
    try {
      const res = await switchCloudBackend('custom', cleanUrl, cleanKey);
      if (!res.success) {
        showAlert('切換雲端失敗', res.message || '無法連線至目標雲端資料庫，請確認設定後重試。');
        return;
      }
      onClose();
      showAlert(
        '已切換至自建私有雲端',
        '本機暫存已與原雲端隔離，提醒排程也將依新雲端帳本重新建立。您可建立新家庭帳本或輸入家庭邀請碼加入。',
      );
    } finally {
      setIsSwitching(false);
    }
  };

  const handleSaveAndSwitch = async () => {
    const cleanUrl = urlInput.trim();
    const cleanKey = anonKeyInput.trim();
    const checkRes = await handleTestConnection();
    if (!checkRes) return;

    if (!checkRes.ok) {
      showAlert('連線測試未通過', checkRes.message);
      return;
    }

    if (!checkRes.schemaReady) {
      showAlert(
        '資料表尚未準備就緒',
        `${checkRes.message}\n\n請先至您的 Supabase 專案 SQL Editor 執行專案根目錄的 supabase_schema.sql，再重新測試連線。`,
      );
      return;
    }

    showConfirm(
      '確認切換至自建私有雲端？',
      [
        `目標專案：${checkRes.projectRef || maskEndpointUrl(cleanUrl)}`,
        '• 切換後將清除前一個雲端的本機提醒排程，並依新雲端帳本自動重排。',
        '• 新舊雲端的帳本明細、登入身分與本機快取各自完全獨立。',
        '• AI 發票辨識功能將繼續自動沿用官方安全辨識服務。',
      ].join('\n'),
      () => {
        executeSwitchToCustom(cleanUrl, cleanKey);
      },
      undefined,
      { confirmText: '確認切換', cancelText: '取消' },
    );
  };

  const handleResetToOfficial = () => {
    showConfirm(
      '確認切回官方預設雲端？',
      [
        '• 將切換回官方預設雲端連線並還原您原先在官方雲端上的本機快取。',
        '• 先前為自建私有雲端排定的本機提醒將自動清除，並依官方雲端帳本重排。',
      ].join('\n'),
      async () => {
        setIsSwitching(true);
        try {
          const res = await switchCloudBackend('official');
          if (!res.success) {
            showAlert('切回失敗', res.message || '切回官方雲端時發生錯誤，請稍後再試。');
            return;
          }
          onClose();
          showAlert('已切回官方預設雲端', '已重新載入官方預設雲端環境與對應帳本提醒。');
        } finally {
          setIsSwitching(false);
        }
      },
      undefined,
      { confirmText: '切回官方雲端', cancelText: '取消' },
    );
  };

  return (
    <SettingsSheetModal
      visible={visible}
      onClose={onClose}
      title="☁️ 雲端資料庫連線設定"
      subtitle="連接自建 Supabase 私有庫，或隨時切回官方雲端"
    >
      {/* 目前連線狀態卡片 */}
      <View
        style={[
          styles.statusCard,
          {
            backgroundColor: isCustomBackend ? colors.status.incomeBg : colors.status.infoBg,
            borderColor: isCustomBackend
              ? colors.status.incomeBorder
              : isDark
                ? 'rgba(59, 130, 246, 0.35)'
                : '#BFDBFE',
          },
        ]}
      >
        <View style={styles.statusHeaderRow}>
          <View style={styles.statusTitleWrap}>
            <Text style={[styles.statusTitle, { color: colors.text.primary }]}>
              {isCustomBackend ? '🏠 自建私有雲端' : '☁️ 官方預設雲端'}
            </Text>
          </View>
          <View
            style={[
              styles.statusBadge,
              {
                backgroundColor: isCustomBackend
                  ? isDark
                    ? 'rgba(16, 185, 129, 0.28)'
                    : '#D1FAE5'
                  : isDark
                    ? 'rgba(59, 130, 246, 0.28)'
                    : '#DBEAFE',
              },
            ]}
          >
            <Text
              style={[
                styles.statusBadgeText,
                { color: isCustomBackend ? colors.status.income : colors.status.info },
              ]}
            >
              {isCustomBackend ? '目前啟用中' : '預設連線'}
            </Text>
          </View>
        </View>
        <Text style={[styles.statusMetaText, { color: colors.text.secondary }]}>
          專案代碼：{isCustomBackend ? activeEndpoint.projectRef || '自訂專案' : '官方預設專案'}
        </Text>
        <Text style={[styles.statusMetaText, { color: colors.text.secondary }]}>
          公開金鑰：{activeEndpoint.anonKeyPreview}
        </Text>
        {isCustomBackend && (
          <Text style={[styles.statusMetaText, { color: colors.text.secondary }]}>
            端點網址：{maskEndpointUrl(activeEndpoint.url)}
          </Text>
        )}
      </View>

      {/* 輸入設定區 */}
      <View
        style={[
          styles.formCard,
          {
            backgroundColor: colors.background.card,
            borderColor: colors.border.default,
          },
        ]}
      >
        <Text style={[styles.fieldLabel, { color: colors.text.primary }]}>
          Supabase Project URL
        </Text>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: colors.background.input,
              borderColor: colors.border.default,
              color: colors.text.primary,
            },
          ]}
          placeholder="https://your-project-id.supabase.co"
          placeholderTextColor={colors.text.muted}
          value={urlInput}
          onChangeText={(text) => {
            setUrlInput(text);
            setTestResult(null);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />

        <View style={styles.keyLabelRow}>
          <Text style={[styles.fieldLabel, { color: colors.text.primary, flex: 1 }]}>
            Publishable / Anon Key
          </Text>
          <TouchableOpacity
            onPress={() => setShowAnonKey((prev) => !prev)}
            style={styles.toggleVisibilityBtn}
            activeOpacity={0.7}
          >
            <Text style={[styles.toggleVisibilityText, { color: colors.brand.primaryText }]}>
              {showAnonKey ? '🙈 隱藏' : '👁 顯示'}
            </Text>
          </TouchableOpacity>
        </View>

        <TextInput
          style={[
            styles.input,
            styles.keyInput,
            {
              backgroundColor: colors.background.input,
              borderColor: forbiddenSecretDetected ? colors.status.expense : colors.border.default,
              color: colors.text.primary,
            },
          ]}
          placeholder="貼上 sb_publishable_... 或 anon key"
          placeholderTextColor={colors.text.muted}
          value={anonKeyInput}
          onChangeText={(text) => {
            setAnonKeyInput(text);
            setTestResult(null);
          }}
          secureTextEntry={!showAnonKey}
          autoCapitalize="none"
          autoCorrect={false}
        />

        {forbiddenSecretDetected && (
          <View
            style={[
              styles.feedbackBox,
              {
                backgroundColor: colors.status.expenseBg,
                borderColor: colors.status.expenseBorder,
              },
            ]}
          >
            <Text style={[styles.feedbackText, { color: colors.status.expense }]}>
              ⛔ 偵測到私密金鑰（Secret / Service Role Key）！為保障資料庫安全，App 端嚴禁使用私密金鑰，請改填 Publishable / Anon Key。
            </Text>
          </View>
        )}

        {!forbiddenSecretDetected && officialEndpointDetected && (
          <View
            style={[
              styles.feedbackBox,
              {
                backgroundColor: colors.status.infoBg,
                borderColor: isDark ? 'rgba(59, 130, 246, 0.35)' : '#BFDBFE',
              },
            ]}
          >
            <Text style={[styles.feedbackText, { color: colors.status.info }]}>
              {isCustomBackend
                ? 'ℹ️ 偵測到這是官方預設雲端資訊。如需切換回官方雲端，請直接點選下方「↩️ 切回官方預設雲端」。'
                : 'ℹ️ 偵測到這是官方預設雲端資訊。目前已經是官方預設連線，無需重複設為自建雲端。'}
            </Text>
          </View>
        )}

        {testResult && !forbiddenSecretDetected && !officialEndpointDetected && (
          <View
            style={[
              styles.feedbackBox,
              {
                backgroundColor: !testResult.ok
                  ? colors.status.expenseBg
                  : testResult.schemaReady
                    ? colors.status.incomeBg
                    : colors.status.warningBg,
                borderColor: !testResult.ok
                  ? colors.status.expenseBorder
                  : testResult.schemaReady
                    ? colors.status.incomeBorder
                    : isDark
                      ? 'rgba(245, 158, 11, 0.4)'
                      : '#FCD34D',
              },
            ]}
          >
            <Text
              style={[
                styles.feedbackText,
                {
                  color: !testResult.ok
                    ? colors.status.expense
                    : testResult.schemaReady
                      ? colors.status.income
                      : colors.status.warning,
                },
              ]}
            >
              {!testResult.ok ? '❌ ' : testResult.schemaReady ? '✅ ' : '⚠️ '}
              {testResult.message}
            </Text>
          </View>
        )}

        <TouchableOpacity
          style={[
            styles.secondaryBtn,
            {
              backgroundColor: colors.background.cardSubtle,
              borderColor: colors.border.default,
              opacity: canRunCheck ? 1 : 0.55,
            },
          ]}
          onPress={handleTestConnection}
          disabled={!canRunCheck}
          activeOpacity={0.8}
        >
          {isTesting ? (
            <ActivityIndicator size="small" color={colors.text.primary} />
          ) : (
            <Text style={[styles.secondaryBtnText, { color: colors.text.primary }]}>
              🔍 測試連線與健檢
            </Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.primaryBtn,
            {
              backgroundColor: colors.brand.primary,
              opacity: canRunCheck ? 1 : 0.55,
            },
          ]}
          onPress={handleSaveAndSwitch}
          disabled={!canRunCheck}
          activeOpacity={0.85}
        >
          {isSwitching ? (
            <ActivityIndicator size="small" color={colors.brand.onPrimary} />
          ) : (
            <Text style={[styles.primaryBtnText, { color: colors.brand.onPrimary }]}>
              💾 儲存並切換至此雲端
            </Text>
          )}
        </TouchableOpacity>
      </View>

      {/* 若正在使用自建雲端，提供一鍵切回官方雲端按鈕 */}
      {isCustomBackend && (
        <TouchableOpacity
          style={[
            styles.resetBtn,
            {
              backgroundColor: colors.background.cardSubtle,
              borderColor: colors.border.default,
              opacity: isSwitching || isTesting ? 0.55 : 1,
            },
          ]}
          onPress={handleResetToOfficial}
          disabled={isSwitching || isTesting}
          activeOpacity={0.8}
        >
          <Text style={[styles.resetBtnText, { color: colors.text.primary }]}>
            ↩️ 切回官方預設雲端
          </Text>
        </TouchableOpacity>
      )}

      {/* 使用與隱私說明 */}
      <View
        style={[
          styles.noteCard,
          {
            backgroundColor: colors.background.cardSubtle,
            borderColor: colors.border.subtle,
          },
        ]}
      >
        <Text style={[styles.noteTitle, { color: colors.text.primary }]}>
          💡 使用提醒與隱私保護
        </Text>
        <Text style={[styles.noteLine, { color: colors.text.secondary }]}>
          • 自建雲端與官方雲端的帳本紀錄、成員登入與手機快取完全分開儲存，互不覆寫。
        </Text>
        <Text style={[styles.noteLine, { color: colors.text.secondary }]}>
          • 切換資料庫後將重整本機提醒排程，確保只提醒目前使用中帳本的待辦與帳單。
        </Text>
        <Text style={[styles.noteLine, { color: colors.text.secondary }]}>
          • AI 發票掃描辨識將自動沿用官方安全辨識服務，不需額外購買或填入 AI 金鑰。
        </Text>
      </View>
    </SettingsSheetModal>
  );
};

const styles = StyleSheet.create({
  statusCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 6,
    marginBottom: 14,
  },
  statusHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  statusTitleWrap: {
    flex: 1,
    minWidth: 0,
  },
  statusTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  statusBadge: {
    flexShrink: 0,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  statusMetaText: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  formCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  fieldLabel: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  keyLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 4,
  },
  toggleVisibilityBtn: {
    flexShrink: 0,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  toggleVisibilityText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    minHeight: 44,
  },
  keyInput: {
    marginBottom: 2,
  },
  feedbackBox: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
  },
  feedbackText: {
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
  },
  secondaryBtn: {
    minHeight: 46,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  primaryBtn: {
    minHeight: 46,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  resetBtn: {
    minHeight: 46,
    marginTop: 12,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  noteCard: {
    marginTop: 14,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  noteTitle: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  noteLine: {
    fontSize: 12,
    lineHeight: 18,
  },
});
