import {
  extractLegacyBracketMerchant,
  resolveRealtimeUpdatedMerchant,
} from '../ledgerUtils';

describe('店家清除、即時更新同步與系統標籤防護測試 (merchantClear)', () => {
  describe('resolveRealtimeUpdatedMerchant', () => {
    test('當雲端 Realtime UPDATE 明確將 merchant 清空為 null 或空字串時，應回傳 undefined 而非回退舊店家', () => {
      expect(
        resolveRealtimeUpdatedMerchant(undefined, { id: 'tx-1', merchant: null }, '7-11 統一超商')
      ).toBeUndefined();

      expect(
        resolveRealtimeUpdatedMerchant(undefined, { id: 'tx-1', merchant: '' }, '好市多')
      ).toBeUndefined();
    });

    test('當雲端 Realtime UPDATE 包含新店名或解析出舊格式店名時，應採用最新店家', () => {
      expect(
        resolveRealtimeUpdatedMerchant('全家便利商店', { id: 'tx-1', merchant: '全家便利商店' }, '7-11')
      ).toBe('全家便利商店');

      expect(
        resolveRealtimeUpdatedMerchant('星巴克', { id: 'tx-1', merchant: null }, '7-11')
      ).toBe('星巴克');
    });

    test('僅當更新列完全未附帶 merchant 欄位時，才保留原本的舊店家', () => {
      expect(
        resolveRealtimeUpdatedMerchant(undefined, { id: 'tx-1', note: '補寫備註' }, '7-11')
      ).toBe('7-11');
    });
  });

  describe('extractLegacyBracketMerchant', () => {
    test('清空店家後，若備註為發票、點數折抵或手續費等系統標籤，不應被誤拆成店家名稱', () => {
      const invoiceCase = extractLegacyBracketMerchant(null, '[🧾 AB-12345678|11509|1234|pending|0|]');
      expect(invoiceCase.merchant).toBeUndefined();
      expect(invoiceCase.note).toBe('[🧾 AB-12345678|11509|1234|pending|0|]');

      const discountCase = extractLegacyBracketMerchant('', '【🎁 點數/回饋 折抵 $50 · 原價 $200】買日用品');
      expect(discountCase.merchant).toBeUndefined();
      expect(discountCase.note).toBe('【🎁 點數/回饋 折抵 $50 · 原價 $200】買日用品');

      const transferFeeCase = extractLegacyBracketMerchant(undefined, '【🏦 手續費 $15】繳卡費');
      expect(transferFeeCase.merchant).toBeUndefined();
      expect(transferFeeCase.note).toBe('【🏦 手續費 $15】繳卡費');
    });

    test('舊格式中括號店家（例如 [7-11] 咖啡）與生活記事標籤（如 [memo|...]）仍應正常拆解', () => {
      const legacyTx = extractLegacyBracketMerchant(null, '[7-11] 咖啡');
      expect(legacyTx.merchant).toBe('7-11');
      expect(legacyTx.note).toBe('咖啡');

      const legacyMemo = extractLegacyBracketMerchant(null, '[memo|2026-12-10|solar|once] 繳水電費');
      expect(legacyMemo.merchant).toBe('memo|2026-12-10|solar|once');
      expect(legacyMemo.note).toBe('繳水電費');
    });

    test('若本身已填有店家名稱，不應再拆解備註中的括號文字', () => {
      const normalTx = extractLegacyBracketMerchant('全聯', '【買菜】青菜與豆腐');
      expect(normalTx.merchant).toBe('全聯');
      expect(normalTx.note).toBe('【買菜】青菜與豆腐');
    });
  });
});
