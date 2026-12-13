import { PaymentAccount, Profile } from '../types/database';

export const MOBILE_BARCODE_ICON_PERSONAL = 'personal_mobile_barcode';
export const MOBILE_BARCODE_ICON_SHARED = 'shared_mobile_barcode';

export const CODE39_NARROW_UNITS = 1;
export const CODE39_WIDE_UNITS = 3;
export const CODE39_QUIET_ZONE_UNITS = 10;

const CODE39_PATTERNS: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  $: 'nwnwnwnnn',
  '/': 'nwnwnnnwn',
  '+': 'nwnnnwnwn',
  '%': 'nnnwnwnwn',
  '*': 'nwnnwnwnn',
};

export interface Code39Segment {
  isBar: boolean;
  units: number;
}

export interface Code39EncodedResult {
  encodedText: string;
  segments: Code39Segment[];
  totalUnits: number;
}

export interface FamilyMobileBarcodeEntry {
  account: PaymentAccount;
  barcode: string;
  memberId?: string;
  ownerName: string;
  isShared: boolean;
}

export interface FamilyMobileBarcodeResolution {
  entries: FamilyMobileBarcodeEntry[];
  sharedEntry?: FamilyMobileBarcodeEntry;
  currentUserEntry?: FamilyMobileBarcodeEntry;
  effectiveEntry?: FamilyMobileBarcodeEntry;
  isUsingInheritedShared: boolean;
}

/**
 * 標準化財政部手機條碼（去空白、轉大寫）
 */
export const normalizeMobileBarcode = (raw?: string | null): string => {
  if (!raw || typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, '').toUpperCase();
};

/**
 * 檢查字串是否為合法的台灣財政部手機條碼格式（"/" 開頭共 8 碼，僅允許英數與 + - .）
 */
export const isValidMobileBarcode = (raw?: string | null): boolean => {
  const normalized = normalizeMobileBarcode(raw);
  return /^\/[0-9A-Z.+-]{7}$/.test(normalized);
};

/**
 * 判斷載具代碼是否屬於手機條碼格式（以 "/" 開頭）
 */
export const isMobileBarcodeCode = (raw?: string | null): boolean => {
  const normalized = normalizeMobileBarcode(raw);
  return normalized.startsWith('/');
};

/**
 * 判斷付款帳戶是否為登記的手機條碼載具
 */
export const isMobileBarcodeAccount = (
  acc?: Pick<PaymentAccount, 'type' | 'card_number'> | null
): boolean => {
  if (!acc || acc.type !== 'carrier') return false;
  return isMobileBarcodeCode(acc.card_number);
};

/**
 * 判斷手機條碼帳戶是否標記為「全家共用」
 */
export const isSharedMobileBarcodeAccount = (
  acc?: Pick<PaymentAccount, 'type' | 'card_number' | 'icon'> | null
): boolean => {
  return isMobileBarcodeAccount(acc) && acc?.icon === MOBILE_BARCODE_ICON_SHARED;
};

/**
 * 解析家庭帳本中各成員的手機條碼與全家共用條碼歸屬
 */
export const resolveFamilyMobileBarcodes = (
  accounts: PaymentAccount[] = [],
  members: Array<Partial<Profile> & Record<string, any>> = [],
  currentUserId?: string,
  ledgerId?: string
): FamilyMobileBarcodeResolution => {
  const memberNameMap = new Map<string, string>();
  members.forEach(m => {
    const id = m?.id || m?.user_id;
    const name = m?.custom_name || m?.display_name || m?.profile?.display_name;
    if (id && name) {
      memberNameMap.set(id, name);
    }
  });

  const barcodeAccounts = accounts.filter(acc => {
    if (!acc) return false;
    if (ledgerId && acc.ledger_id && acc.ledger_id !== ledgerId) return false;
    return isMobileBarcodeAccount(acc) && Boolean(normalizeMobileBarcode(acc.card_number));
  });

  const entries: FamilyMobileBarcodeEntry[] = barcodeAccounts.map(acc => {
    const barcode = normalizeMobileBarcode(acc.card_number);
    const memberId = acc.user_id || undefined;
    const ownerName =
      (memberId ? memberNameMap.get(memberId) : undefined) ||
      acc.name?.replace(/的手機條碼$/, '') ||
      '家庭成員';
    return {
      account: acc,
      barcode,
      memberId,
      ownerName,
      isShared: acc.icon === MOBILE_BARCODE_ICON_SHARED,
    };
  });

  const sharedEntry = entries.find(e => e.isShared);
  const currentUserEntry = currentUserId
    ? entries.find(e => e.memberId === currentUserId)
    : undefined;
  const effectiveEntry = currentUserEntry ?? sharedEntry;
  const isUsingInheritedShared = Boolean(!currentUserEntry && sharedEntry);

  return {
    entries,
    sharedEntry,
    currentUserEntry,
    effectiveEntry,
    isUsingInheritedShared,
  };
};

/**
 * 將字串編碼為標準 ISO/IEC 16388 Code 39 一維條碼區段
 */
export const encodeCode39 = (rawText?: string | null): Code39EncodedResult | null => {
  const cleaned = normalizeMobileBarcode(rawText);
  if (!cleaned) return null;

  // 若輸入不含起訖星號，自動補齊；禁止內部含有星號
  const inner = cleaned.startsWith('*') && cleaned.endsWith('*') && cleaned.length >= 2
    ? cleaned.slice(1, -1)
    : cleaned;
  if (!inner || inner.includes('*')) return null;

  for (const ch of inner) {
    if (!CODE39_PATTERNS[ch]) {
      return null;
    }
  }

  const encodedText = `*${inner}*`;
  const segments: Code39Segment[] = [
    { isBar: false, units: CODE39_QUIET_ZONE_UNITS },
  ];

  for (let charIdx = 0; charIdx < encodedText.length; charIdx++) {
    const pattern = CODE39_PATTERNS[encodedText[charIdx]];
    for (let i = 0; i < pattern.length; i++) {
      segments.push({
        isBar: i % 2 === 0,
        units: pattern[i] === 'w' ? CODE39_WIDE_UNITS : CODE39_NARROW_UNITS,
      });
    }
    if (charIdx < encodedText.length - 1) {
      segments.push({ isBar: false, units: CODE39_NARROW_UNITS });
    }
  }

  segments.push({ isBar: false, units: CODE39_QUIET_ZONE_UNITS });

  const totalUnits = segments.reduce((sum, seg) => sum + seg.units, 0);
  return {
    encodedText,
    segments,
    totalUnits,
  };
};
