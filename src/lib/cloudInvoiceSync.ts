import { CarrierRule, Category, CloudInvoiceItem, PaymentAccount, Profile, Transaction } from '../types/database';
import { isMobileBarcodeAccount, isMobileBarcodeCode, normalizeMobileBarcode } from './code39';
import {
  cleanBusinessName,
  decodeInvoiceTag,
  formatInvoiceItemsToNote,
  formatInvoiceNumber,
  inferCategoryFromIndustry,
  lookupMerchantByTaxId,
  stripInvoiceTag,
  toHalfWidth,
} from './invoice';

/**
 * 將雲端發票商品明細格式化為精簡帶金額備註文字（與 QR Code 掃描格式一致）
 */
export const formatCloudInvoiceItemsToNote = (
  items?: CloudInvoiceItem['items']
): string => {
  if (!Array.isArray(items) || items.length === 0) return '';
  return formatInvoiceItemsToNote(
    items.map(item => ({
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unit_price,
      amount: item.amount,
    }))
  );
};

/**
 * 清理並標準化卡號字串（去除空格、連字號、星號遮罩）
 */
export const normalizeCardNumber = (raw?: string): string => {
  if (!raw) return '';
  return raw.replace(/[-\s*]/g, '');
};

/**
 * 標準化載具代碼（去前後空白並轉小寫，用於跨大小寫比對）
 */
export const normalizeCarrierCode = (raw?: string): string => {
  return (raw || '').trim().toLowerCase();
};

/**
 * 標準化發票號碼（移除連字號與空白並轉大寫，如 FB-47844491 -> FB47844491）
 */
export const normalizeInvoiceNumber = (raw?: string): string => {
  return (raw || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
};

/**
 * 檢查帳本中是否已存在相同載具代碼之網購與會員載具帳戶（type === 'carrier'）
 */
export const findExistingCarrierAccount = (
  accounts: PaymentAccount[] = [],
  carrierNo?: string,
  ledgerId?: string
): PaymentAccount | undefined => {
  const isBarcode = isMobileBarcodeCode(carrierNo);
  const targetBarcode = isBarcode ? normalizeMobileBarcode(carrierNo) : '';
  const targetNormalized = normalizeCarrierCode(carrierNo);
  const targetClean = normalizeCardNumber(carrierNo).toLowerCase();
  if (!targetNormalized && !targetClean) return undefined;

  for (const acc of accounts) {
    if (!acc || acc.type !== 'carrier') continue;
    if (ledgerId && acc.ledger_id !== ledgerId) continue;
    if (!acc.card_number) continue;

    const rawTokens = acc.card_number
      .split(/[,;\s]+/)
      .map(t => t.trim())
      .filter(Boolean);

    if (isBarcode) {
      if (rawTokens.some(token => normalizeMobileBarcode(token) === targetBarcode)) {
        return acc;
      }
      continue;
    }

    const matched = rawTokens.some(token => {
      if (isMobileBarcodeCode(token)) return false;
      const normToken = normalizeCarrierCode(token);
      const cleanToken = normalizeCardNumber(token).toLowerCase();
      return (
        (targetNormalized && normToken === targetNormalized) ||
        (targetClean && cleanToken === targetClean)
      );
    });

    if (matched) return acc;
  }

  return undefined;
};

/**
 * 依據財政部回傳之載具卡號，智慧比對帳本中的對應卡片帳戶
 */
export const findMatchingAccount = (
  carrierNo?: string,
  carrierType?: string,
  accounts: PaymentAccount[] = []
): PaymentAccount | undefined => {
  if (!carrierNo || accounts.length === 0) return undefined;

  // 0. 手機條碼（"/" 開頭）採精準全碼比對，保留 + - .，絕不誤觸信用卡末四碼比對
  if (isMobileBarcodeCode(carrierNo)) {
    const targetBarcode = normalizeMobileBarcode(carrierNo);
    if (!targetBarcode) return undefined;
    for (const acc of accounts) {
      if (!acc.card_number) continue;
      const tokens = acc.card_number
        .split(/[,;\s]+/)
        .map(t => normalizeMobileBarcode(t))
        .filter(Boolean);
      if (tokens.includes(targetBarcode)) {
        return acc;
      }
    }
    return undefined;
  }

  const cleanCarrierNo = normalizeCardNumber(carrierNo).toLowerCase();
  if (!cleanCarrierNo) return undefined;

  // 1. 若卡片帳戶登記之 card_number 包含或等於載具號碼 (支援多組卡號/代碼以逗號/分號/空格分隔)
  for (const acc of accounts) {
    if (acc.card_number) {
      const cardTokens = acc.card_number
        .split(/[,;\s]+/)
        .map(t => normalizeCardNumber(t).toLowerCase())
        .filter(Boolean);
      if (
        cardTokens.includes(cleanCarrierNo) ||
        cardTokens.some(
          t => cleanCarrierNo === t || cleanCarrierNo.endsWith(t) || t.endsWith(cleanCarrierNo)
        )
      ) {
        return acc;
      }
    }
  }

  // 2. 比對信用卡末四碼 (例如 8829 或 4147-****-****-8829)
  const carrierTail4 = cleanCarrierNo.slice(-4);
  if (carrierTail4 && carrierTail4.length === 4) {
    for (const acc of accounts) {
      if (acc.last_four_digits) {
        const cleanLast4 = normalizeCardNumber(acc.last_four_digits).toLowerCase();
        if (cleanLast4 === carrierTail4) {
          return acc;
        }
      }
      if (acc.card_number) {
        const cleanAccCard = normalizeCardNumber(acc.card_number).toLowerCase();
        if (cleanAccCard.endsWith(carrierTail4)) {
          return acc;
        }
      }
    }
  }

  return undefined;
};

/**
 * 從 ISO 時間戳或純日期字串提取本地日曆日期 ("YYYY-MM-DD")；純日期不經 UTC 解析避免偏移
 */
export const extractLocalYmdFromIso = (isoOrYmd?: string): string => {
  if (!isoOrYmd || typeof isoOrYmd !== 'string') return '';
  const trimmed = isoOrYmd.trim();
  if (!trimmed) return '';

  const ymdMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (ymdMatch) {
    const y = parseInt(ymdMatch[1], 10);
    const m = parseInt(ymdMatch[2], 10);
    const d = parseInt(ymdMatch[3], 10);
    if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return '';
    const check = new Date(y, m - 1, d);
    if (check.getFullYear() !== y || check.getMonth() !== m - 1 || check.getDate() !== d) {
      return '';
    }
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  const parsed = new Date(trimmed);
  if (isNaN(parsed.getTime())) return '';
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
};

/**
 * 將 "YYYY-MM-DD" 或 "YYYY/MM/DD" 轉為本地中午 12:00 的毫秒時間戳，避免跨時區日差誤差
 */
export const parseLocalYmdToNoonMs = (ymd: string): number => {
  if (!ymd || typeof ymd !== 'string') return NaN;
  const match = ymd.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!match) return NaN;
  const y = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  const d = parseInt(match[3], 10);
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return NaN;
  const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return NaN;
  }
  return dt.getTime();
};

/**
 * 將雲端發票日期與選填時間以本地時區組合為 ISO 字串，避免硬補 `.000Z` 導致偏移或下午消費跨日
 */
export const buildLocalCloudInvoiceTransactedAtIso = (
  invoiceDate: string,
  invoiceTime?: string
): string => {
  const ymd = extractLocalYmdFromIso(invoiceDate);
  if (!ymd) return new Date().toISOString();
  const [y, m, d] = ymd.split('-').map(Number);

  let hh = 12;
  let mm = 0;
  let ss = 0;
  if (invoiceTime && typeof invoiceTime === 'string') {
    const timeMatch = invoiceTime.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (timeMatch) {
      const parsedH = parseInt(timeMatch[1], 10);
      const parsedM = parseInt(timeMatch[2], 10);
      const parsedS = timeMatch[3] ? parseInt(timeMatch[3], 10) : 0;
      if (parsedH >= 0 && parsedH <= 23 && parsedM >= 0 && parsedM <= 59 && parsedS >= 0 && parsedS <= 59) {
        hh = parsedH;
        mm = parsedM;
        ss = parsedS;
      }
    }
  }

  return new Date(y, m - 1, d, hh, mm, ss, 0).toISOString();
};

/**
 * 智慧媒合：在現有手動交易中尋找最吻合的交易進行無條件自動補齊
 */
export const findMatchingTransaction = (
  invoice: CloudInvoiceItem,
  transactions: Transaction[],
  matchedAccount?: PaymentAccount,
  alreadyMatchedTxIds: Set<string> = new Set()
): Transaction | undefined => {
  const invoiceAmt = Math.round(invoice.amount);
  const invoiceYmd = extractLocalYmdFromIso(invoice.invoiceDate);
  const invoiceDateMs = parseLocalYmdToNoonMs(invoiceYmd);

  let bestMatch: Transaction | undefined;
  let highestScore = -1;

  const normalizeName = (s: string) => s.toLowerCase().replace(/[\s·-]/g, '');

  for (const tx of transactions) {
    // 必須為支出交易且尚未被本輪其他發票媒合
    if (tx.type !== 'expense' || alreadyMatchedTxIds.has(tx.id)) continue;

    // 硬條件 1：金額必須 100% 相同
    if (Math.round(tx.amount) !== invoiceAmt) continue;

    // 若發票號碼已完全吻合，為精確對應同一張發票，直接放寬日期限制
    const normalizedTxInv = normalizeInvoiceNumber(tx.invoice_number);
    const normalizedInv = normalizeInvoiceNumber(invoice.invoiceNumber);
    const isExactInvoiceNumMatch = !!(
      normalizedTxInv &&
      normalizedInv &&
      normalizedTxInv === normalizedInv
    );

    const txDateStr = extractLocalYmdFromIso(tx.transacted_at);
    const txDateMs = parseLocalYmdToNoonMs(txDateStr);
    const signedDiffDays =
      !isNaN(invoiceDateMs) && !isNaN(txDateMs)
        ? Math.round((invoiceDateMs - txDateMs) / (1000 * 60 * 60 * 24))
        : NaN;
    const absDiffDays = isNaN(signedDiffDays) ? 999 : Math.abs(signedDiffDays);

    const hasTxMerchant = !!(tx.merchant && tx.merchant.trim());
    const hasInvMerchant = !!(invoice.sellerName && invoice.sellerName.trim());
    const isAccountMatch = !!(matchedAccount && tx.account_id && tx.account_id === matchedAccount.id);

    // 店家名稱模糊吻合判斷（同時支援原始與去贅字簡稱比對，例如 台灣電力公司 vs 台電）
    let isMerchantMatch = false;
    if (hasTxMerchant && hasInvMerchant) {
      const txNames = [normalizeName(tx.merchant!), normalizeName(cleanBusinessName(tx.merchant!))].filter(Boolean);
      const invNames = [
        normalizeName(invoice.sellerName!),
        normalizeName(cleanBusinessName(invoice.sellerName!, invoice.sellerTaxId)),
      ].filter(Boolean);
      isMerchantMatch = txNames.some(txM =>
        invNames.some(invM => txM === invM || (txM.length >= 2 && invM.length >= 2 && (invM.includes(txM) || txM.includes(invM))))
      );
    }

    // 備註關鍵字佐證判斷（例如手寫備註「停車」對應品項「停車費」）
    let isNoteKeywordMatch = false;
    const cleanTxNote = stripInvoiceTag(tx.note).trim();
    if (cleanTxNote) {
      const normalizedNoteFull = normalizeName(cleanTxNote);
      const noteTokens = cleanTxNote
        .split(/[\s,，、。;；:：/／()（）\[\]【】\-_]+/)
        .map(t => normalizeName(t))
        .filter(t => t.length >= 2 && !/^\d+$/.test(t));

      const invCandidateTerms = [
        invoice.sellerName ? normalizeName(invoice.sellerName) : '',
        invoice.sellerName ? normalizeName(cleanBusinessName(invoice.sellerName, invoice.sellerTaxId)) : '',
        ...(invoice.items || []).map(item => (item.name ? normalizeName(item.name) : '')),
      ].filter(t => t.length >= 2 && !/^\d+$/.test(t));

      if (invCandidateTerms.length > 0 && (noteTokens.length > 0 || normalizedNoteFull.length >= 2)) {
        isNoteKeywordMatch =
          noteTokens.some(nt => invCandidateTerms.some(term => term.includes(nt))) ||
          invCandidateTerms.some(term => normalizedNoteFull.includes(term));
      }
    }

    if (!isExactInvoiceNumMatch) {
      // 硬條件 2：若已有發票號碼且與當前發票不同，不搶佔他人已綁定的發票
      if (normalizedTxInv && normalizedTxInv !== normalizedInv) {
        continue;
      }

      // 硬條件 3：同店家允許發票晚開 -1 ～ +7 天（例如水電週末繳費、網購延後出貨開發票），否則維持嚴格 ±1 天
      if (isNaN(signedDiffDays)) continue;
      if (isMerchantMatch) {
        if (signedDiffDays < -1 || signedDiffDays > 7) continue;
      } else {
        if (Math.abs(signedDiffDays) > 1) continue;
      }

      // 硬條件 4：雙方皆有明確店家名稱但完全不吻合時，須具備同卡片或備註關鍵字佐證，避免張冠李戴
      if (hasTxMerchant && hasInvMerchant && !isMerchantMatch && !isAccountMatch && !isNoteKeywordMatch) {
        continue;
      }
    }

    // 評分機制 (Score)
    let score = 10; // 通過金額與日期的基礎分

    // 日期越近分數越高：同天 > 差 1 天 > 差 2~3 天 > 差 4~7 天
    if (txDateStr && invoiceYmd && txDateStr === invoiceYmd) {
      score += 20;
    } else if (absDiffDays === 1) {
      score += 12;
    } else if (absDiffDays <= 3) {
      score += 6;
    } else if (absDiffDays <= 7) {
      score += 2;
    }

    // 發票號碼早已吻合加滿分
    if (isExactInvoiceNumMatch) {
      score += 100;
    }

    // 扣款卡片帳戶吻合加分
    if (isAccountMatch) {
      score += 40;
    }

    // 店家名稱模糊吻合加分
    if (isMerchantMatch) {
      score += 30;
    }

    // 備註關鍵字佐證加分
    if (isNoteKeywordMatch) {
      score += 15;
    }

    if (score > highestScore) {
      highestScore = score;
      bestMatch = tx;
    }
  }

  return bestMatch;
};

export type CloudSyncChangeFilter = 'all' | 'matched_cloud' | 'cloud_imported';

export const CLOUD_REVIEW_WINDOW_DAYS = 14;
export const CLOUD_REVIEW_WINDOW_HOURS = CLOUD_REVIEW_WINDOW_DAYS * 24;

export interface CloudSyncedTransactionSummary {
  transaction: Transaction;
  syncType: 'matched_cloud' | 'cloud_imported';
  syncedAt: string;
  syncedAtMs: number;
  carrierName?: string;
  reviewedAt?: string;
  isUnreviewed: boolean;
}

export interface SyncProcessResult {
  updatedTransactions: {
    transactionId: string;
    original: Transaction;
    updates: Partial<Transaction>;
    invoice: CloudInvoiceItem;
    matchedAccount?: PaymentAccount;
    isAlreadySynced?: boolean;
    changedFields: string[];
  }[];
  newTransactions: {
    data: Omit<Transaction, 'id' | 'created_at'>;
    invoice: CloudInvoiceItem;
    matchedAccount?: PaymentAccount;
  }[];
  unregisteredCarriers: {
    carrierNo: string;
    carrierName?: string;
    invoiceCount: number;
    totalAmount: number;
  }[];
  stats: {
    totalInvoices: number;
    updatedCount: number;
    alreadySyncedCount: number;
    newCount: number;
    totalAmount: number;
  };
}

/**
 * 解析財政部官方每月 Email 寄送之消費發票 CSV 彙整檔 (支援 M 表頭與 D 明細)
 */
export const parseMofInvoiceCsv = (csvText: string): CloudInvoiceItem[] => {
  if (!csvText || !csvText.trim()) return [];

  // 1. 去除 UTF-8 BOM 與多餘頭尾空白
  const cleanText = csvText.replace(/^\uFEFF/, '').trim();
  const lines = cleanText.split(/\r?\n/);

  const invoiceMap = new Map<string, CloudInvoiceItem>();
  const invoiceOrder: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 解析 M 行 (發票主表頭)
    if (line.startsWith('M|')) {
      const parts = line.split('|');
      if (parts.length < 8) continue;

      const carrierName = (parts[1] || '').trim();
      const carrierNo = (parts[2] || '').trim();
      const rawDate = (parts[3] || '').trim();
      const sellerTaxId = (parts[4] || '').trim();
      const sellerName = (parts[5] || '').trim();
      const invoiceNumber = (parts[6] || '').trim().toUpperCase();
      const amount = Number((parts[7] || '').trim()) || 0;
      const status = (parts[8] || '').trim();

      // 跳過作廢發票或無號碼發票
      if (status.includes('作廢')) continue;
      if (!invoiceNumber || amount <= 0) continue;

      // 日期標準化：20260901 -> 2026-09-01
      let formattedDate = rawDate;
      if (/^\d{8}$/.test(rawDate)) {
        formattedDate = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
      } else if (rawDate.includes('/')) {
        formattedDate = rawDate.replace(/\//g, '-');
      }

      // 載具類別標籤推導
      let carrierType = '3J0002';
      if (carrierName.includes('悠遊')) carrierType = '1K0001';
      else if (carrierName.includes('一卡通')) carrierType = '1H0001';
      else if (carrierName.includes('信用卡')) carrierType = '2G0001';
      else if (carrierName.includes('跨境電商') || carrierName.includes('電子郵件')) carrierType = 'email';

      const invoiceItem: CloudInvoiceItem = {
        invoiceNumber,
        invoiceDate: formattedDate,
        sellerName,
        sellerTaxId: sellerTaxId || undefined,
        amount,
        carrierType,
        carrierName: carrierName || undefined,
        carrierNo,
        items: [],
      };

      invoiceMap.set(invoiceNumber, invoiceItem);
      invoiceOrder.push(invoiceNumber);
    } else if (line.startsWith('D|')) {
      // 解析 D 行 (商品細項明細)
      const parts = line.split('|');
      if (parts.length < 4) continue;

      const invoiceNumber = (parts[1] || '').trim().toUpperCase();
      const parsedSubtotal = parseFloat((parts[2] || '').trim());
      const subtotal = isNaN(parsedSubtotal) ? 0 : parsedSubtotal;
      const itemName = (parts[3] || '').trim();

      if (!invoiceNumber || !itemName) continue;

      const inv = invoiceMap.get(invoiceNumber);
      if (inv) {
        if (!inv.items) inv.items = [];
        inv.items.push({
          name: itemName,
          quantity: 1,
          unit_price: subtotal,
          amount: subtotal,
        });
      }
    }
  }

  return invoiceOrder.map(num => invoiceMap.get(num)!).filter(Boolean);
};

const normalizeMerchantKey = (raw?: string): string => {
  if (!raw) return '';
  return toHalfWidth(raw)
    .toLowerCase()
    .replace(/[\s·\-_.,()（）]/g, '');
};

const ECOMMERCE_TAX_IDS = new Set(['27365925', '16606102', '24941832', '91002999']);

/**
 * 判斷此筆交易的店家名稱是否應寫入「常用店家」歷史清單
 * 排除雲端發票匯入／補齊以及含公司登記長串字樣之名稱，避免污染手動記帳選單
 */
export const shouldRecordMerchantToHistory = (
  merchant: string | undefined,
  options?: {
    syncStatus?: Transaction['invoice_sync_status'];
    note?: string;
    skipRecordMerchant?: boolean;
  }
): boolean => {
  const trimmed = (merchant || '').trim();
  if (!trimmed) return false;
  if (options?.skipRecordMerchant) return false;
  if (options?.syncStatus === 'cloud_imported' || options?.syncStatus === 'matched_cloud') {
    return false;
  }
  if (options?.note) {
    const decoded = decodeInvoiceTag(options.note);
    if (decoded?.syncStatus === 'cloud_imported') {
      return false;
    }
  }
  if (/(股份有限公司|有限公司|分公司|營業所|第[一二三四五六七八九十百千0-9]+門市|分處|服務處)/.test(trimmed)) {
    return false;
  }
  return true;
};

const buildMerchantMatchKeys = (raw: string, sellerTaxId?: string): string[] => {
  return Array.from(
    new Set(
      [
        normalizeMerchantKey(raw),
        normalizeMerchantKey(cleanBusinessName(raw, sellerTaxId)),
      ].filter(Boolean)
    )
  );
};

const matchMerchantKeyLists = (keysA: string[], keysB: string[]): boolean => {
  if (keysA.length === 0 || keysB.length === 0) return false;
  return keysA.some(a =>
    keysB.some(
      b =>
        a === b ||
        (a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a)))
    )
  );
};

/**
 * 判斷兩個店家名稱是否指向同一店家或連鎖體系（含去贅字簡稱與雙向包含比對）
 * 例：「7-11」vs「統一超商」、「全聯」vs「全聯福利中心 成功店」→ true
 * 例：「繼光香香雞」vs「遠東百貨」→ false
 */
export const areInvoiceMerchantsEquivalent = (
  merchantA?: string,
  merchantB?: string,
  sellerTaxId?: string
): boolean => {
  const rawA = (merchantA || '').trim();
  const rawB = (merchantB || '').trim();
  if (!rawA || !rawB) return false;
  if (rawA === rawB) return true;

  const keysA = buildMerchantMatchKeys(rawA, sellerTaxId);
  const keysB = buildMerchantMatchKeys(rawB, sellerTaxId);
  return matchMerchantKeyLists(keysA, keysB);
};

export interface AppendInvoiceNoteOptions {
  existingMerchant?: string;
  invoiceSellerName?: string;
  sellerTaxId?: string;
}

/**
 * 補齊既有交易備註時，保留原有手寫備註並於換行後附加發票明細（具備防重複檢查）；
 * 若發票開立抬頭與原手記店名明顯不同（例如「繼光香香雞」vs「遠東百貨」），
 * 一併於明細後方簡短附記開立抬頭，方便日後對帳與尋找紙本發票。
 */
export const appendInvoiceItemsToNote = (
  existingNote: string | undefined,
  formattedItemsNote: string,
  options?: AppendInvoiceNoteOptions
): { nextNote?: string; changed: boolean } => {
  const cleanItems = (formattedItemsNote || '').trim();
  const rawIssuer = (options?.invoiceSellerName || '').trim();
  const cleanedIssuer = rawIssuer
    ? (cleanBusinessName(rawIssuer, options?.sellerTaxId) || rawIssuer).trim()
    : '';
  const shouldAttachIssuer = !!(
    options?.existingMerchant?.trim() &&
    cleanedIssuer &&
    !areInvoiceMerchantsEquivalent(options.existingMerchant, cleanedIssuer, options?.sellerTaxId)
  );

  const existingCleanNote = stripInvoiceTag(existingNote).trim();
  const normExistingKey = normalizeMerchantKey(existingCleanNote);
  const normIssuerKey = normalizeMerchantKey(cleanedIssuer);

  // 情境 1：無商品明細，但需附記不同開立抬頭
  if (!cleanItems) {
    if (!shouldAttachIssuer) return { changed: false };
    if (normIssuerKey && normExistingKey.includes(normIssuerKey)) {
      return { changed: false };
    }
    const issuerLine = `發票開立：${cleanedIssuer}`;
    if (!existingCleanNote) {
      return { nextNote: issuerLine, changed: true };
    }
    return {
      nextNote: `${existingCleanNote}\n${issuerLine}`,
      changed: true,
    };
  }

  const effectiveItems =
    shouldAttachIssuer &&
    normIssuerKey &&
    !normalizeMerchantKey(cleanItems).includes(normIssuerKey)
      ? `${cleanItems}（${cleanedIssuer}）`
      : cleanItems;

  if (!existingCleanNote) {
    return { nextNote: effectiveItems, changed: true };
  }

  const normalizeForDedup = (s: string) => s.replace(/\s+/g, ' ').trim();
  const normExisting = normalizeForDedup(existingCleanNote);
  const normEffectiveItems = normalizeForDedup(effectiveItems);
  const normEffectivePrefixed = normalizeForDedup(`發票明細：${effectiveItems}`);

  if (normExisting.includes(normEffectivePrefixed) || normExisting.includes(normEffectiveItems)) {
    return { changed: false };
  }

  const normItems = normalizeForDedup(cleanItems);
  const normPrefixed = normalizeForDedup(`發票明細：${cleanItems}`);
  if (normExisting.includes(normPrefixed) || normExisting.includes(normItems)) {
    if (shouldAttachIssuer && effectiveItems !== cleanItems && (!normIssuerKey || !normExistingKey.includes(normIssuerKey))) {
      return {
        nextNote: existingCleanNote.replace(cleanItems, effectiveItems),
        changed: true,
      };
    }
    return { changed: false };
  }

  return {
    nextNote: `${existingCleanNote}\n發票明細：${effectiveItems}`,
    changed: true,
  };
};

/**
 * 雲端新增交易 4 層本地支出分類推斷：
 * 1. 帳本歷史同店家交易自學習（優先採用非 cloud_imported 紀錄）
 * 2. 賣方 8 碼統編對照庫（綜合電商優先參考商品明細）
 * 3. 營業人名稱 + 商品明細關鍵字推斷
 * 4. 保底回退 defaultCategoryId
 */
export const inferCloudInvoiceCategoryId = (
  invoice: CloudInvoiceItem,
  existingTransactions: Transaction[],
  categories: Category[] = [],
  defaultCategoryId: string = '',
  fallbackCategoryName?: string
): string => {
  const expenseCategories = categories.filter(c => c.type === 'expense');
  if (expenseCategories.length === 0) return defaultCategoryId;

  const expenseCategoryIds = new Set(expenseCategories.map(c => c.id));
  const normalizeCatName = (s: string) => toHalfWidth(s).trim().toLowerCase();

  const resolveCategoryIdByName = (name?: string): string | undefined => {
    if (!name) return undefined;
    const target = normalizeCatName(name);
    if (!target) return undefined;

    const exact = expenseCategories.find(c => normalizeCatName(c.name) === target);
    if (exact) return exact.id;

    if (target.length >= 2) {
      const fuzzy = expenseCategories.find(c => {
        const cand = normalizeCatName(c.name);
        return cand.length >= 2 && (cand.includes(target) || target.includes(cand));
      });
      if (fuzzy) return fuzzy.id;
    }
    return undefined;
  };

  const itemsText = (invoice.items || [])
    .map(item => item.name)
    .filter(Boolean)
    .join(' ');
  const cleanedSeller = cleanBusinessName(invoice.sellerName || '');

  // 第 1 層：帳本歷史交易自學習
  const merchantKeys = Array.from(
    new Set(
      [normalizeMerchantKey(cleanedSeller), normalizeMerchantKey(invoice.sellerName)].filter(Boolean)
    )
  );

  if (merchantKeys.length > 0 && Array.isArray(existingTransactions) && existingTransactions.length > 0) {
    const pickBestFromPool = (pool: Transaction[]): string | undefined => {
      const stats = new Map<string, { count: number; latestMs: number }>();

      for (const tx of pool) {
        if (!tx || tx.type !== 'expense' || !tx.merchant || !tx.category_id) continue;
        if (!expenseCategoryIds.has(tx.category_id)) continue;

        const txKeys = [
          normalizeMerchantKey(tx.merchant),
          normalizeMerchantKey(cleanBusinessName(tx.merchant)),
        ].filter(Boolean);

        const matched = txKeys.some(txKey =>
          merchantKeys.some(
            mKey =>
              txKey === mKey ||
              (txKey.length >= 2 && mKey.length >= 2 && (txKey.includes(mKey) || mKey.includes(txKey)))
          )
        );
        if (!matched) continue;

        const ts = tx.transacted_at ? new Date(tx.transacted_at).getTime() : 0;
        const latestMs = Number.isFinite(ts) ? ts : 0;
        const prev = stats.get(tx.category_id) || { count: 0, latestMs: 0 };
        stats.set(tx.category_id, {
          count: prev.count + 1,
          latestMs: Math.max(prev.latestMs, latestMs),
        });
      }

      if (stats.size === 0) return undefined;

      let bestId: string | undefined;
      let bestCount = -1;
      let bestMs = -1;
      for (const [catId, info] of stats.entries()) {
        if (info.count > bestCount || (info.count === bestCount && info.latestMs > bestMs)) {
          bestId = catId;
          bestCount = info.count;
          bestMs = info.latestMs;
        }
      }
      return bestId;
    };

    const nonCloudPool = existingTransactions.filter(tx => tx.invoice_sync_status !== 'cloud_imported');
    const learnedFromManual = pickBestFromPool(nonCloudPool);
    if (learnedFromManual) return learnedFromManual;

    const learnedFromAll = pickBestFromPool(existingTransactions);
    if (learnedFromAll) return learnedFromAll;
  }

  // 第 2 層：賣方 8 碼統編對照庫
  const cleanTaxId = (invoice.sellerTaxId || '').trim();
  const taxMatch = cleanTaxId ? lookupMerchantByTaxId(cleanTaxId) : null;
  if (taxMatch?.defaultCategoryName) {
    if (ECOMMERCE_TAX_IDS.has(cleanTaxId) && itemsText) {
      const itemCatName = inferCategoryFromIndustry(undefined, undefined, itemsText);
      const itemCatId = resolveCategoryIdByName(itemCatName);
      if (itemCatId) return itemCatId;
    }
    const taxCatId = resolveCategoryIdByName(taxMatch.defaultCategoryName);
    if (taxCatId) return taxCatId;
  }

  // 第 3 層：營業人名稱 + 商品明細關鍵字推斷
  const inferredName = inferCategoryFromIndustry(
    undefined,
    `${invoice.sellerName || ''} ${cleanedSeller}`.trim(),
    itemsText
  );
  const inferredId = resolveCategoryIdByName(inferredName);
  if (inferredId) return inferredId;

  // 第 3.5 層：外部稅籍／行業名稱對應建議分類
  if (fallbackCategoryName) {
    const fallbackCatId = resolveCategoryIdByName(fallbackCategoryName);
    if (fallbackCatId) return fallbackCatId;
  }

  // 第 4 層：保底回退
  return defaultCategoryId;
};

/**
 * 供單張發票掃描與 AI 辨識共用的支出分類推斷入口（整合歷史自學習、統編庫與商品明細）
 */
export const inferScannedInvoiceCategoryId = (
  parsed: {
    merchantName?: string;
    sellerTaxId?: string;
    defaultCategoryName?: string;
    items?: { name: string; quantity?: number; unitPrice?: number; amount?: number }[];
    itemsNote?: string;
  },
  existingTransactions: Transaction[],
  categories: Category[] = []
): string | undefined => {
  const items: CloudInvoiceItem['items'] =
    parsed.items && parsed.items.length > 0
      ? parsed.items.map(i => ({
          name: i.name,
          quantity: i.quantity ?? 1,
          unit_price: i.unitPrice ?? i.amount ?? 0,
          amount: i.amount ?? 0,
        }))
      : parsed.itemsNote
      ? [{ name: parsed.itemsNote, quantity: 1, unit_price: 0, amount: 0 }]
      : undefined;

  const syntheticInvoice: CloudInvoiceItem = {
    invoiceNumber: '',
    invoiceDate: '',
    sellerName: parsed.merchantName || '',
    sellerTaxId: parsed.sellerTaxId,
    amount: 0,
    items,
  };

  const inferred = inferCloudInvoiceCategoryId(
    syntheticInvoice,
    existingTransactions,
    categories,
    '',
    parsed.defaultCategoryName
  );
  return inferred || undefined;
};

/**
 * 將雲端載具名稱正規化為精簡、統一的顯示標籤
 * （例：「手機條碼載具」統一顯示為「手機條碼」，「悠遊卡載具」統一顯示為「悠遊卡」）
 */
export const formatCloudCarrierDisplayLabel = (carrierName?: string): string => {
  const trimmed = (carrierName || '').trim();
  if (!trimmed) return '';
  if (trimmed === '手機條碼載具') return '手機條碼';
  if (trimmed === '悠遊卡載具') return '悠遊卡';
  return trimmed;
};

/**
 * 統一解析雲端發票來源載具名稱（「修改補齊」與「雲端新增」共用規則）：
 * 1. 優先顯示對應卡片／載具規則名稱
 * 2. 其次採用財政部 CSV 原始載具名稱並正規化（例：「手機條碼」、「跨境電商電子郵件載具」）
 * 3. 無名稱時依載具類型與條碼格式回退
 */
export const resolveCloudCarrierName = (
  inv: CloudInvoiceItem,
  matchedAcc?: PaymentAccount,
  effectiveAcc?: PaymentAccount,
  matchedCarrierRule?: CarrierRule
): string => {
  if (matchedAcc && isMobileBarcodeAccount(matchedAcc)) {
    return '手機條碼';
  }
  const mappedName = matchedAcc?.name || effectiveAcc?.name || matchedCarrierRule?.carrier_name;
  if (mappedName && mappedName.trim()) {
    return mappedName.trim();
  }
  const normalizedCsvName = formatCloudCarrierDisplayLabel(inv.carrierName);
  if (normalizedCsvName) {
    return normalizedCsvName;
  }
  if (inv.carrierType === '1K0001') return '悠遊卡';
  if (inv.carrierType === '1H0001') return '一卡通';
  if (inv.carrierNo?.trim().startsWith('/')) return '手機條碼';
  return '雲端載具';
};

/**
 * 執行雲端發票整批智慧同步處理
 */
export const processCloudInvoicesSync = (
  invoices: CloudInvoiceItem[],
  existingTransactions: Transaction[],
  accounts: PaymentAccount[],
  members: Profile[],
  defaultPayerId: string,
  ledgerId: string,
  defaultCategoryId: string,
  carrierRules: CarrierRule[] = [],
  categories: Category[] = []
): SyncProcessResult => {
  const updatedTransactions: SyncProcessResult['updatedTransactions'] = [];
  const newTransactions: SyncProcessResult['newTransactions'] = [];
  const alreadyMatchedTxIds = new Set<string>();
  const unregMap = new Map<string, { carrierNo: string; carrierName?: string; invoiceCount: number; totalAmount: number }>();

  const nowIso = new Date().toISOString();

  for (const inv of invoices) {
    const cleanedSellerName = cleanBusinessName(inv.sellerName || '') || (inv.sellerName || '').trim();

    // 1. 卡號比對：優先比對所有支付帳戶與載具卡（含悠遊卡、信用卡、網購會員載具 type === 'carrier'）
    const matchedAcc = findMatchingAccount(inv.carrierNo, inv.carrierType, accounts);

    // 2. 備援比對舊有載具分流字典（相容既有 CarrierRule）
    let matchedCarrierRule: CarrierRule | undefined;
    if (!matchedAcc && inv.carrierNo && carrierRules && carrierRules.length > 0) {
      const targetCarrierNo = normalizeCarrierCode(inv.carrierNo);
      const cleanInvNo = normalizeCardNumber(inv.carrierNo).toLowerCase();
      matchedCarrierRule = carrierRules.find(r => {
        const cleanRuleNo = normalizeCardNumber(r.carrier_no).toLowerCase();
        return (
          cleanRuleNo === cleanInvNo ||
          normalizeCarrierCode(r.carrier_no) === targetCarrierNo
        );
      });
    }

    // 若比對到網購載具卡 (type === 'carrier')，它代表純會員分流規則，不關聯為金融扣款帳戶
    const ruleDefaultAcc = matchedCarrierRule?.account_id
      ? accounts.find(a => a.id === matchedCarrierRule?.account_id)
      : undefined;
    const effectiveAcc = (matchedAcc && matchedAcc.type !== 'carrier') ? matchedAcc : ruleDefaultAcc;

    // 統計未綁定卡片帳戶且未建立分流規則之載具（包含尚未登記成員歸屬之手機條碼 /...）
    const trimmedCarrierNo = inv.carrierNo ? inv.carrierNo.trim() : '';
    if (!matchedAcc && !matchedCarrierRule && trimmedCarrierNo) {
      const isBarcode = isMobileBarcodeCode(trimmedCarrierNo);
      const unregKey = isBarcode ? normalizeMobileBarcode(trimmedCarrierNo) : normalizeCarrierCode(trimmedCarrierNo);
      const existing = unregMap.get(unregKey) || {
        carrierNo: isBarcode ? normalizeMobileBarcode(trimmedCarrierNo) : trimmedCarrierNo,
        carrierName:
          formatCloudCarrierDisplayLabel(inv.carrierName) ||
          (isBarcode
            ? '手機條碼'
            : inv.carrierType === '1K0001'
            ? '悠遊卡載具'
            : inv.carrierType === '1H0001'
            ? '一卡通載具'
            : inv.carrierType === '2G0001'
            ? '信用卡載具'
            : '未登記載具'),
        invoiceCount: 0,
        totalAmount: 0,
      };
      existing.invoiceCount += 1;
      existing.totalAmount += inv.amount;
      unregMap.set(unregKey, existing);
    }

    // 3. 在現有手動交易中尋找吻合項目
    const matchedTx = findMatchingTransaction(inv, existingTransactions, effectiveAcc, alreadyMatchedTxIds);

    if (matchedTx) {
      // 既有交易無條件自動補齊
      alreadyMatchedTxIds.add(matchedTx.id);

      const wasPreviouslySynced = !!(
        matchedTx.invoice_sync_status === 'cloud_imported' ||
        (normalizeInvoiceNumber(matchedTx.invoice_number) === normalizeInvoiceNumber(inv.invoiceNumber) &&
          (matchedTx.cloud_synced_at || matchedTx.invoice_sync_status === 'matched_cloud'))
      );

      const hasMerchantFill = !matchedTx.merchant && Boolean(cleanedSellerName);
      const hasAccountFill = !matchedTx.account_id && Boolean(effectiveAcc);
      const formattedItemsNote = formatCloudInvoiceItemsToNote(inv.items);
      const appendedNote = appendInvoiceItemsToNote(matchedTx.note, formattedItemsNote, {
        existingMerchant: matchedTx.merchant,
        invoiceSellerName: inv.sellerName,
        sellerTaxId: inv.sellerTaxId,
      });
      const hasNoteFill = appendedNote.changed && Boolean(appendedNote.nextNote);
      const hasSubstantiveBackfill = hasMerchantFill || hasAccountFill || hasNoteFill;
      const isAlreadySynced = wasPreviouslySynced && !hasSubstantiveBackfill;

      const updates: Partial<Transaction> = {
        invoice_number: inv.invoiceNumber,
        invoice_random_code: inv.randomCode || matchedTx.invoice_random_code,
        invoice_sync_status: matchedTx.invoice_sync_status === 'cloud_imported' ? 'cloud_imported' : 'matched_cloud',
        cloud_synced_at: !isAlreadySynced ? nowIso : (matchedTx.cloud_synced_at || nowIso),
        ...(!isAlreadySynced ? { cloud_reviewed_at: '' } : {}),
        cloud_carrier_name: resolveCloudCarrierName(inv, matchedAcc, effectiveAcc, matchedCarrierRule),
        invoice_items: inv.items && inv.items.length > 0 ? inv.items : matchedTx.invoice_items,
      };

      const changedFields: string[] = [];
      if (normalizeInvoiceNumber(matchedTx.invoice_number) !== normalizeInvoiceNumber(inv.invoiceNumber)) {
        changedFields.push('發票號碼');
      }

      // 若手動記帳未填店家名稱，以去贅字後之發票營業人名稱補齊
      if (hasMerchantFill) {
        updates.merchant = cleanedSellerName;
        changedFields.push('店家名稱');
      }

      // 若原交易未設定帳戶且已比對到卡片，自動關聯帳戶
      if (hasAccountFill && effectiveAcc) {
        updates.account_id = effectiveAcc.id;
        changedFields.push('扣款卡片');
      }

      if (hasNoteFill && appendedNote.nextNote) {
        updates.note = appendedNote.nextNote;
        changedFields.push('品項備註');
      }

      if (changedFields.length === 0 && !isAlreadySynced) {
        changedFields.push('雲端同步狀態');
      }

      updatedTransactions.push({
        transactionId: matchedTx.id,
        original: matchedTx,
        updates,
        invoice: inv,
        matchedAccount: effectiveAcc,
        isAlreadySynced,
        changedFields,
      });
    } else {
      // 全新發票：優先依真卡持卡人，次依載具分流規則歸屬人，否則歸預設成員
      const targetPayerId =
        matchedAcc?.user_id || matchedCarrierRule?.user_id || defaultPayerId;

      const formattedItemsNote = formatCloudInvoiceItemsToNote(inv.items);
      const inferredCategoryId = inferCloudInvoiceCategoryId(
        inv,
        existingTransactions,
        categories,
        defaultCategoryId
      );

      const newTxData: Omit<Transaction, 'id' | 'created_at'> = {
        ledger_id: ledgerId,
        creator_id: defaultPayerId,
        category_id: inferredCategoryId,
        amount: inv.amount,
        type: 'expense',
        paid_by: targetPayerId,
        transacted_at: buildLocalCloudInvoiceTransactedAtIso(inv.invoiceDate, inv.invoiceTime),
        merchant: cleanedSellerName,
        payment_method:
          effectiveAcc?.type === 'credit_card'
            ? 'credit_card'
            : effectiveAcc?.type === 'stored_value'
            ? 'stored_value'
            : inv.carrierType === '2G0001'
            ? 'credit_card'
            : inv.carrierType === '1K0001' || inv.carrierType === '1H0001'
            ? 'stored_value'
            : 'cash',
        account_id: effectiveAcc?.id,
        note: formattedItemsNote,
        invoice_number: inv.invoiceNumber,
        invoice_random_code: inv.randomCode,
        invoice_sync_status: 'cloud_imported',
        cloud_synced_at: nowIso,
        cloud_carrier_name: resolveCloudCarrierName(inv, matchedAcc, effectiveAcc, matchedCarrierRule),
        invoice_items: inv.items,
        is_settled: false,
      };

      newTransactions.push({
        data: newTxData,
        invoice: inv,
        matchedAccount: effectiveAcc,
      });
    }
  }

  const totalAmount = invoices.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
  const actualUpdatedCount = updatedTransactions.filter(t => !t.isAlreadySynced).length;
  const alreadySyncedCount = updatedTransactions.filter(t => t.isAlreadySynced).length;

  return {
    updatedTransactions,
    newTransactions,
    unregisteredCarriers: Array.from(unregMap.values()),
    stats: {
      totalInvoices: invoices.length,
      updatedCount: actualUpdatedCount,
      alreadySyncedCount,
      newCount: newTransactions.length,
      totalAmount,
    },
  };
};

/**
 * 產生逼真的模擬雲端發票資料（自動取自當前帳本之真實卡號與成員）
 */
export const generateMockCloudInvoices = (
  accounts: PaymentAccount[] = [],
  todayYmd?: string
): CloudInvoiceItem[] => {
  const baseDate = todayYmd || extractLocalYmdFromIso(new Date().toISOString());
  const invoices: CloudInvoiceItem[] = [];

  // 尋找悠遊卡
  const easyCard = accounts.find(a => a.type === 'stored_value' || a.name.includes('悠遊') || a.name.includes('市民'));
  // 尋找信用卡
  const creditCard = accounts.find(a => a.type === 'credit_card');

  // 發票 1：超商早餐（使用悠遊卡）
  const easyCardNo = easyCard?.card_number || '1000419002328227';
  invoices.push({
    invoiceNumber: 'EF-21608064',
    invoiceDate: baseDate,
    invoiceTime: '08:25:10',
    sellerName: '全家便利商店 忠孝店',
    sellerTaxId: '23060248',
    amount: 45,
    carrierType: '1K0001',
    carrierNo: easyCardNo,
    randomCode: '8821',
    items: [
      { name: '大杯拿鐵 (熱)', quantity: 1, unit_price: 45, amount: 45 },
    ],
  });

  // 發票 2：全聯採買食材（使用信用卡或手機條碼）
  const ccTail = creditCard?.last_four_digits || '8829';
  invoices.push({
    invoiceNumber: 'EF-59301284',
    invoiceDate: baseDate,
    invoiceTime: '17:40:22',
    sellerName: '全聯福利中心 成功店',
    sellerTaxId: '16740494',
    amount: 350,
    carrierType: '2G0001',
    carrierNo: `4147-****-****-${ccTail}`,
    randomCode: '4392',
    items: [
      { name: '鮮乳 (全脂) 936ml', quantity: 1, unit_price: 92, amount: 92 },
      { name: '洗選紅蛋 10入', quantity: 1, unit_price: 68, amount: 68 },
      { name: '有機履歷高麗菜', quantity: 1, unit_price: 55, amount: 55 },
      { name: '冷藏去骨雞腿排', quantity: 1, unit_price: 135, amount: 135 },
    ],
  });

  // 發票 3：台灣中油加油（使用悠遊卡或信用卡）
  invoices.push({
    invoiceNumber: 'EF-88129033',
    invoiceDate: baseDate,
    invoiceTime: '12:15:05',
    sellerName: '台灣中油 內湖加油站',
    sellerTaxId: '03795505',
    amount: 150,
    carrierType: '1K0001',
    carrierNo: easyCardNo,
    randomCode: '1092',
    items: [
      { name: '95無鉛汽油', quantity: 5.1, unit_price: 29.4, amount: 150 },
    ],
  });

  return invoices;
};

/**
 * 彙整近期由雲端發票「修改補齊 (matched_cloud)」或「雲端新增 (cloud_imported)」的交易清單，
 * 支援跨月份集中檢視、時間區間過濾與異動類型篩選。
 */
export const getRecentCloudSyncedTransactions = (
  transactions: Transaction[],
  options?: {
    withinHours?: number;
    filterType?: CloudSyncChangeFilter;
    onlyUnreviewed?: boolean;
    nowMs?: number;
  }
): CloudSyncedTransactionSummary[] => {
  if (!Array.isArray(transactions) || transactions.length === 0) return [];

  const withinHours = options?.withinHours;
  const filterType = options?.filterType || 'all';
  const onlyUnreviewed = Boolean(options?.onlyUnreviewed);
  const nowMs = options?.nowMs ?? Date.now();
  const maxAgeMs = withinHours !== undefined && withinHours > 0 ? withinHours * 3600000 : undefined;

  const items: CloudSyncedTransactionSummary[] = [];

  for (const tx of transactions) {
    if (!tx || tx.type === 'memo') continue;
    const syncStatus = tx.invoice_sync_status;
    if (syncStatus !== 'matched_cloud' && syncStatus !== 'cloud_imported') continue;
    if (filterType !== 'all' && syncStatus !== filterType) continue;
    if (onlyUnreviewed && tx.cloud_reviewed_at) continue;

    const syncedAt = tx.cloud_synced_at || tx.updated_at || tx.created_at || '';
    const parsedMs = syncedAt ? new Date(syncedAt).getTime() : NaN;
    const syncedAtMs = Number.isFinite(parsedMs) ? parsedMs : 0;

    if (maxAgeMs !== undefined) {
      if (!tx.cloud_synced_at || !Number.isFinite(parsedMs)) continue;
      const ageMs = nowMs - parsedMs;
      if (ageMs < 0 ? Math.abs(ageMs) > 60000 : ageMs > maxAgeMs) continue;
    }

    items.push({
      transaction: tx,
      syncType: syncStatus,
      syncedAt,
      syncedAtMs,
      carrierName: tx.cloud_carrier_name,
      reviewedAt: tx.cloud_reviewed_at,
      isUnreviewed: !tx.cloud_reviewed_at,
    });
  }

  items.sort((a, b) => {
    if (b.syncedAtMs !== a.syncedAtMs) return b.syncedAtMs - a.syncedAtMs;
    const txTimeA = a.transaction.transacted_at ? new Date(a.transaction.transacted_at).getTime() : 0;
    const txTimeB = b.transaction.transacted_at ? new Date(b.transaction.transacted_at).getTime() : 0;
    return txTimeB - txTimeA;
  });

  return items;
};

/**
 * 判斷單筆交易是否屬於「近 14 天內同步且尚未核對之雲端發票」，
 * 供待核對清單與明細卡片右下角 ✨ 提示共用單一判斷基準。
 */
export const isPendingCloudReviewTransaction = (
  tx:
    | Pick<Transaction, 'type' | 'invoice_sync_status' | 'cloud_synced_at' | 'cloud_reviewed_at'>
    | null
    | undefined,
  nowMs: number = Date.now()
): boolean => {
  if (!tx || tx.type === 'memo') return false;
  if (tx.invoice_sync_status !== 'matched_cloud' && tx.invoice_sync_status !== 'cloud_imported') {
    return false;
  }
  if (tx.cloud_reviewed_at) return false;
  if (!tx.cloud_synced_at) return false;
  const syncedMs = new Date(tx.cloud_synced_at).getTime();
  if (!Number.isFinite(syncedMs)) return false;
  const ageMs = nowMs - syncedMs;
  const maxAgeMs = CLOUD_REVIEW_WINDOW_HOURS * 3600000;
  return ageMs < 0 ? Math.abs(ageMs) <= 60000 : ageMs <= maxAgeMs;
};

/**
 * 判斷目前成員是否有權限核對指定的雲端同步交易：
 * 該筆交易的付款人本人，或帳本管理員（Owner / Admin / 建立者）皆可核對。
 */
export const canReviewCloudInvoiceTransaction = (
  tx: Pick<Transaction, 'paid_by'> | null | undefined,
  currentUser: { id?: string; role?: string } | null | undefined,
  currentLedger?: { created_by?: string } | null,
  isAdminMode?: boolean
): boolean => {
  if (!tx || !currentUser?.id) return false;
  if (tx.paid_by === currentUser.id) return true;
  if (isAdminMode) return true;
  if (currentUser.role === 'owner' || currentUser.role === 'admin') return true;
  if (currentLedger?.created_by && currentLedger.created_by === currentUser.id) return true;
  return false;
};

/**
 * 判斷目前操作模式（日常模式 vs 管理員模式）是否允許修改／補齊／合併指定交易：
 * - 管理員模式下可跨成員操作所有帳目
 * - 日常模式下僅本人（付款人本人或代記帳人）可操作，避免在「唯讀模式」中出現跨成員編輯按鈕
 */
export const canModifyTransactionInCurrentMode = (
  tx: Pick<Transaction, 'paid_by' | 'creator_id'> | null | undefined,
  currentUser: { id?: string; display_name?: string } | null | undefined,
  inAdminMode: boolean,
  resolvedPayer?: { id?: string; display_name?: string } | null
): boolean => {
  if (!tx || !currentUser?.id) return false;
  if (inAdminMode) return true;
  const payerId = resolvedPayer?.id || tx.paid_by;
  if (payerId === currentUser.id) return true;
  if (
    resolvedPayer?.display_name &&
    currentUser.display_name &&
    resolvedPayer.display_name === currentUser.display_name
  ) {
    return true;
  }
  if (tx.creator_id && tx.creator_id === currentUser.id) return true;
  return false;
};

/**
 * 判斷目前操作模式（日常模式 vs 管理員模式）是否允許對一組疑似重複配對執行合併（方向 B）：
 * - 管理員模式下可處理全家所有重複組
 * - 日常模式下僅保留「兩筆皆屬本人／代記帳人、可立即合併」之配對，避免干擾其他成員
 */
export const canMergeDuplicatePairInCurrentMode = (
  pair: { manualTx: Pick<Transaction, 'paid_by' | 'creator_id'>; invoiceTx: Pick<Transaction, 'paid_by' | 'creator_id'> },
  currentUser: { id?: string; display_name?: string } | null | undefined,
  inAdminMode: boolean,
  resolvePayer?: (userId?: string) => { id?: string; display_name?: string } | null | undefined
): boolean => {
  return (
    canModifyTransactionInCurrentMode(
      pair.manualTx,
      currentUser,
      inAdminMode,
      resolvePayer ? resolvePayer(pair.manualTx.paid_by) : undefined
    ) &&
    canModifyTransactionInCurrentMode(
      pair.invoiceTx,
      currentUser,
      inAdminMode,
      resolvePayer ? resolvePayer(pair.invoiceTx.paid_by) : undefined
    )
  );
};

/**
 * 判斷目前操作模式（日常模式 vs 管理員模式）是否應於重複整理清單中顯示該組（方案 C）：
 * - 管理員模式下顯示全家所有重複組
 * - 日常模式下顯示「與本人相關」的所有組別（兩筆皆屬本人，或跨成員但自己為其中一方），避免遺漏跨成員重複
 */
export const shouldShowDuplicatePairInCurrentMode = (
  pair: { manualTx: Pick<Transaction, 'paid_by' | 'creator_id'>; invoiceTx: Pick<Transaction, 'paid_by' | 'creator_id'> },
  currentUser: { id?: string; display_name?: string } | null | undefined,
  inAdminMode: boolean,
  resolvePayer?: (userId?: string) => { id?: string; display_name?: string } | null | undefined
): boolean => {
  if (inAdminMode) return true;
  return (
    canModifyTransactionInCurrentMode(
      pair.manualTx,
      currentUser,
      false,
      resolvePayer ? resolvePayer(pair.manualTx.paid_by) : undefined
    ) ||
    canModifyTransactionInCurrentMode(
      pair.invoiceTx,
      currentUser,
      false,
      resolvePayer ? resolvePayer(pair.invoiceTx.paid_by) : undefined
    )
  );
};

/**
 * 判斷疑似重複消費配對是否與篩選列指定成員相關（組內任一方交易屬於該成員即保留）
 */
export const matchesDuplicatePairMemberFilter = (
  pair: { manualTx: Transaction; invoiceTx: Transaction },
  matchesMember: (tx: Transaction) => boolean
): boolean => {
  return matchesMember(pair.manualTx) || matchesMember(pair.invoiceTx);
};

/**
 * 判斷疑似重複消費配對是否符合月份篩選條件（按組保留成對：組內任一筆落在目標月份即保留整組，防止跨月配對被切一半）
 */
export const matchesDuplicatePairMonthFilter = (
  pair: { manualTx: Pick<Transaction, 'transacted_at'>; invoiceTx: Pick<Transaction, 'transacted_at'> },
  filterMonth: string
): boolean => {
  if (!filterMonth || filterMonth === 'all') return true;
  const matchesTxMonth = (transactedAt?: string): boolean => {
    if (!transactedAt) return false;
    const d = new Date(transactedAt);
    if (isNaN(d.getTime())) return false;
    if (/^\d{4}$/.test(filterMonth)) {
      return d.getFullYear() === parseInt(filterMonth, 10);
    }
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    return ym === filterMonth;
  };
  return matchesTxMonth(pair.manualTx.transacted_at) || matchesTxMonth(pair.invoiceTx.transacted_at);
};

/**
 * 從帳本交易的發票隱藏標籤（與記憶體欄位）彙整全家跨裝置同步之「已確認不是同一筆」配對鍵值清單
 */
export const extractCloudDismissedDuplicatePairKeys = (transactions: Transaction[]): string[] => {
  if (!Array.isArray(transactions) || transactions.length === 0) return [];
  const keySet = new Set<string>();
  for (const tx of transactions) {
    if (!tx || !tx.id) continue;
    const tagIds = tx.note ? decodeInvoiceTag(tx.note)?.dismissedDupIds : undefined;
    const memIds = tx.invoice_dismissed_dup_ids;
    const allIds =
      memIds && memIds.length > 0
        ? memIds
        : tagIds;
    if (!allIds || allIds.length === 0) continue;
    for (const otherId of allIds) {
      if (otherId && otherId !== tx.id) {
        keySet.add(buildDuplicatePairKey(tx.id, otherId));
      }
    }
  }
  return Array.from(keySet);
};

/**
 * 合併雲端同步與本機暫存之「已忽略重複配對」鍵值清單（聯集去重）
 */
export const mergeDismissedDuplicatePairKeys = (
  cloudKeys: string[] = [],
  localKeys: string[] = []
): string[] => {
  if (cloudKeys.length === 0 && localKeys.length === 0) return [];
  return Array.from(new Set([...cloudKeys, ...localKeys].filter(Boolean)));
};

/**
 * 取得近 14 天內同步且尚未核對的雲端發票清單
 */
export const getPendingCloudReviewTransactions = (
  transactions: Transaction[],
  options?: {
    filterType?: CloudSyncChangeFilter;
    nowMs?: number;
  }
): CloudSyncedTransactionSummary[] => {
  return getRecentCloudSyncedTransactions(transactions, {
    withinHours: CLOUD_REVIEW_WINDOW_HOURS,
    onlyUnreviewed: true,
    filterType: options?.filterType,
    nowMs: options?.nowMs,
  });
};

/**
 * 針對「雲端新增 (cloud_imported)」交易，偵測前後 ±7 天內是否有同金額且未綁定其他發票的既有手動支出，
 * 協助核對是否因日期差異或不同簡稱而重複新增。
 */
export const findPotentialDuplicateManualTransaction = (
  cloudTx: Transaction,
  allTransactions: Transaction[]
): Transaction | undefined => {
  if (!cloudTx || cloudTx.invoice_sync_status !== 'cloud_imported') return undefined;
  const targetAmt = Math.round(Number(cloudTx.amount) || 0);
  if (targetAmt <= 0) return undefined;

  const cloudYmd = extractLocalYmdFromIso(cloudTx.transacted_at);
  const cloudMs = parseLocalYmdToNoonMs(cloudYmd);
  if (isNaN(cloudMs)) return undefined;

  const normCloudInv = normalizeInvoiceNumber(cloudTx.invoice_number);
  let bestCandidate: Transaction | undefined;
  let bestScore = Infinity;

  for (const other of allTransactions) {
    if (!other || other.id === cloudTx.id || other.type !== 'expense') continue;
    if (other.invoice_sync_status === 'cloud_imported') continue;
    if (Math.round(Number(other.amount) || 0) !== targetAmt) continue;

    const normOtherInv = normalizeInvoiceNumber(other.invoice_number);
    if (normOtherInv && (!normCloudInv || normOtherInv !== normCloudInv)) {
      continue;
    }

    const otherYmd = extractLocalYmdFromIso(other.transacted_at);
    const otherMs = parseLocalYmdToNoonMs(otherYmd);
    if (isNaN(otherMs)) continue;

    const diffDays = Math.abs(Math.round((cloudMs - otherMs) / (1000 * 60 * 60 * 24)));
    if (diffDays > 7) continue;

    // 距離天數越近越優先；同天數時優先同付款成員
    const payerPenalty = other.paid_by === cloudTx.paid_by ? 0 : 0.5;
    const rankScore = diffDays + payerPenalty;
    if (rankScore < bestScore) {
      bestScore = rankScore;
      bestCandidate = other;
    }
  }

  return bestCandidate;
};

export interface PendingSyncPreviewItem {
  kind: 'updated' | 'new';
  invoice: CloudInvoiceItem;
  displayMerchant: string;
  categoryId?: string;
  changedFields?: string[];
  payerId?: string;
}

/**
 * 篩選匯入前預覽清單：僅列出「本次實際會補齊或新增」的發票項目，排除已同步略過紀錄
 */
export const getPendingSyncPreviewItems = (
  syncResult: SyncProcessResult | null | undefined,
  limit: number = 4
): { items: PendingSyncPreviewItem[]; totalPendingCount: number } => {
  if (!syncResult) {
    return { items: [], totalPendingCount: 0 };
  }

  const pendingUpdated: PendingSyncPreviewItem[] = syncResult.updatedTransactions
    .filter(item => !item.isAlreadySynced)
    .map(item => ({
      kind: 'updated',
      invoice: item.invoice,
      displayMerchant:
        item.updates.merchant ||
        item.original.merchant ||
        item.invoice.sellerName ||
        '商店',
      changedFields: item.changedFields,
      payerId: item.original.paid_by,
    }));

  const pendingNew: PendingSyncPreviewItem[] = syncResult.newTransactions.map(item => ({
    kind: 'new',
    invoice: item.invoice,
    displayMerchant: item.data.merchant || item.invoice.sellerName || '商店',
    categoryId: item.data.category_id,
    payerId: item.data.paid_by,
  }));

  const allPending = [...pendingUpdated, ...pendingNew];
  return {
    items: limit > 0 ? allPending.slice(0, limit) : allPending,
    totalPendingCount: allPending.length,
  };
};

/**
 * 將「疑似重複的雲端新增交易」官方發票資訊安全合併回「原本的手動記帳」：
 * 完整保留手動記帳之分類、付款方式、帳戶、金額、付款人與個人手寫備註（僅在原店名為空時補齊店家）
 */
export const buildMergeDuplicateCloudInvoiceUpdates = (
  cloudTx: Transaction,
  manualTx: Transaction,
  nowIso: string = new Date().toISOString()
): Partial<Transaction> => {
  const carrierLabel =
    formatCloudCarrierDisplayLabel(cloudTx.cloud_carrier_name) ||
    formatCloudCarrierDisplayLabel(manualTx.cloud_carrier_name) ||
    undefined;

  const updates: Partial<Transaction> = {
    invoice_number: cloudTx.invoice_number || manualTx.invoice_number,
    invoice_random_code: cloudTx.invoice_random_code || manualTx.invoice_random_code,
    invoice_period: cloudTx.invoice_period || manualTx.invoice_period,
    invoice_status: cloudTx.invoice_status || manualTx.invoice_status,
    invoice_prize_amount: cloudTx.invoice_prize_amount ?? manualTx.invoice_prize_amount,
    invoice_prize_name: cloudTx.invoice_prize_name || manualTx.invoice_prize_name,
    invoice_sync_status: 'matched_cloud',
    cloud_synced_at: cloudTx.cloud_synced_at || nowIso,
    cloud_carrier_name: carrierLabel,
    cloud_reviewed_at: nowIso,
    invoice_items:
      cloudTx.invoice_items && cloudTx.invoice_items.length > 0
        ? cloudTx.invoice_items
        : manualTx.invoice_items,
  };

  if (!manualTx.merchant?.trim() && cloudTx.merchant?.trim()) {
    updates.merchant = cloudTx.merchant.trim();
  }

  const cloudItemsNote =
    formatCloudInvoiceItemsToNote(cloudTx.invoice_items) || stripInvoiceTag(cloudTx.note);
  const cleanManualNote = stripInvoiceTag(manualTx.note);
  const appended = appendInvoiceItemsToNote(cleanManualNote, cloudItemsNote, {
    existingMerchant: manualTx.merchant,
    invoiceSellerName: cloudTx.merchant,
  });
  if (appended.changed && appended.nextNote !== undefined) {
    updates.note = appended.nextNote;
  }

  return updates;
};

export interface PaperInvoiceBackfillCandidate {
  transaction: Transaction;
  diffDays: number;
  isSameDay: boolean;
  isMerchantMatch: boolean;
  score: number;
}

/**
 * 掃描／辨識紙本發票時，事前偵測 ±7 天內同金額且尚未綁定發票的既有支出（支援跨店家／跨成員）
 */
export const findManualBackfillCandidatesForPaperInvoice = (
  params: {
    amount?: number;
    invoiceDate?: string;
    invoiceNumber?: string;
    sellerName?: string;
    sellerTaxId?: string;
    itemsNote?: string;
    payerId?: string;
  },
  allTransactions: Transaction[],
  options?: {
    maxDayDiff?: number;
    limit?: number;
    excludeTxId?: string;
  }
): PaperInvoiceBackfillCandidate[] => {
  const targetAmt = Math.round(Number(params.amount) || 0);
  if (targetAmt <= 0 || !Array.isArray(allTransactions) || allTransactions.length === 0) {
    return [];
  }

  const maxDayDiff = options?.maxDayDiff ?? 7;
  const limit = options?.limit ?? 3;
  const targetYmd =
    extractLocalYmdFromIso(params.invoiceDate) ||
    extractLocalYmdFromIso(new Date().toISOString());
  const targetMs = parseLocalYmdToNoonMs(targetYmd);
  if (isNaN(targetMs)) return [];

  const invTerms = [
    params.sellerName ? normalizeMerchantKey(params.sellerName) : '',
    params.sellerName
      ? normalizeMerchantKey(cleanBusinessName(params.sellerName, params.sellerTaxId))
      : '',
    ...(params.itemsNote || '')
      .split(/[\s,，、。;；:：/／()（）\[\]【】\-_$＄xX]+/)
      .map(t => normalizeMerchantKey(t)),
  ].filter(t => t.length >= 2 && !/^\d+$/.test(t));

  const candidates: PaperInvoiceBackfillCandidate[] = [];

  for (const tx of allTransactions) {
    if (!tx || tx.type !== 'expense') continue;
    if (options?.excludeTxId && tx.id === options.excludeTxId) continue;
    if (tx.invoice_number && tx.invoice_number.trim()) continue;
    if (Math.round(Number(tx.amount) || 0) !== targetAmt) continue;

    const txYmd = extractLocalYmdFromIso(tx.transacted_at);
    const txMs = parseLocalYmdToNoonMs(txYmd);
    if (isNaN(txMs)) continue;

    const diffDays = Math.abs(Math.round((targetMs - txMs) / (1000 * 60 * 60 * 24)));
    if (diffDays > maxDayDiff) continue;

    const isMerchantMatch = areInvoiceMerchantsEquivalent(
      tx.merchant,
      params.sellerName,
      params.sellerTaxId
    );

    const cleanTxNote = stripInvoiceTag(tx.note).trim();
    let isNoteHintMatch = false;
    if (cleanTxNote && invTerms.length > 0) {
      const normFull = normalizeMerchantKey(cleanTxNote);
      const noteTokens = cleanTxNote
        .split(/[\s,，、。;；:：/／()（）\[\]【】\-_]+/)
        .map(t => normalizeMerchantKey(t))
        .filter(t => t.length >= 2 && !/^\d+$/.test(t));
      isNoteHintMatch =
        noteTokens.some(nt => invTerms.some(term => term.includes(nt) || nt.includes(term))) ||
        invTerms.some(term => normFull.includes(term));
    }

    let score = diffDays === 0 ? 50 : diffDays === 1 ? 36 : diffDays <= 3 ? 20 : 8;
    if (isMerchantMatch) score += 30;
    if (isNoteHintMatch) score += 15;
    if (params.payerId && tx.paid_by === params.payerId) score += 6;

    candidates.push({
      transaction: tx,
      diffDays,
      isSameDay: diffDays === 0,
      isMerchantMatch,
      score,
    });
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.diffDays !== b.diffDays) return a.diffDays - b.diffDays;
    const timeA = a.transaction.transacted_at ? new Date(a.transaction.transacted_at).getTime() : 0;
    const timeB = b.transaction.transacted_at ? new Date(b.transaction.transacted_at).getTime() : 0;
    return timeB - timeA;
  });

  return limit > 0 ? candidates.slice(0, limit) : candidates;
};

/**
 * 建構將紙本發票補齊至既有手動交易的更新欄位（完整保留原店家、分類、付款人、帳戶與金額）
 */
export const buildPaperInvoiceBackfillUpdates = (
  parsed: {
    invoiceNumber?: string;
    randomCode?: string;
    periodKey?: string;
    sellerName?: string;
    sellerTaxId?: string;
    items?: { name: string; quantity?: number; unitPrice?: number; unit_price?: number; amount?: number }[];
    itemsNote?: string;
    imageUrl?: string;
  },
  targetManualTx: Transaction
): Partial<Transaction> => {
  const normalizedItems =
    parsed.items && parsed.items.length > 0
      ? parsed.items.map(item => ({
          name: item.name,
          quantity: item.quantity ?? 1,
          unit_price: item.unit_price ?? item.unitPrice ?? item.amount ?? 0,
          amount: item.amount ?? 0,
        }))
      : undefined;

  const formattedNum = parsed.invoiceNumber?.trim()
    ? formatInvoiceNumber(parsed.invoiceNumber.trim())
    : targetManualTx.invoice_number;

  const updates: Partial<Transaction> = {
    invoice_number: formattedNum,
    invoice_random_code: parsed.randomCode?.trim() || targetManualTx.invoice_random_code,
    invoice_period: parsed.periodKey || targetManualTx.invoice_period,
    invoice_items:
      normalizedItems && normalizedItems.length > 0
        ? normalizedItems
        : targetManualTx.invoice_items,
  };

  if (!targetManualTx.merchant?.trim() && parsed.sellerName?.trim()) {
    updates.merchant =
      cleanBusinessName(parsed.sellerName.trim(), parsed.sellerTaxId) ||
      parsed.sellerName.trim();
  }

  if (!targetManualTx.image_url?.trim() && parsed.imageUrl?.trim()) {
    updates.image_url = parsed.imageUrl.trim();
  }

  const rawItemsNote =
    (parsed.itemsNote || '').trim() || formatCloudInvoiceItemsToNote(normalizedItems);
  const appended = appendInvoiceItemsToNote(targetManualTx.note, rawItemsNote, {
    existingMerchant: targetManualTx.merchant,
    invoiceSellerName: parsed.sellerName,
    sellerTaxId: parsed.sellerTaxId,
  });
  if (appended.changed && appended.nextNote !== undefined) {
    updates.note = appended.nextNote;
  }

  return updates;
};

export const DUPLICATE_SCAN_DEFAULT_DAYS = 60;
export const DUPLICATE_DIFF_MERCHANT_MAX_DAYS = 1;

const isWithinDuplicateDayWindow = (
  merchantA: string | undefined,
  merchantB: string | undefined,
  diffDays: number,
  maxDayDiff: number,
  diffMerchantMaxDayDiff: number,
  precomputedMerchantMatch?: boolean
): { allowed: boolean; isMerchantMatch: boolean } => {
  const isMerchantMatch =
    precomputedMerchantMatch !== undefined
      ? precomputedMerchantMatch
      : areInvoiceMerchantsEquivalent(merchantA, merchantB);
  const hasBothMerchants = Boolean(merchantA?.trim() && merchantB?.trim());
  const effectiveMaxDays =
    hasBothMerchants && !isMerchantMatch
      ? Math.min(maxDayDiff, diffMerchantMaxDayDiff)
      : maxDayDiff;
  return {
    allowed: diffDays <= effectiveMaxDays,
    isMerchantMatch,
  };
};

/**
 * 產生兩筆交易無方向性的穩定配對鍵值（供忽略清單儲存與跨畫面比對）
 */
export const buildDuplicatePairKey = (txIdA: string, txIdB: string): string => {
  return [String(txIdA || '').trim(), String(txIdB || '').trim()].sort().join('|');
};

const toIgnoredPairSet = (ignoredPairKeys?: Set<string> | string[]): Set<string> | null => {
  if (!ignoredPairKeys) return null;
  if (ignoredPairKeys instanceof Set) return ignoredPairKeys.size > 0 ? ignoredPairKeys : null;
  if (Array.isArray(ignoredPairKeys) && ignoredPairKeys.length > 0) {
    return new Set(ignoredPairKeys);
  }
  return null;
};

export interface DuplicateInvoicePairMatch {
  partner: Transaction;
  invoiceTx: Transaction;
  manualTx: Transaction;
  direction: 'current_has_invoice' | 'partner_has_invoice';
  diffDays: number;
}

/**
 * 編輯頁雙向疑似重複偵測：
 * - 開啟「有發票」交易時，尋找相近天數內同金額「無發票」舊帳
 * - 開啟「無發票」交易時，尋找相近天數內同金額「有發票」記帳
 * - 同店家／未填店家維持 ±7 天，不同店家收緊為 ±1 天防隔週誤判
 */
export const findPotentialDuplicatePairForTransaction = (
  tx: Transaction | null | undefined,
  allTransactions: Transaction[],
  options?: { maxDayDiff?: number; differentMerchantMaxDayDiff?: number; ignoredPairKeys?: Set<string> | string[] }
): DuplicateInvoicePairMatch | undefined => {
  if (!tx || tx.type !== 'expense' || !Array.isArray(allTransactions)) return undefined;
  const targetAmt = Math.round(Number(tx.amount) || 0);
  if (targetAmt <= 0) return undefined;

  const baseYmd = extractLocalYmdFromIso(tx.transacted_at);
  const baseMs = parseLocalYmdToNoonMs(baseYmd);
  if (isNaN(baseMs)) return undefined;

  const maxDayDiff = options?.maxDayDiff ?? 7;
  const diffMerchantMaxDayDiff = options?.differentMerchantMaxDayDiff ?? DUPLICATE_DIFF_MERCHANT_MAX_DAYS;
  const ignoredSet = toIgnoredPairSet(options?.ignoredPairKeys);
  const currentHasInv = Boolean(tx.invoice_number && tx.invoice_number.trim());

  let bestPartner: Transaction | undefined;
  let bestDiffDays = Infinity;
  let bestScore = -1;

  for (const other of allTransactions) {
    if (!other || other.id === tx.id || other.type !== 'expense') continue;
    if (Math.round(Number(other.amount) || 0) !== targetAmt) continue;

    const otherHasInv = Boolean(other.invoice_number && other.invoice_number.trim());
    if (otherHasInv === currentHasInv) continue;

    if (ignoredSet && ignoredSet.has(buildDuplicatePairKey(tx.id, other.id))) {
      continue;
    }

    const otherYmd = extractLocalYmdFromIso(other.transacted_at);
    const otherMs = parseLocalYmdToNoonMs(otherYmd);
    if (isNaN(otherMs)) continue;

    const diffDays = Math.abs(Math.round((baseMs - otherMs) / (1000 * 60 * 60 * 24)));
    if (diffDays > maxDayDiff) continue;

    const { allowed, isMerchantMatch } = isWithinDuplicateDayWindow(
      tx.merchant,
      other.merchant,
      diffDays,
      maxDayDiff,
      diffMerchantMaxDayDiff
    );
    if (!allowed) continue;

    let score = (maxDayDiff - diffDays) * 10;
    if (isMerchantMatch) {
      score += 25;
    }
    if (other.paid_by === tx.paid_by) {
      score += 5;
    }

    if (score > bestScore) {
      bestScore = score;
      bestPartner = other;
      bestDiffDays = diffDays;
    }
  }

  if (!bestPartner) return undefined;

  const direction = currentHasInv ? 'current_has_invoice' : 'partner_has_invoice';
  const invoiceTx = currentHasInv ? tx : bestPartner;
  const manualTx = currentHasInv ? bestPartner : tx;

  return {
    partner: bestPartner,
    invoiceTx,
    manualTx,
    direction,
    diffDays: bestDiffDays,
  };
};

export interface DuplicateInvoiceBatchPair {
  pairKey: string;
  manualTx: Transaction;
  invoiceTx: Transaction;
  diffDays: number;
  isMerchantMatch: boolean;
  isSamePayer: boolean;
  score: number;
}

/**
 * O(N) 金額分桶 + 1-to-1 最佳配對引擎：
 * 一次掃描全帳本（或近 N 天內）所有支出，僅對同時存在「有發票」與「無發票」的同金額桶進行最佳配對。
 * 同店家／未填店家維持 ±7 天，不同店家收緊為 ±1 天避免隔週誤判。
 */
export const findAllPotentialDuplicateInvoicePairs = (
  transactions: Transaction[],
  options?: {
    withinDays?: number;
    maxDayDiff?: number;
    differentMerchantMaxDayDiff?: number;
    ignoredPairKeys?: Set<string> | string[];
    nowMs?: number;
  }
): DuplicateInvoiceBatchPair[] => {
  if (!Array.isArray(transactions) || transactions.length < 2) return [];

  const MS_PER_DAY = 86400000;
  const maxDayDiff = options?.maxDayDiff ?? 7;
  const diffMerchantMaxDayDiff = options?.differentMerchantMaxDayDiff ?? DUPLICATE_DIFF_MERCHANT_MAX_DAYS;
  const withinDays = options?.withinDays;
  const ignoredSet = toIgnoredPairSet(options?.ignoredPairKeys);

  let cutoffMs: number | null = null;
  let preCutoffMs: number | null = null;
  if (withinDays !== undefined && withinDays > 0) {
    const nowYmd = extractLocalYmdFromIso(new Date(options?.nowMs ?? Date.now()).toISOString());
    const todayNoonMs = parseLocalYmdToNoonMs(nowYmd);
    if (!isNaN(todayNoonMs)) {
      cutoffMs = todayNoonMs - withinDays * MS_PER_DAY;
      preCutoffMs = cutoffMs - maxDayDiff * MS_PER_DAY;
    }
  }

  type BucketEntry = { tx: Transaction; noonMs: number; tsMs: number; merchantKeys: string[] | null };
  const buckets = new Map<number, { withInv: BucketEntry[]; withoutInv: BucketEntry[] }>();
  const merchantKeysCache = new Map<string, string[]>();
  const getCachedMerchantKeys = (merchant?: string): string[] | null => {
    const raw = (merchant || '').trim();
    if (!raw) return null;
    let cached = merchantKeysCache.get(raw);
    if (!cached) {
      cached = buildMerchantMatchKeys(raw);
      merchantKeysCache.set(raw, cached);
    }
    return cached;
  };

  for (const tx of transactions) {
    if (!tx || tx.type !== 'expense') continue;
    const amt = Math.round(Number(tx.amount) || 0);
    if (amt <= 0) continue;

    const ymd = extractLocalYmdFromIso(tx.transacted_at);
    const noonMs = parseLocalYmdToNoonMs(ymd);
    if (isNaN(noonMs)) continue;
    if (preCutoffMs !== null && noonMs < preCutoffMs) continue;

    const tsParsed = tx.transacted_at ? new Date(tx.transacted_at).getTime() : noonMs;
    const tsMs = Number.isFinite(tsParsed) ? tsParsed : noonMs;

    let bucket = buckets.get(amt);
    if (!bucket) {
      bucket = { withInv: [], withoutInv: [] };
      buckets.set(amt, bucket);
    }

    const hasInv = Boolean(tx.invoice_number && tx.invoice_number.trim());
    const entry: BucketEntry = {
      tx,
      noonMs,
      tsMs,
      merchantKeys: getCachedMerchantKeys(tx.merchant),
    };
    if (hasInv) {
      bucket.withInv.push(entry);
    } else {
      bucket.withoutInv.push(entry);
    }
  }

  const pairs: DuplicateInvoiceBatchPair[] = [];

  for (const bucket of buckets.values()) {
    if (bucket.withInv.length === 0 || bucket.withoutInv.length === 0) continue;

    const edges: Array<DuplicateInvoiceBatchPair & { latestTs: number }> = [];

    for (const inv of bucket.withInv) {
      for (const man of bucket.withoutInv) {
        if (cutoffMs !== null && Math.max(inv.noonMs, man.noonMs) < cutoffMs) continue;

        const diffDays = Math.abs(Math.round((inv.noonMs - man.noonMs) / MS_PER_DAY));
        if (diffDays > maxDayDiff) continue;

        const precomputedMatch =
          man.merchantKeys && inv.merchantKeys
            ? man.merchantKeys === inv.merchantKeys || matchMerchantKeyLists(man.merchantKeys, inv.merchantKeys)
            : false;
        const { allowed, isMerchantMatch } = isWithinDuplicateDayWindow(
          man.tx.merchant,
          inv.tx.merchant,
          diffDays,
          maxDayDiff,
          diffMerchantMaxDayDiff,
          precomputedMatch
        );
        if (!allowed) continue;

        const pairKey = buildDuplicatePairKey(man.tx.id, inv.tx.id);
        if (ignoredSet && ignoredSet.has(pairKey)) continue;

        const isSamePayer = Boolean(man.tx.paid_by && man.tx.paid_by === inv.tx.paid_by);
        const score =
          (maxDayDiff - diffDays) * 10 +
          (isMerchantMatch ? 25 : 0) +
          (isSamePayer ? 5 : 0);

        edges.push({
          pairKey,
          manualTx: man.tx,
          invoiceTx: inv.tx,
          diffDays,
          isMerchantMatch,
          isSamePayer,
          score,
          latestTs: Math.max(inv.tsMs, man.tsMs),
        });
      }
    }

    if (edges.length === 0) continue;

    edges.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.diffDays !== b.diffDays) return a.diffDays - b.diffDays;
      return b.latestTs - a.latestTs;
    });

    const usedManualIds = new Set<string>();
    const usedInvoiceIds = new Set<string>();

    for (const edge of edges) {
      if (usedManualIds.has(edge.manualTx.id) || usedInvoiceIds.has(edge.invoiceTx.id)) {
        continue;
      }
      usedManualIds.add(edge.manualTx.id);
      usedInvoiceIds.add(edge.invoiceTx.id);
      pairs.push({
        pairKey: edge.pairKey,
        manualTx: edge.manualTx,
        invoiceTx: edge.invoiceTx,
        diffDays: edge.diffDays,
        isMerchantMatch: edge.isMerchantMatch,
        isSamePayer: edge.isSamePayer,
        score: edge.score,
      });
    }
  }

  const getPairLatestTs = (p: DuplicateInvoiceBatchPair) => {
    const tA = p.invoiceTx.transacted_at ? new Date(p.invoiceTx.transacted_at).getTime() : 0;
    const tB = p.manualTx.transacted_at ? new Date(p.manualTx.transacted_at).getTime() : 0;
    return Math.max(Number.isFinite(tA) ? tA : 0, Number.isFinite(tB) ? tB : 0);
  };

  pairs.sort((a, b) => getPairLatestTs(b) - getPairLatestTs(a));
  return pairs;
};

/**
 * 通用合併函式：將重複的「有發票交易」（支援雲端與紙本）合併回「原本的手動記帳」，
 * 保留手動記帳之店家、分類、付款方式、帳戶、金額、付款人與個人備註。
 */
export const buildMergeDuplicateInvoiceToManualUpdates = (
  invoiceTx: Transaction,
  manualTx: Transaction,
  nowIso: string = new Date().toISOString()
): Partial<Transaction> => {
  if (
    invoiceTx.invoice_sync_status === 'cloud_imported' ||
    invoiceTx.invoice_sync_status === 'matched_cloud'
  ) {
    return buildMergeDuplicateCloudInvoiceUpdates(invoiceTx, manualTx, nowIso);
  }

  const updates: Partial<Transaction> = {
    invoice_number: invoiceTx.invoice_number || manualTx.invoice_number,
    invoice_random_code: invoiceTx.invoice_random_code || manualTx.invoice_random_code,
    invoice_period: invoiceTx.invoice_period || manualTx.invoice_period,
    invoice_status: invoiceTx.invoice_status || manualTx.invoice_status,
    invoice_prize_amount: invoiceTx.invoice_prize_amount ?? manualTx.invoice_prize_amount,
    invoice_prize_name: invoiceTx.invoice_prize_name || manualTx.invoice_prize_name,
    invoice_items:
      invoiceTx.invoice_items && invoiceTx.invoice_items.length > 0
        ? invoiceTx.invoice_items
        : manualTx.invoice_items,
  };

  if (!manualTx.merchant?.trim() && invoiceTx.merchant?.trim()) {
    updates.merchant = invoiceTx.merchant.trim();
  }

  if (!manualTx.image_url?.trim() && invoiceTx.image_url?.trim()) {
    updates.image_url = invoiceTx.image_url.trim();
  }

  const invoiceItemsNote =
    formatCloudInvoiceItemsToNote(invoiceTx.invoice_items) || stripInvoiceTag(invoiceTx.note);
  const cleanManualNote = stripInvoiceTag(manualTx.note);
  const appended = appendInvoiceItemsToNote(cleanManualNote, invoiceItemsNote, {
    existingMerchant: manualTx.merchant,
    invoiceSellerName: invoiceTx.merchant,
  });
  if (appended.changed && appended.nextNote !== undefined) {
    updates.note = appended.nextNote;
  }

  return updates;
};

/**
 * 組合待核對工作台「修改補齊」卡片的顯示文案：
 * - primaryHint：一律優先呈現實際異動／補齊欄位（與匯入前預覽報告對齊），未附當次欄位紀錄時才顯示「官方發票資訊」
 * - itemSummary：提供商品明細或備註摘要作為次要對照參考，避免覆蓋實際補齊項目提示
 */
export const buildMatchedCloudReviewDisplayText = (
  tx: Pick<Transaction, 'invoice_items' | 'note'>,
  changedFields?: string[]
): { primaryHint: string; itemSummary: string } => {
  const cleanedFields = (changedFields || []).map(f => f.trim()).filter(Boolean);
  const primaryHint =
    cleanedFields.length > 0
      ? `✨ 已補齊：${cleanedFields.join('、')}`
      : '✨ 已補齊：官方發票資訊';

  const rawSummary =
    formatCloudInvoiceItemsToNote(tx.invoice_items) ||
    stripInvoiceTag(tx.note || '').trim();
  const itemSummary = rawSummary
    .split(/\r?\n+/)
    .map(line => line.replace(/^\s*發票明細[：:]\s*/, '').trim())
    .filter(Boolean)
    .join(' · ')
    .trim();

  return {
    primaryHint,
    itemSummary,
  };
};

