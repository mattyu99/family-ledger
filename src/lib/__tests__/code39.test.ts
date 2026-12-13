import {
  CODE39_QUIET_ZONE_UNITS,
  encodeCode39,
  isMobileBarcodeAccount,
  isMobileBarcodeCode,
  isSharedMobileBarcodeAccount,
  isValidMobileBarcode,
  MOBILE_BARCODE_ICON_PERSONAL,
  MOBILE_BARCODE_ICON_SHARED,
  normalizeMobileBarcode,
  resolveFamilyMobileBarcodes,
} from '../code39';
import { PaymentAccount, Profile } from '../../types/database';

describe('code39 條碼編碼與家庭手機條碼歸屬測試', () => {
  it('normalizeMobileBarcode 應去除空白並轉大寫', () => {
    expect(normalizeMobileBarcode(' /abc+123 ')).toBe('/ABC+123');
    expect(normalizeMobileBarcode(' /r-vno rq ')).toBe('/R-VNORQ');
    expect(normalizeMobileBarcode('')).toBe('');
    expect(normalizeMobileBarcode(null)).toBe('');
  });

  it('isValidMobileBarcode 應嚴格驗證台灣財政部 8 碼手機條碼格式', () => {
    expect(isValidMobileBarcode('/ABC+123')).toBe(true);
    expect(isValidMobileBarcode('/r-vnorq')).toBe(true);
    expect(isValidMobileBarcode('/12.AB-9')).toBe(true);
    expect(isValidMobileBarcode('/123456')).toBe(false); // 長度不足 8 碼
    expect(isValidMobileBarcode('/12345678')).toBe(false); // 超過 8 碼
    expect(isValidMobileBarcode('ABC+1234')).toBe(false); // 非 "/" 開頭
    expect(isValidMobileBarcode('/ABC*123')).toBe(false); // 含非法星號
  });

  it('isMobileBarcodeAccount 與 isSharedMobileBarcodeAccount 應正確區分手機條碼帳戶與角色', () => {
    const sharedAcc: PaymentAccount = {
      id: 'acc_1',
      ledger_id: 'l_1',
      name: '爸爸的手機條碼',
      type: 'carrier',
      user_id: 'u_dad',
      card_number: '/DAD+123',
      icon: MOBILE_BARCODE_ICON_SHARED,
      balance: 0,
      sort_order: 1,
      created_at: '2026-01-01',
    };
    const personalAcc: PaymentAccount = {
      ...sharedAcc,
      id: 'acc_2',
      user_id: 'u_mom',
      card_number: '/MOM-456',
      icon: MOBILE_BARCODE_ICON_PERSONAL,
    };
    const shopeeAcc: PaymentAccount = {
      ...sharedAcc,
      id: 'acc_3',
      name: '蝦皮載具',
      card_number: '16729177',
      icon: '🛍️',
    };

    expect(isMobileBarcodeCode('/DAD+123')).toBe(true);
    expect(isMobileBarcodeCode('16729177')).toBe(false);
    expect(isMobileBarcodeAccount(sharedAcc)).toBe(true);
    expect(isSharedMobileBarcodeAccount(sharedAcc)).toBe(true);
    expect(isMobileBarcodeAccount(personalAcc)).toBe(true);
    expect(isSharedMobileBarcodeAccount(personalAcc)).toBe(false);
    expect(isMobileBarcodeAccount(shopeeAcc)).toBe(false);
  });

  it('encodeCode39 應產生標準起訖星號、前後留白與條空交替區段', () => {
    const res = encodeCode39('/abc+123');
    expect(res).not.toBeNull();
    expect(res!.encodedText).toBe('*/ABC+123*');
    // 左右留白皆為 10 單位白空
    expect(res!.segments[0]).toEqual({ isBar: false, units: CODE39_QUIET_ZONE_UNITS });
    expect(res!.segments[res!.segments.length - 1]).toEqual({
      isBar: false,
      units: CODE39_QUIET_ZONE_UNITS,
    });
    // 10 個字元（含起訖 *）* 15 units + 9 字元間隔 + 20 留白 = 179 units
    expect(res!.totalUnits).toBe(179);

    const hyphenRes = encodeCode39('/R-VNORQ');
    expect(hyphenRes).not.toBeNull();
    expect(hyphenRes!.encodedText).toBe('*/R-VNORQ*');

    // 不合法字元或空白應回傳 null
    expect(encodeCode39('')).toBeNull();
    expect(encodeCode39('/中文1234')).toBeNull();
    expect(encodeCode39('/AB*1234')).toBeNull();
  });

  it('resolveFamilyMobileBarcodes 應完整涵蓋「無設定／僅共用／僅個人／爸爸共用＋媽媽個人＋小孩沿用」組合', () => {
    const members: Profile[] = [
      { id: 'u_dad', display_name: '爸爸', role: 'owner' },
      { id: 'u_mom', display_name: '媽媽', role: 'member' },
      { id: 'u_kid', display_name: '小孩', role: 'member' },
    ];

    // 1. 兩者皆未設定
    const emptyRes = resolveFamilyMobileBarcodes([], members, 'u_kid', 'l_1');
    expect(emptyRes.entries).toHaveLength(0);
    expect(emptyRes.effectiveEntry).toBeUndefined();
    expect(emptyRes.isUsingInheritedShared).toBe(false);

    // 2. 爸爸設為共用 + 媽媽設為個人 + 小孩留空
    const accounts: PaymentAccount[] = [
      {
        id: 'acc_dad',
        ledger_id: 'l_1',
        name: '爸爸的手機條碼',
        type: 'carrier',
        user_id: 'u_dad',
        card_number: '/DAD+123',
        icon: MOBILE_BARCODE_ICON_SHARED,
        balance: 0,
        sort_order: 1,
        created_at: '2026-01-01',
      },
      {
        id: 'acc_mom',
        ledger_id: 'l_1',
        name: '媽媽的手機條碼',
        type: 'carrier',
        user_id: 'u_mom',
        card_number: '/MOM+456',
        icon: MOBILE_BARCODE_ICON_PERSONAL,
        balance: 0,
        sort_order: 2,
        created_at: '2026-01-01',
      },
      {
        id: 'acc_shopee',
        ledger_id: 'l_1',
        name: '蝦皮載具',
        type: 'carrier',
        user_id: 'u_mom',
        card_number: '16729177',
        icon: '🛍️',
        balance: 0,
        sort_order: 3,
        created_at: '2026-01-01',
      },
    ];

    // 爸爸視角：顯示自己的共用條碼
    const dadView = resolveFamilyMobileBarcodes(accounts, members, 'u_dad', 'l_1');
    expect(dadView.entries).toHaveLength(2);
    expect(dadView.effectiveEntry?.barcode).toBe('/DAD+123');
    expect(dadView.isUsingInheritedShared).toBe(false);

    // 媽媽視角：優先顯示個人條碼，同時也保留全家共用參照供切換
    const momView = resolveFamilyMobileBarcodes(accounts, members, 'u_mom', 'l_1');
    expect(momView.currentUserEntry?.barcode).toBe('/MOM+456');
    expect(momView.sharedEntry?.barcode).toBe('/DAD+123');
    expect(momView.effectiveEntry?.barcode).toBe('/MOM+456');
    expect(momView.isUsingInheritedShared).toBe(false);

    // 小孩視角：自己未設，自動沿用爸爸的全家共用條碼
    const kidView = resolveFamilyMobileBarcodes(accounts, members, 'u_kid', 'l_1');
    expect(kidView.currentUserEntry).toBeUndefined();
    expect(kidView.effectiveEntry?.barcode).toBe('/DAD+123');
    expect(kidView.effectiveEntry?.ownerName).toBe('爸爸');
    expect(kidView.isUsingInheritedShared).toBe(true);

    // 3. 只有個人條碼（無人開共用）時，未設者不帶入他人條碼
    const noSharedAccounts = accounts.map(a =>
      a.id === 'acc_dad' ? { ...a, icon: MOBILE_BARCODE_ICON_PERSONAL } : a
    );
    const kidNoShared = resolveFamilyMobileBarcodes(noSharedAccounts, members, 'u_kid', 'l_1');
    expect(kidNoShared.sharedEntry).toBeUndefined();
    expect(kidNoShared.effectiveEntry).toBeUndefined();
    expect(kidNoShared.isUsingInheritedShared).toBe(false);
  });
});
