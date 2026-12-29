import {
  formatEditableAmountInput,
  formatTransactionAmountDisplay,
  validateTransactionAmountInput,
} from '../transactionAmount';

describe('transactionAmount', () => {
  describe('validateTransactionAmountInput', () => {
    it('允許支出與收入明確輸入 0 或 0.00', () => {
      expect(
        validateTransactionAmountInput({ rawAmount: '0', type: 'expense' })
      ).toEqual({
        ok: true,
        finalAmount: 0,
        finalOriginalAmount: undefined,
      });

      expect(
        validateTransactionAmountInput({ rawAmount: '0.00', type: 'income' })
      ).toEqual({
        ok: true,
        finalAmount: 0,
        finalOriginalAmount: undefined,
      });

      expect(
        validateTransactionAmountInput({ rawAmount: ' 0 ', type: 'expense' })
      ).toEqual({
        ok: true,
        finalAmount: 0,
        finalOriginalAmount: undefined,
      });
    });

    it('擋下無折抵時的空白誤送', () => {
      expect(
        validateTransactionAmountInput({ rawAmount: '', type: 'expense' })
      ).toEqual({
        ok: false,
        errorTitle: '金額無效',
        errorMessage: '請輸入有效金額',
      });

      expect(
        validateTransactionAmountInput({ rawAmount: '   ', type: 'income' })
      ).toEqual({
        ok: false,
        errorTitle: '金額無效',
        errorMessage: '請輸入有效金額',
      });
    });

    it('擋下負數與非法字串', () => {
      expect(
        validateTransactionAmountInput({ rawAmount: '-10', type: 'expense' })
      ).toEqual({
        ok: false,
        errorTitle: '金額無效',
        errorMessage: '金額不可為負數',
      });

      expect(
        validateTransactionAmountInput({ rawAmount: 'abc', type: 'expense' })
      ).toEqual({
        ok: false,
        errorTitle: '金額無效',
        errorMessage: '請輸入有效金額',
      });

      expect(
        validateTransactionAmountInput({ rawAmount: '.', type: 'income' })
      ).toEqual({
        ok: false,
        errorTitle: '金額無效',
        errorMessage: '請輸入有效金額',
      });
    });

    it('維持支出搭配點數全額折抵的既有行為', () => {
      expect(
        validateTransactionAmountInput({
          rawAmount: '',
          type: 'expense',
          discountAmount: 100,
          discountCalcMode: 'subtract',
        })
      ).toEqual({
        ok: true,
        finalAmount: 0,
        finalOriginalAmount: 100,
      });

      expect(
        validateTransactionAmountInput({
          rawAmount: '0',
          type: 'expense',
          discountAmount: 80,
          discountCalcMode: 'subtract',
        })
      ).toEqual({
        ok: true,
        finalAmount: 0,
        finalOriginalAmount: 80,
      });

      expect(
        validateTransactionAmountInput({
          rawAmount: '120',
          type: 'expense',
          discountAmount: 50,
          discountCalcMode: 'subtract',
        })
      ).toEqual({
        ok: true,
        finalAmount: 70,
        finalOriginalAmount: 120,
      });

      expect(
        validateTransactionAmountInput({
          rawAmount: '0',
          type: 'expense',
          discountAmount: 80,
          discountCalcMode: 'already_net',
        })
      ).toEqual({
        ok: true,
        finalAmount: 0,
        finalOriginalAmount: 80,
      });

      expect(
        validateTransactionAmountInput({
          rawAmount: '70',
          type: 'expense',
          discountAmount: 50,
          discountCalcMode: 'already_net',
        })
      ).toEqual({
        ok: true,
        finalAmount: 70,
        finalOriginalAmount: 120,
      });
    });

    it('點數折抵超出原價時正確報錯', () => {
      expect(
        validateTransactionAmountInput({
          rawAmount: '50',
          type: 'expense',
          discountAmount: 100,
          discountCalcMode: 'subtract',
        })
      ).toEqual({
        ok: false,
        errorTitle: '折抵金額超出原價',
        errorMessage:
          '折抵金額不可大於商品原價（若上方已填折抵後的實付金額，請切換為「✅ 上方已填實付」）',
      });
    });

    it('轉帳強制要求大於 0', () => {
      expect(
        validateTransactionAmountInput({ rawAmount: '0', type: 'transfer' })
      ).toEqual({
        ok: false,
        errorTitle: '請輸入金額',
        errorMessage: '請輸入大於 0 的轉帳金額',
      });

      expect(
        validateTransactionAmountInput({ rawAmount: '', type: 'transfer' })
      ).toEqual({
        ok: false,
        errorTitle: '請輸入金額',
        errorMessage: '請輸入大於 0 的轉帳金額',
      });

      expect(
        validateTransactionAmountInput({ rawAmount: '1000', type: 'transfer' })
      ).toEqual({
        ok: true,
        finalAmount: 1000,
        finalOriginalAmount: undefined,
      });
    });
  });

  describe('formatEditableAmountInput', () => {
    it('0 元支出與收入正確回填 "0"，不再變空白', () => {
      expect(formatEditableAmountInput({ type: 'expense', amount: 0 })).toBe('0');
      expect(formatEditableAmountInput({ type: 'income', amount: 0 })).toBe('0');
    });

    it('memo 維持回填空字串，transfer 為 0 時回填空字串', () => {
      expect(formatEditableAmountInput({ type: 'memo', amount: 0 })).toBe('');
      expect(formatEditableAmountInput({ type: 'transfer', amount: 0 })).toBe('');
      expect(formatEditableAmountInput({ type: 'transfer', amount: 500 })).toBe('500');
    });

    it('null / undefined / NaN 回填空字串', () => {
      expect(formatEditableAmountInput(null)).toBe('');
      expect(formatEditableAmountInput({ type: 'expense', amount: undefined })).toBe('');
      expect(formatEditableAmountInput({ type: 'expense', amount: null })).toBe('');
      expect(formatEditableAmountInput({ type: 'expense', amount: Number.NaN })).toBe('');
    });
  });

  describe('formatTransactionAmountDisplay', () => {
    const baseFlags = {
      isExpense: false,
      isTransfer: false,
      isTransferIn: false,
      isTransferOut: false,
      isSelfTransfer: false,
    };

    it('0 元交易統一顯示 NT$ 0（無正負號或轉帳符號）', () => {
      expect(
        formatTransactionAmountDisplay({ ...baseFlags, amount: 0, isExpense: true })
      ).toBe('NT$ 0');
      expect(
        formatTransactionAmountDisplay({ ...baseFlags, amount: 0 })
      ).toBe('NT$ 0');
      expect(
        formatTransactionAmountDisplay({ ...baseFlags, amount: '0', isTransfer: true })
      ).toBe('NT$ 0');
    });

    it('非 0 元交易維持既有符號與千分位格式', () => {
      expect(
        formatTransactionAmountDisplay({ ...baseFlags, amount: 120, isExpense: true })
      ).toBe('- NT$ 120');
      expect(
        formatTransactionAmountDisplay({ ...baseFlags, amount: 500 })
      ).toBe('+ NT$ 500');
      expect(
        formatTransactionAmountDisplay({ ...baseFlags, amount: 1000, isTransfer: true })
      ).toBe('⇄  NT$ 1,000');
      expect(
        formatTransactionAmountDisplay({
          ...baseFlags,
          amount: 1000,
          isTransfer: true,
          isTransferIn: true,
        })
      ).toBe('+ NT$ 1,000');
      expect(
        formatTransactionAmountDisplay({
          ...baseFlags,
          amount: 1000,
          isTransfer: true,
          isTransferOut: true,
        })
      ).toBe('- NT$ 1,000');
    });
  });
});
