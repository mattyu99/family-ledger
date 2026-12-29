export type AmountInputValidationResult =
  | {
      ok: true;
      finalAmount: number;
      finalOriginalAmount?: number;
    }
  | {
      ok: false;
      errorTitle: string;
      errorMessage: string;
    };

export interface ValidateTransactionAmountParams {
  rawAmount: string;
  type: 'expense' | 'income' | 'transfer';
  discountAmount?: number;
  discountCalcMode?: 'subtract' | 'already_net';
}

const roundMoney = (val: number): number => Math.round(val * 100) / 100;

/**
 * 驗證並計算新增／編輯交易的最終金額。
 * - 一般支出／收入：允許明確輸入 0（如免費搭乘紀錄），但仍擋下空白誤送、負數與非法字串。
 * - 支出搭配點數折抵：維持既有邏輯，允許留空並由折抵金額推算原價與實付 0 元。
 * - 內部轉帳：強制要求大於 0。
 */
export const validateTransactionAmountInput = (
  params: ValidateTransactionAmountParams
): AmountInputValidationResult => {
  const { rawAmount, type, discountAmount = 0, discountCalcMode = 'subtract' } = params;
  const trimmed = (rawAmount || '').trim();
  const hasExplicitAmount = trimmed !== '';

  if (hasExplicitAmount && (!/^-?\d+(\.\d+)?$/.test(trimmed) || Number.isNaN(Number(trimmed)))) {
    return {
      ok: false,
      errorTitle: '金額無效',
      errorMessage: '請輸入有效金額',
    };
  }

  const numAmount = hasExplicitAmount ? Number(trimmed) : 0;
  const discNum = type === 'expense' && discountAmount > 0 ? discountAmount : 0;

  if (type === 'transfer') {
    if (!hasExplicitAmount || numAmount <= 0) {
      return {
        ok: false,
        errorTitle: '請輸入金額',
        errorMessage: '請輸入大於 0 的轉帳金額',
      };
    }
    return {
      ok: true,
      finalAmount: roundMoney(numAmount),
      finalOriginalAmount: undefined,
    };
  }

  if (numAmount < 0) {
    return {
      ok: false,
      errorTitle: '金額無效',
      errorMessage: '金額不可為負數',
    };
  }

  if (discNum <= 0) {
    if (!hasExplicitAmount) {
      return {
        ok: false,
        errorTitle: '金額無效',
        errorMessage: '請輸入有效金額',
      };
    }
    return {
      ok: true,
      finalAmount: roundMoney(numAmount),
      finalOriginalAmount: undefined,
    };
  }

  if (discountCalcMode === 'subtract' && numAmount > 0 && discNum > numAmount) {
    return {
      ok: false,
      errorTitle: '折抵金額超出原價',
      errorMessage:
        '折抵金額不可大於商品原價（若上方已填折抵後的實付金額，請切換為「✅ 上方已填實付」）',
    };
  }

  const finalAmount =
    discountCalcMode === 'subtract'
      ? numAmount > 0
        ? Math.max(0, roundMoney(numAmount - discNum))
        : 0
      : roundMoney(numAmount);

  const finalOriginalAmount =
    discountCalcMode === 'subtract'
      ? numAmount > 0
        ? numAmount
        : discNum
      : roundMoney(numAmount + discNum);

  return {
    ok: true,
    finalAmount,
    finalOriginalAmount,
  };
};

/**
 * 將既有交易金額轉為編輯表單輸入框字串。
 * - 生活記事 (memo) 回傳空字串。
 * - 內部轉帳 (transfer) 僅在金額大於 0 時回填。
 * - 支出／收入只要金額大於等於 0 即回填（確保 0 元交易回填 '0' 不變空白）。
 */
export const formatEditableAmountInput = (
  transaction?: { type?: string; amount?: number | null } | null
): string => {
  if (!transaction || transaction.type === 'memo') {
    return '';
  }
  if (transaction.amount === undefined || transaction.amount === null) {
    return '';
  }
  const num = Number(transaction.amount);
  if (Number.isNaN(num)) {
    return '';
  }
  if (transaction.type === 'transfer') {
    return num > 0 ? String(num) : '';
  }
  return num >= 0 ? String(num) : '';
};

export interface FormatTransactionAmountDisplayParams {
  amount: number | string | null | undefined;
  isExpense: boolean;
  isTransfer: boolean;
  isTransferIn: boolean;
  isTransferOut: boolean;
  isSelfTransfer: boolean;
}

/**
 * 格式化明細卡片顯示之金額文字。
 * - 0 元交易統一顯示 'NT$ 0'（不加正負號或轉帳符號）。
 * - 非 0 元維持既有前綴與千分位格式。
 */
export const formatTransactionAmountDisplay = (
  params: FormatTransactionAmountDisplayParams
): string => {
  const { amount, isExpense, isTransfer, isTransferIn, isTransferOut, isSelfTransfer } = params;
  const numericAmount = Number(amount) || 0;
  if (numericAmount === 0) {
    return 'NT$ 0';
  }
  const prefix = isExpense
    ? '-'
    : isTransferIn && !isSelfTransfer
    ? '+'
    : isTransferOut
    ? '-'
    : isTransfer
    ? '⇄ '
    : '+';
  return `${prefix} NT$ ${numericAmount.toLocaleString()}`;
};
