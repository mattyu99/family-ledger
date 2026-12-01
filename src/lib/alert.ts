import { Platform, Alert, Clipboard } from 'react-native';

export type AlertButtonStyle = 'default' | 'cancel' | 'destructive';

export interface AlertButton {
  text: string;
  style?: AlertButtonStyle;
  onPress?: () => void;
}

export interface AlertOptions {
  cancelable?: boolean;
  onDismiss?: () => void;
}

export interface ThemedAlertRequest {
  id: number;
  title: string;
  message?: string;
  buttons: AlertButton[];
  cancelable: boolean;
  onDismiss?: () => void;
}

type AlertHandler = (req: ThemedAlertRequest) => void;

let alertHandler: AlertHandler | null = null;
let nextAlertId = 1;

/** 註冊全域主題對話框宿主元件的接收器 */
export const registerAlertHandler = (handler: AlertHandler): (() => void) => {
  alertHandler = handler;
  return () => {
    if (alertHandler === handler) {
      alertHandler = null;
    }
  };
};

const normalizeButtons = (buttons?: AlertButton[]): AlertButton[] => {
  if (!buttons || buttons.length === 0) {
    return [{ text: '確定', style: 'default' }];
  }
  return buttons;
};

const dispatchNativeFallback = (
  title: string,
  message?: string,
  buttons?: AlertButton[],
  options?: AlertOptions
) => {
  const normalized = normalizeButtons(buttons);
  if (Platform.OS === 'web') {
    const fullText = message ? `${title}\n\n${message}` : title;
    if (typeof window === 'undefined') return;
    if (normalized.length === 1) {
      window.alert(fullText);
      normalized[0]?.onPress?.();
      return;
    }
    const cancelBtn = normalized.find((b) => b.style === 'cancel') || normalized[0];
    const confirmBtn = normalized.find((b) => b.style !== 'cancel') || normalized[normalized.length - 1];
    if (window.confirm(fullText)) {
      confirmBtn?.onPress?.();
    } else {
      cancelBtn?.onPress?.();
    }
    return;
  }

  Alert.alert(
    title,
    message,
    normalized.map((b) => ({
      text: b.text,
      style: b.style,
      onPress: b.onPress,
    })),
    options ? { cancelable: options.cancelable, onDismiss: options.onDismiss } : undefined
  );
};

/** 顯示全域佈景主題對話框（支援單鈕、雙鈕與多按鈕選單） */
export const showDialog = (
  title: string,
  message?: string,
  buttons?: AlertButton[],
  options?: AlertOptions
): void => {
  const normalizedButtons = normalizeButtons(buttons);
  const cancelable = options?.cancelable ?? true;

  if (alertHandler) {
    alertHandler({
      id: nextAlertId++,
      title,
      message,
      buttons: normalizedButtons,
      cancelable,
      onDismiss: options?.onDismiss,
    });
    return;
  }

  dispatchNativeFallback(title, message, normalizedButtons, options);
};

/** 顯示單一「確定」按鈕之全域佈景主題提示窗 */
export const showAlert = (title: string, message?: string, onOk?: () => void): void => {
  showDialog(
    title,
    message,
    [{ text: '確定', style: 'default', onPress: onOk }],
    { cancelable: true, onDismiss: onOk }
  );
};

/** 顯示「取消／確定」雙鈕全域佈景主題確認框 */
export const showConfirm = (
  title: string,
  message: string,
  onConfirm: () => void,
  onCancel?: () => void,
  options?: {
    confirmText?: string;
    cancelText?: string;
    destructive?: boolean;
  }
): void => {
  showDialog(
    title,
    message,
    [
      {
        text: options?.cancelText || '取消',
        style: 'cancel',
        onPress: onCancel,
      },
      {
        text: options?.confirmText || '確定',
        style: options?.destructive ? 'destructive' : 'default',
        onPress: onConfirm,
      },
    ],
    { cancelable: true, onDismiss: onCancel }
  );
};

export const copyToClipboard = async (text: string, successMsg: string) => {
  try {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      showAlert('已複製', successMsg);
      return;
    }
    if (Clipboard && typeof Clipboard.setString === 'function') {
      Clipboard.setString(text);
      showAlert('已複製', successMsg);
      return;
    }
    showAlert('已複製', `${successMsg}\n\n${text}`);
  } catch {
    showAlert('已複製', text);
  }
};
