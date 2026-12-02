import {
  parseTransferFee,
  formatTransferNoteWithFee,
  getTransferFeeAmount,
  resolveTransferFeeCategory,
  stripTransferMerchantWrapper,
  VIRTUAL_TRANSFER_FEE_CATEGORY,
} from '../payment';
import { DEFAULT_CATEGORIES } from '../../constants/ledgerDefaults';
import { Category } from '../../types/database';

describe('轉帳手續費解析、格式化與分類解析測試 (transferFee)', () => {
  test('formatTransferNoteWithFee 應正確附加與清除手續費標記', () => {
    expect(formatTransferNoteWithFee('繳卡費', 15)).toBe('【🏦 手續費 $15】繳卡費');
    expect(formatTransferNoteWithFee('', 30)).toBe('【🏦 手續費 $30】');
    expect(formatTransferNoteWithFee('【🏦 手續費 $15】繳卡費', 0)).toBe('繳卡費');
    expect(formatTransferNoteWithFee('【🏦 手續費 $15】繳卡費', 25)).toBe('【🏦 手續費 $25】繳卡費');
  });

  test('parseTransferFee 應正確解析手續費金額與乾淨備註', () => {
    const parsed = parseTransferFee('【🏦 手續費 $15】從【國泰】轉帳至【富邦】');
    expect(parsed.hasFee).toBe(true);
    expect(parsed.feeAmount).toBe(15);
    expect(parsed.cleanNote).toBe('從【國泰】轉帳至【富邦】');
    expect(parsed.badgeText).toBe('🏦 手續費 $15');
    expect(parsed.shortBadgeText).toBe('🏦 費$15');

    const parsedLegacy = parseTransferFee('[手續費 NT$ 1,200] 跨國匯款');
    expect(parsedLegacy.hasFee).toBe(true);
    expect(parsedLegacy.feeAmount).toBe(1200);
    expect(parsedLegacy.cleanNote).toBe('跨國匯款');

    const empty = parseTransferFee('一般轉帳備註');
    expect(empty.hasFee).toBe(false);
    expect(empty.feeAmount).toBe(0);
    expect(empty.cleanNote).toBe('一般轉帳備註');
  });

  test('getTransferFeeAmount 應僅於 type === transfer 時提取手續費', () => {
    expect(getTransferFeeAmount({ type: 'transfer', note: '【🏦 手續費 $15】轉帳' })).toBe(15);
    expect(getTransferFeeAmount({ type: 'expense', note: '【🏦 手續費 $15】支出' })).toBe(0);
    expect(getTransferFeeAmount({ type: 'transfer', note: '免手續費' })).toBe(0);
    expect(getTransferFeeAmount(null)).toBe(0);
  });

  test('resolveTransferFeeCategory 應優先命中預設金融稅保分類，缺少時回傳虛擬分類', () => {
    const matched = resolveTransferFeeCategory(DEFAULT_CATEGORIES);
    expect(matched.name).toBe('金融稅保');
    expect(matched.type).toBe('expense');

    const legacyCats: Category[] = [
      { id: 'c1', name: '餐飲伙食', icon: '🍲', color: '#EF4444', type: 'expense', sort_order: 1 },
      { id: 'c2', name: '金融手續費', icon: '💰', color: '#059669', type: 'income', sort_order: 2 },
    ];
    const fallback = resolveTransferFeeCategory(legacyCats);
    expect(fallback.id).toBe(VIRTUAL_TRANSFER_FEE_CATEGORY.id);
    expect(fallback.name).toBe('轉帳手續費');
  });

  test('stripTransferMerchantWrapper 應去除轉入與存入包裹並精簡繳卡費標題', () => {
    expect(stripTransferMerchantWrapper('轉入【洋-郵局】')).toBe('洋-郵局');
    expect(stripTransferMerchantWrapper('存入【洋手環】')).toBe('洋手環');
    expect(stripTransferMerchantWrapper('繳納【富邦】卡費')).toBe('繳富邦卡費');
    expect(stripTransferMerchantWrapper('街利存')).toBe('街利存');
    expect(stripTransferMerchantWrapper('')).toBe('');
  });
});
