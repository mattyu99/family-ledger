import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';

export const DEMO_LEDGER_ID = 'ee100000-0000-4000-8000-000000000001';

// 嘗試載入本地 .env 檔案（如果環境變數尚未設定，僅在不存在時載入）
if (!process.env.SUPABASE_URL && !process.env.EXPO_PUBLIC_SUPABASE_URL) {
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const envContent = fs.readFileSync(envPath, 'utf-8');
      envContent.split('\n').forEach(line => {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
          const [key, ...vals] = trimmed.split('=');
          const k = key.trim();
          const v = vals.join('=').trim().replace(/^['"]|['"]$/g, '');
          if (!process.env[k]) {
            process.env[k] = v;
          }
        }
      });
    }
  } catch {}
}

function getEnvConfig() {
  return {
    SUPABASE_URL: process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL,
    SUPABASE_KEY:
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_KEY ||
      process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    LINE_CHANNEL_ACCESS_TOKEN: process.env.LINE_CHANNEL_ACCESS_TOKEN,
    LINE_TARGET_ID: process.env.LINE_TARGET_ID || process.env.LINE_GROUP_ID || process.env.LINE_USER_ID,
    TARGET_LEDGER_ID: process.env.LEDGER_ID,
  };
}

class DummyWS {}

function createSupabaseBackendClient(url, key) {
  return createClient(url, key, {
    auth: { persistSession: false },
    realtime: { transport: DummyWS },
  });
}

/**
 * 判斷是否為應從 LINE 日報排除之示範帳本
 */
export function isExcludedDemoLedger(ledger) {
  if (!ledger) return true;
  const id = String(ledger.id || '');
  if (id === DEMO_LEDGER_ID || id === 'demo-ledger-id' || id.toLowerCase().includes('sweethome')) {
    return true;
  }
  const name = String(ledger.name || '').toLowerCase();
  return name.includes('sweethome') || name.includes('示範家庭');
}

/**
 * 判斷該帳本本日是否為「安靜日」（無消費/收入紀錄，且無信用卡或生活待辦提醒）
 */
export function isQuietDayReport({ todayCount = 0, billingAlertsCount = 0, memoAlertsCount = 0 }) {
  return Number(todayCount) === 0 && Number(billingAlertsCount) === 0 && Number(memoAlertsCount) === 0;
}

/**
 * 依接收者身份（個人／群組／舊版）過濾要提醒的信用卡，確保私卡不外洩
 */
export function filterCreditCardsForRecipient(cards, options = { mode: 'legacy' }) {
  if (!Array.isArray(cards) || cards.length === 0) return [];
  const mode = options?.mode || 'legacy';
  if (mode === 'legacy') return cards;

  if (mode === 'group') {
    if (!options.includeCreditCards) return [];
    // 群組即便開啟信用卡播報，也僅限未指定持卡人的全家公用卡
    return cards.filter(c => !c.user_id);
  }

  if (options.includeCreditCards === false) return [];
  const uidSet = new Set((options.recipientUserIds || []).filter(Boolean));
  const nameSet = new Set((options.recipientNames || []).map(n => String(n).trim()).filter(Boolean));

  return cards.filter(c => {
    if (!c.user_id) return true;
    if (uidSet.has(c.user_id)) return true;
    const holder = options.profileMap?.get ? options.profileMap.get(c.user_id) : options.profileMap?.[c.user_id];
    const holderName = holder?.display_name ? String(holder.display_name).trim() : '';
    return Boolean(holderName && nameSet.has(holderName));
  });
}

/**
 * 依接收者身份過濾生活記事與待辦，強制保護 personal 隱私記事
 */
export function filterMemosForRecipient(memos, options = { mode: 'legacy' }) {
  if (!Array.isArray(memos) || memos.length === 0) return [];
  const mode = options?.mode || 'legacy';
  if (mode === 'legacy') return memos;
  if (options.includeMemos === false) return [];

  if (mode === 'group') {
    return memos.filter(m => m.reminder_target !== 'personal');
  }

  const uidSet = new Set((options.recipientUserIds || []).filter(Boolean));
  const nameSet = new Set((options.recipientNames || []).map(n => String(n).trim()).filter(Boolean));

  return memos.filter(m => {
    if (m.reminder_target !== 'personal') return true;
    const assigneeId = m.paid_by || m.creator_id;
    if (!assigneeId) return false;
    if (uidSet.has(assigneeId)) return true;
    const assignee = options.profileMap?.get ? options.profileMap.get(assigneeId) : options.profileMap?.[assigneeId];
    const assigneeName = assignee?.display_name ? String(assignee.display_name).trim() : '';
    return Boolean(assigneeName && nameSet.has(assigneeName));
  });
}

// 計算台灣時間 (UTC+8) 的收支日報統計區間與月份起訖
export function getTaiwanTimeRanges(baseDate = new Date()) {
  const utcMs = baseDate.getTime() + baseDate.getTimezoneOffset() * 60000;
  const currentTwDate = new Date(utcMs + 8 * 3600000);
  const currentHours = currentTwDate.getHours();

  // 跨午夜延遲防呆機制：
  // 若因 GitHub Actions 排程佇列延誤，導致執行時間落在台灣凌晨 (00:00 ~ 05:59)，
  // 自動將統計基準日回推至「前一日 (昨日)」，確保統計的是完整前一日收支而非清晨空白數據。
  const isDelayedOvernight = currentHours < 6;
  const targetTwDate = new Date(currentTwDate);
  if (isDelayedOvernight) {
    targetTwDate.setDate(targetTwDate.getDate() - 1);
    console.log(
      `ℹ️ [排程延遲防呆] 偵測到目前執行時間為台灣凌晨 ${String(currentHours).padStart(2, '0')}:${String(currentTwDate.getMinutes()).padStart(2, '0')}，` +
      `自動將日報統計區間回推為昨日 (${targetTwDate.getFullYear()}/${targetTwDate.getMonth() + 1}/${targetTwDate.getDate()})。`
    );
  }

  const year = targetTwDate.getFullYear();
  const month = targetTwDate.getMonth();
  const date = targetTwDate.getDate();

  const startOfDayUtc = new Date(Date.UTC(year, month, date, 0 - 8, 0, 0, 0));
  const endOfDayUtc = new Date(Date.UTC(year, month, date, 23 - 8, 59, 59, 999));
  const startOfMonthUtc = new Date(Date.UTC(year, month, 1, 0 - 8, 0, 0, 0));

  const daysOfWeek = ['日', '一', '二', '三', '四', '五', '六'];
  const dayStr = daysOfWeek[targetTwDate.getDay()];
  const yyyy = year;
  const mm = String(month + 1).padStart(2, '0');
  const dd = String(date).padStart(2, '0');
  const hh = String(currentTwDate.getHours()).padStart(2, '0');
  const min = String(currentTwDate.getMinutes()).padStart(2, '0');

  const reportDateTag = isDelayedOvernight ? ' (昨夜收支)' : '';

  return {
    startOfDayIso: startOfDayUtc.toISOString(),
    endOfDayIso: endOfDayUtc.toISOString(),
    startOfMonthIso: startOfMonthUtc.toISOString(),
    formattedDate: `${yyyy}/${mm}/${dd} (${dayStr})${reportDateTag} · ${hh}:${min} 發送`,
    yearMonthStr: `${month + 1}月`,
    isDelayedOvernight,
    targetTwDate,
  };
}

/**
 * 輔助函式：推算信用卡發卡機構簡稱（若無 issuer_bank 則從卡名判斷）
 */
export function detectCardBank(card) {
  if (card.issuer_bank && card.issuer_bank.trim()) {
    return card.issuer_bank.trim();
  }
  const name = card.name || '';
  const bankPatterns = [
    { name: '國泰世華', match: /國泰|cathay|cube|koko/i },
    { name: '台北富邦', match: /富邦|fubon|momo|costco/i },
    { name: '中國信託', match: /中信|中國信託|ctbc|line pay/i },
    { name: '台新銀行', match: /台新|taishin|richart|gogo|flygo|玫瑰|街口|豬富/i },
    { name: '玉山銀行', match: /玉山|esun|unicard|u bear/i },
    { name: '聯邦銀行', match: /聯邦|federal|吉鶴/i },
    { name: '永豐銀行', match: /永豐|sinopac|大戶|幣倍/i },
    { name: '星展銀行', match: /星展|dbs/i },
    { name: '匯豐銀行', match: /匯豐|hsbc/i },
    { name: '兆豐銀行', match: /兆豐|megabank/i },
    { name: '華南銀行', match: /華南/i },
    { name: '第一銀行', match: /第一|一銀/i },
    { name: '合作金庫', match: /合庫|合作金庫/i },
    { name: '彰化銀行', match: /彰銀|彰化/i },
    { name: '臺灣銀行', match: /臺銀|臺灣銀行/i },
  ];
  for (const b of bankPatterns) {
    if (b.match.test(name)) return b.name;
  }
  return '';
}

const PAYMENT_METHOD_LABELS = {
  cash: '現金',
  credit_card: '信用卡',
  line_pay: 'LINE Pay',
  px_pay: '全支付',
  easycard_pay: '悠遊付',
  jkopay: '街口支付',
  stored_value: '悠遊卡',
  transfer: '銀行轉帳',
  mobile_pay: '行動支付',
  apple_pay: 'Apple Pay',
  google_pay: 'Google Pay',
};

const E_WALLET_METHODS = new Set([
  'line_pay',
  'px_pay',
  'easycard_pay',
  'jkopay',
  'mobile_pay',
  'apple_pay',
  'google_pay',
]);

/**
 * 檢查備註文字是否內含發票中繼標籤
 */
export function hasInvoiceTag(note) {
  if (!note || typeof note !== 'string') return false;
  return /\[(?:🧾|📄)\s*[^\]]+\]/u.test(note) || /\[\s*(?:inv|invoice)[:\s][^\]]+\]/i.test(note);
}

/**
 * 清理交易備註中的內部發票標籤並正規化換行空白
 */
export function cleanTransactionNote(note) {
  if (!note || typeof note !== 'string') return '';
  return note
    .replace(/\[(?:🧾|📄)\s*[^\]]+\]/gu, '')
    .replace(/\[\s*(?:inv|invoice)[:\s][^\]]+\]/gi, '')
    .replace(/\s*\r?\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * 將 ISO 時間字串格式化為台灣時間 (UTC+8) 的 HH:mm
 */
export function formatTaiwanTimeHHmm(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const tw = new Date(d.getTime() + 8 * 3600000);
  const hh = String(tw.getUTCHours()).padStart(2, '0');
  const mm = String(tw.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * 組合友善之付款方式／卡片顯示文字
 */
export function resolvePaymentLabel(tx, accountMap) {
  const methodKey = String(tx?.payment_method || '').trim();
  const methodLabel = PAYMENT_METHOD_LABELS[methodKey] || '';
  const account =
    tx?.account_id && accountMap
      ? (accountMap.get ? accountMap.get(tx.account_id) : accountMap[tx.account_id])
      : null;
  const accountName = account?.name ? String(account.name).trim() : '';

  if (accountName) {
    if (E_WALLET_METHODS.has(methodKey) && methodLabel) {
      return `${methodLabel}·${accountName}`;
    }
    return accountName;
  }
  return methodLabel;
}

const BANK_PREFIX_ALIASES = {
  台北富邦: ['台北富邦銀行', '台北富邦', '富邦銀行', '富邦'],
  玉山銀行: ['玉山銀行', '玉山'],
  台新銀行: ['台新銀行', '台新'],
  國泰世華: ['國泰世華銀行', '國泰世華', '國泰'],
  中國信託: ['中國信託銀行', '中國信託', '中信'],
  聯邦銀行: ['聯邦銀行', '聯邦'],
  永豐銀行: ['永豐銀行', '永豐'],
  星展銀行: ['星展銀行', '星展'],
  匯豐銀行: ['匯豐銀行', '匯豐'],
  兆豐銀行: ['兆豐銀行', '兆豐'],
  華南銀行: ['華南銀行', '華南'],
  第一銀行: ['第一銀行', '一銀'],
  合作金庫: ['合作金庫', '合庫'],
  彰化銀行: ['彰化銀行', '彰銀'],
  臺灣銀行: ['臺灣銀行', '台灣銀行', '臺銀', '台銀'],
};

/**
 * 在同銀行合併清單中精簡卡名開頭重複之銀行前綴
 */
export function stripBankPrefixFromCardName(cardName, bankName) {
  const rawName = String(cardName || '').trim();
  if (!rawName) return '';
  const cleanBank = String(bankName || '').trim();
  if (!cleanBank) return rawName;

  const aliases = BANK_PREFIX_ALIASES[cleanBank] || [
    cleanBank,
    cleanBank.replace(/銀行$/, ''),
  ];
  const sortedPrefixes = Array.from(new Set(aliases.filter(Boolean))).sort((a, b) => b.length - a.length);

  for (const prefix of sortedPrefixes) {
    if (rawName.startsWith(prefix)) {
      const rest = rawName.slice(prefix.length).replace(/^[\s·\-]+/, '').trim();
      if (rest.length >= 2) {
        return rest;
      }
    }
  }
  return rawName;
}

/**
 * 依「持卡人 × 發卡銀行 × 提醒類型/到期日」歸戶合併並依緊急度排序信用卡帳單提醒
 */
export function groupAndSortBillingAlerts(rawAlerts, options = {}) {
  if (!Array.isArray(rawAlerts) || rawAlerts.length === 0) return [];
  const mode = options?.mode || 'legacy';

  const distinctHolders = new Set();
  let hasPersonalCards = false;
  rawAlerts.forEach(a => {
    const holderName = String(a?.holderName || '').trim();
    if (holderName) distinctHolders.add(holderName);
    if (!a?.isShared) hasPersonalCards = true;
  });

  const hasMultipleHolders = distinctHolders.size > 1;
  const showHolderTag = mode === 'group' || hasMultipleHolders;

  const priorityMap = { due_today: 0, due_soon: 1, statement: 2 };
  const groupedMap = new Map();

  for (const alert of rawAlerts) {
    const type = alert.type || 'statement';
    const bankName = String(alert.bankName || '').trim();
    const holderId = alert.isShared ? 'shared' : String(alert.holderId || 'shared');
    const dueDateStr = String(alert.dueDateStr || '').trim();
    const cardKey = alert.cardId || alert.cardName || Math.random().toString(36).slice(2);
    const groupKey = bankName
      ? `${type}__${dueDateStr}__${holderId}__${bankName}`
      : `${type}__${dueDateStr}__${holderId}__single_${cardKey}`;

    if (!groupedMap.has(groupKey)) {
      groupedMap.set(groupKey, {
        type,
        priority: priorityMap[type] ?? 2,
        bankName,
        holderId,
        holderName: String(alert.holderName || '').trim(),
        isShared: Boolean(alert.isShared),
        dueDateStr,
        diffDays: typeof alert.diffDays === 'number' ? alert.diffDays : 0,
        totalAmount: 0,
        cardNames: [],
      });
    }

    const entry = groupedMap.get(groupKey);
    entry.totalAmount += Number(alert.pendingTotal) || 0;
    const cName = String(alert.cardName || '').trim();
    if (cName && !entry.cardNames.includes(cName)) {
      entry.cardNames.push(cName);
    }
    if (typeof alert.diffDays === 'number' && alert.diffDays < entry.diffDays) {
      entry.diffDays = alert.diffDays;
    }
  }

  const results = Array.from(groupedMap.values()).map(entry => {
    const cardCount = entry.cardNames.length;
    const baseName = cardCount > 1 && entry.bankName ? `${entry.bankName} (${cardCount}張)` : (entry.cardNames[0] || entry.bankName || '信用卡');

    let holderSuffix = '';
    if (entry.isShared) {
      if (hasPersonalCards) {
        holderSuffix = ' (公用)';
      }
    } else if (showHolderTag && entry.holderName) {
      holderSuffix = ` (${entry.holderName})`;
    }

    const displayTitle = `${baseName}${holderSuffix}`;
    const shortCardList =
      cardCount > 1
        ? entry.cardNames.map(name => stripBankPrefixFromCardName(name, entry.bankName)).join('、')
        : '';
    const amountLabel = entry.totalAmount > 0 ? `約 NT$ ${entry.totalAmount.toLocaleString()}` : '見帳單';

    let legacyTitle = displayTitle;
    let legacyBody = `待繳${amountLabel}`;
    if (entry.type === 'due_today') {
      legacyTitle = `🔴 ${displayTitle} 今天繳款截止`;
      legacyBody = `${shortCardList ? `${shortCardList} · ` : ''}待繳${amountLabel}`;
    } else if (entry.type === 'due_soon') {
      legacyTitle = `🟠 ${displayTitle} ${entry.dueDateStr} 到期（剩 ${entry.diffDays} 天）`;
      legacyBody = `${shortCardList ? `${shortCardList} · ` : ''}待繳${amountLabel}`;
    } else {
      legacyTitle = `🔵 ${displayTitle} 本期已出帳`;
      legacyBody = `${shortCardList ? `${shortCardList} · ` : ''}${entry.dueDateStr ? `繳款日 ${entry.dueDateStr} · ` : ''}待繳${amountLabel}`;
    }

    return {
      type: entry.type,
      priority: entry.priority,
      bankName: entry.bankName,
      holderName: entry.holderName,
      isShared: entry.isShared,
      cardCount,
      cardNames: entry.cardNames,
      displayTitle,
      shortCardList,
      amountLabel,
      totalAmount: entry.totalAmount,
      dueDateStr: entry.dueDateStr,
      diffDays: entry.diffDays,
      cardName: entry.cardNames[0] || entry.bankName || '',
      title: legacyTitle,
      body: legacyBody,
    };
  });

  results.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.diffDays !== b.diffDays) return a.diffDays - b.diffDays;
    if (b.totalAmount !== a.totalAmount) return b.totalAmount - a.totalAmount;
    return a.displayTitle.localeCompare(b.displayTitle, 'zh-Hant');
  });

  return results;
}

/**
 * 檢查帳本內的信用卡是否適逢出帳日隔天、繳款到期前 3 天或今日到期
 * 完整支援自訂 payment_due_day、跨月繳款推算、同銀行帳單歸戶合併、緊急度排序與個人／群組隱私過濾
 */
export async function checkCreditCardAlerts(
  supabase,
  ledgerId,
  targetTwDate,
  profileMap,
  filterOpts = { mode: 'legacy' }
) {
  try {
    if (filterOpts?.mode === 'group' && !filterOpts.includeCreditCards) {
      return [];
    }
    if (filterOpts?.mode === 'user' && filterOpts.includeCreditCards === false) {
      return [];
    }

    const { data: rawCards, error } = await supabase
      .from('payment_accounts')
      .select('id, name, billing_cycle_date, payment_due_day, issuer_bank, user_id')
      .eq('ledger_id', ledgerId)
      .eq('type', 'credit_card');

    if (error || !rawCards || rawCards.length === 0) return [];

    // 1. 在過濾前，先依同持卡人、同發卡機構共享補全 billing_cycle_date 與 payment_due_day
    const allCards = rawCards.map(c => ({
      ...c,
      detectedBank: detectCardBank(c),
    }));

    const bankCycleMap = new Map();
    const bankDueMap = new Map();
    allCards.forEach(c => {
      const bankKey = `${c.user_id || 'shared'}__${c.detectedBank || c.id}`;
      if (c.billing_cycle_date && !bankCycleMap.has(bankKey)) {
        bankCycleMap.set(bankKey, c.billing_cycle_date);
      }
      if (c.payment_due_day && !bankDueMap.has(bankKey)) {
        bankDueMap.set(bankKey, c.payment_due_day);
      }
    });

    // 2. 依接收者身份篩選允許提醒之信用卡
    const targetCards = filterCreditCardsForRecipient(allCards, {
      ...filterOpts,
      profileMap,
    });
    if (targetCards.length === 0) return [];

    const rawAlerts = [];
    const nowYear = targetTwDate.getFullYear();
    const nowMonth = targetTwDate.getMonth();
    const nowDay = targetTwDate.getDate();
    const todayStart = new Date(nowYear, nowMonth, nowDay, 0, 0, 0, 0);

    for (const card of targetCards) {
      const bankKey = `${card.user_id || 'shared'}__${card.detectedBank || card.id}`;
      const effectiveCycle = card.billing_cycle_date || bankCycleMap.get(bankKey) || 15;
      const cycleDate = Math.max(1, Math.min(31, Math.trunc(effectiveCycle)));

      const effectiveDue = card.payment_due_day || bankDueMap.get(bankKey);
      const rawDueDay =
        effectiveDue && Number.isFinite(effectiveDue) && effectiveDue >= 1
          ? Math.min(31, Math.trunc(effectiveDue))
          : null;

      const cardholder = card.user_id ? (profileMap?.get ? profileMap.get(card.user_id) : profileMap?.[card.user_id]) : null;
      const cardholderName = cardholder ? cardholder.display_name : '';

      // (A) 出帳日判定 (結帳日次日，如 5 號結帳則 6 號出帳)
      const statementDateThisMonth = new Date(nowYear, nowMonth, cycleDate + 1, 0, 0, 0, 0);
      const isStatementDay =
        statementDateThisMonth.getFullYear() === nowYear &&
        statementDateThisMonth.getMonth() === nowMonth &&
        statementDateThisMonth.getDate() === nowDay;

      // (B) 繳款截止日判定 (支援自訂 payment_due_day 或結帳日 + 20 天)
      const candidateDueDates = [-1, 0, 1].map(monthOffset => {
        if (rawDueDay !== null) {
          const dueMonthOffset = rawDueDay > cycleDate ? monthOffset : monthOffset + 1;
          return new Date(nowYear, nowMonth + dueMonthOffset, rawDueDay, 23, 59, 59, 999);
        }
        return new Date(nowYear, nowMonth + monthOffset, cycleDate + 20, 23, 59, 59, 999);
      });

      let matchedDueDate = null;
      let matchedDiffDays = null;
      for (const d of candidateDueDates) {
        const diffMs = d.getTime() - todayStart.getTime();
        const diffDays = Math.round(diffMs / (24 * 3600 * 1000));
        if (diffDays >= 0 && diffDays <= 3) {
          matchedDueDate = d;
          matchedDiffDays = diffDays;
          break;
        }
      }

      if (isStatementDay && !matchedDueDate) {
        if (rawDueDay !== null) {
          const dueMonthOffset = rawDueDay > cycleDate ? 0 : 1;
          matchedDueDate = new Date(nowYear, nowMonth + dueMonthOffset, rawDueDay, 23, 59, 59, 999);
        } else {
          matchedDueDate = new Date(nowYear, nowMonth, cycleDate + 20, 23, 59, 59, 999);
        }
        matchedDiffDays = Math.round((matchedDueDate.getTime() - todayStart.getTime()) / (24 * 3600 * 1000));
      }

      const isDueToday = matchedDiffDays === 0;
      const isDueSoon = matchedDiffDays !== null && matchedDiffDays >= 1 && matchedDiffDays <= 3;

      if (isStatementDay || isDueToday || isDueSoon) {
        const { data: cardTx } = await supabase
          .from('transactions')
          .select('amount')
          .eq('ledger_id', ledgerId)
          .eq('account_id', card.id)
          .eq('type', 'expense')
          .neq('is_reconciled', true);

        const pendingTotal = (cardTx || []).reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
        const dueDateStr = matchedDueDate ? `${matchedDueDate.getMonth() + 1}/${matchedDueDate.getDate()}` : '';
        const alertType = isDueToday ? 'due_today' : isDueSoon ? 'due_soon' : 'statement';

        rawAlerts.push({
          type: alertType,
          cardId: card.id,
          cardName: card.name,
          bankName: card.detectedBank || '',
          holderId: card.user_id || 'shared',
          holderName: cardholderName || '',
          isShared: !card.user_id,
          pendingTotal,
          dueDateStr,
          diffDays: matchedDiffDays ?? 0,
        });
      }
    }

    return groupAndSortBillingAlerts(rawAlerts, { mode: filterOpts?.mode || 'legacy' });
  } catch (err) {
    console.warn('⚠️ 查詢信用卡帳單提醒時發生例外:', err.message);
    return [];
  }
}

const REPORT_LUNAR_INFO_2020 = [
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4f0, 0x05260, 0x0ea65, 0x0d520,
  0x0daa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
  0x0b5a0,
];

function reportGetLeapMonth(ly) {
  const idx = ly - 2020;
  if (idx < 0 || idx >= REPORT_LUNAR_INFO_2020.length) return 0;
  return REPORT_LUNAR_INFO_2020[idx] & 0xf;
}

function reportGetLeapDays(ly) {
  if (!reportGetLeapMonth(ly)) return 0;
  return (REPORT_LUNAR_INFO_2020[ly - 2020] & 0x10000) ? 30 : 29;
}

function reportGetLunarMonthDays(ly, lm, isLeap = false) {
  const idx = ly - 2020;
  if (idx < 0 || idx >= REPORT_LUNAR_INFO_2020.length) return 30;
  if (isLeap) return reportGetLeapMonth(ly) === lm ? reportGetLeapDays(ly) : 29;
  return (REPORT_LUNAR_INFO_2020[idx] & (0x10000 >> lm)) ? 30 : 29;
}

function reportGetLunarYearDays(ly) {
  const idx = ly - 2020;
  if (idx < 0 || idx >= REPORT_LUNAR_INFO_2020.length) return 354;
  let sum = 348;
  for (let i = 0x8000; i > 0x8; i >>= 1) sum += (REPORT_LUNAR_INFO_2020[idx] & i) ? 1 : 0;
  return sum + reportGetLeapDays(ly);
}

function reportFormatYmd(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function reportSolarToLunar(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const baseUTC = Date.UTC(2020, 0, 25);
  let offset = Math.round((Date.UTC(y, m - 1, d) - baseUTC) / 86400000);
  if (offset < 0) return null;
  let ly = 2020;
  while (ly <= 2040) {
    const yd = reportGetLunarYearDays(ly);
    if (offset < yd) break;
    offset -= yd;
    ly++;
  }
  if (ly > 2040) return null;
  const leap = reportGetLeapMonth(ly);
  let lm = 1;
  let isLeap = false;
  for (let i = 1; i <= 12; i++) {
    const md = reportGetLunarMonthDays(ly, i, false);
    if (offset < md) { lm = i; isLeap = false; break; }
    offset -= md;
    if (leap === i) {
      const ld = reportGetLeapDays(ly);
      if (offset < ld) { lm = i; isLeap = true; break; }
      offset -= ld;
    }
  }
  return { ly, lm, ld: offset + 1, isLeap };
}

function reportLunarToSolarYmd(ly, lm, ld, isLeap = false) {
  let offset = 0;
  for (let y = 2020; y < ly; y++) offset += reportGetLunarYearDays(y);
  const leap = reportGetLeapMonth(ly);
  const effLeap = isLeap && leap === lm;
  for (let m = 1; m < lm; m++) {
    offset += reportGetLunarMonthDays(ly, m, false);
    if (leap === m) offset += reportGetLeapDays(ly);
  }
  if (effLeap) offset += reportGetLunarMonthDays(ly, lm, false);
  const maxD = reportGetLunarMonthDays(ly, lm, effLeap);
  offset += Math.max(1, Math.min(maxD, ld)) - 1;
  const target = new Date(Date.UTC(2020, 0, 25, 12, 0, 0) + offset * 86400000);
  return reportFormatYmd(target.getUTCFullYear(), target.getUTCMonth() + 1, target.getUTCDate());
}

function reportAdvanceLunarMonth(ly, lm, isLeap) {
  if (!isLeap && reportGetLeapMonth(ly) === lm) return { ly, lm, isLeap: true };
  if (lm < 12) return { ly, lm: lm + 1, isLeap: false };
  return { ly: Math.min(2040, ly + 1), lm: 1, isLeap: false };
}

function reportStepRecurring(baseYmd, rep, cal, anchorDay) {
  const [y, m, d] = baseYmd.split('-').map(Number);
  if (rep === 'weekly') {
    const dt = new Date(y, m - 1, d + 7);
    return reportFormatYmd(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
  }
  if (rep === 'biweekly') {
    const dt = new Date(y, m - 1, d + 14);
    return reportFormatYmd(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
  }
  if (rep === 'lunar_1_15') {
    const l = reportSolarToLunar(baseYmd);
    if (!l) return baseYmd;
    if (l.ld < 15) return reportLunarToSolarYmd(l.ly, l.lm, 15, l.isLeap);
    const nm = reportAdvanceLunarMonth(l.ly, l.lm, l.isLeap);
    return reportLunarToSolarYmd(nm.ly, nm.lm, 1, nm.isLeap);
  }
  if (rep === 'lunar_2_16') {
    const l = reportSolarToLunar(baseYmd);
    if (!l) return baseYmd;
    if (l.ld < 2) return reportLunarToSolarYmd(l.ly, l.lm, 2, l.isLeap);
    if (l.ld < 16) return reportLunarToSolarYmd(l.ly, l.lm, 16, l.isLeap);
    const nm = reportAdvanceLunarMonth(l.ly, l.lm, l.isLeap);
    return reportLunarToSolarYmd(nm.ly, nm.lm, 2, nm.isLeap);
  }
  if (cal === 'lunar') {
    const l = reportSolarToLunar(baseYmd);
    if (!l) return baseYmd;
    const targetDay = anchorDay || l.ld;
    if (rep === 'monthly') {
      const nm = reportAdvanceLunarMonth(l.ly, l.lm, l.isLeap);
      return reportLunarToSolarYmd(nm.ly, nm.lm, Math.min(targetDay, reportGetLunarMonthDays(nm.ly, nm.lm, nm.isLeap)), nm.isLeap);
    }
    if (rep === 'yearly') {
      const ny = Math.min(2040, l.ly + 1);
      const useLeap = l.isLeap && reportGetLeapMonth(ny) === l.lm;
      return reportLunarToSolarYmd(ny, l.lm, Math.min(targetDay, reportGetLunarMonthDays(ny, l.lm, useLeap)), useLeap);
    }
  } else {
    const targetDay = anchorDay || d;
    if (rep === 'monthly') {
      const nm = m === 12 ? 1 : m + 1;
      const ny = m === 12 ? y + 1 : y;
      const maxD = new Date(ny, nm, 0).getDate();
      return reportFormatYmd(ny, nm, Math.min(targetDay, maxD));
    }
    if (rep === 'yearly') {
      const ny = y + 1;
      const maxD = new Date(ny, m, 0).getDate();
      return reportFormatYmd(ny, m, Math.min(targetDay, maxD));
    }
  }
  return baseYmd;
}

/**
 * 依「做法 3」解析週期生活記事於日報當天之有效提醒日期（寬限期保留逾期，跨期自動滾動）
 */
function resolveEffectiveMemoReminderYmdForReport(memo, todayYmd) {
  const merchant = typeof memo?.merchant === 'string' ? memo.merchant : '';
  const segs = merchant.split('|');
  let rawDate = memo?.reminder_date || '';
  let cal = 'solar';
  let rep = 'once';
  let isRelay = false;
  for (const seg of segs) {
    if (!rawDate && seg.startsWith('remind:')) rawDate = seg.slice(7).trim();
    else if (seg.startsWith('cal:')) cal = seg.slice(4).trim() === 'lunar' ? 'lunar' : 'solar';
    else if (seg.startsWith('rep:')) rep = seg.slice(4).trim();
    else if (seg === 'relay:1' || seg === 'relay:true') isRelay = true;
  }
  if (!rawDate) return null;
  if (isRelay || !rep || rep === 'once' || rawDate >= todayYmd) return rawDate;
  const effCal = rep === 'lunar_1_15' || rep === 'lunar_2_16' ? 'lunar' : cal;
  const anchorDay = effCal === 'lunar'
    ? (reportSolarToLunar(rawDate)?.ld || Number(rawDate.split('-')[2]))
    : Number(rawDate.split('-')[2]);
  let curr = rawDate;
  let nxt = reportStepRecurring(curr, rep, effCal, anchorDay);
  for (let i = 0; i < 60 && nxt <= todayYmd && nxt > curr; i++) {
    curr = nxt;
    nxt = reportStepRecurring(curr, rep, effCal, anchorDay);
  }
  return curr;
}

/**
 * 檢查帳本內未完成的生活記事與待辦提醒（今日到期、逾期待辦與未來 3 天預告）
 * 具備逾期天數計算、責任人呈現、純淨標題排版與個人／群組隱私分流
 */
export async function checkMemoAlerts(
  supabase,
  ledgerId,
  targetTwDate,
  profileMap,
  filterOpts = { mode: 'legacy' }
) {
  try {
    if (filterOpts?.includeMemos === false) {
      return { todayMemos: [], upcomingMemos: [], overdueMemos: [] };
    }

    const { data: rawMemos, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('ledger_id', ledgerId)
      .eq('type', 'memo')
      .neq('is_settled', true);

    if (error || !rawMemos || rawMemos.length === 0) {
      return { todayMemos: [], upcomingMemos: [], overdueMemos: [] };
    }

    const memos = filterMemosForRecipient(rawMemos, {
      ...filterOpts,
      profileMap,
    });

    if (memos.length === 0) {
      return { todayMemos: [], upcomingMemos: [], overdueMemos: [] };
    }

    const nowYear = targetTwDate.getFullYear();
    const nowMonth = String(targetTwDate.getMonth() + 1).padStart(2, '0');
    const nowDay = String(targetTwDate.getDate()).padStart(2, '0');
    const todayYmd = `${nowYear}-${nowMonth}-${nowDay}`;
    const todayTime = new Date(nowYear, targetTwDate.getMonth(), targetTwDate.getDate()).getTime();

    const todayMemos = [];
    const upcomingMemos = [];
    const overdueMemos = [];

    for (const m of memos) {
      const rYmd = resolveEffectiveMemoReminderYmdForReport(m, todayYmd);
      if (!rYmd) continue;

      const assignee = profileMap?.get(m.paid_by) || profileMap?.get(m.creator_id);
      const assigneeName = assignee ? assignee.display_name : '';

      const rawText = (m.note || '').trim();
      const match = rawText.match(/^[\[［【]([^\[\]［］【】\n]{1,20})[\]］】]\s*/);
      const tag = match ? match[1].trim() : '';
      const cleanContent = match ? rawText.substring(match[0].length).trim() : rawText;

      const isPersonal = m.reminder_target === 'personal';
      const scopeTag = isPersonal ? (assigneeName ? `[個人·${assigneeName}]` : '[個人]') : '[全家]';
      const tagPart = tag ? `【${tag}】` : '';
      const contentPart = cleanContent || '(無備註)';

      const parts = rYmd.split('-');
      let diffDays = 0;
      if (parts.length === 3) {
        const mDate = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10)).getTime();
        diffDays = Math.round((mDate - todayTime) / (24 * 3600 * 1000));
      }

      if (rYmd === todayYmd || diffDays === 0) {
        todayMemos.push({
          id: m.id,
          reminderDate: rYmd,
          formattedText: `📌 今日待辦：${scopeTag} ${tagPart}${contentPart}`,
        });
      } else if (diffDays < 0) {
        const overdueDays = Math.abs(diffDays);
        overdueMemos.push({
          id: m.id,
          reminderDate: rYmd,
          overdueDays,
          formattedText: `⚠️ 逾期待辦 (已逾期 ${overdueDays} 天)：${scopeTag} ${tagPart}${contentPart}`,
        });
      } else if (diffDays >= 1 && diffDays <= 3) {
        const daysText = diffDays === 1 ? '明天' : diffDays === 2 ? '後天' : `${diffDays}天後`;
        upcomingMemos.push({
          id: m.id,
          reminderDate: rYmd,
          diffDays,
          formattedText: `📅 ${daysText}預告：${scopeTag} ${tagPart}${contentPart}`,
        });
      }
    }

    overdueMemos.sort((a, b) => b.overdueDays - a.overdueDays);

    return { todayMemos, upcomingMemos, overdueMemos };
  } catch (err) {
    console.warn('⚠️ 查詢生活記事提醒時發生例外:', err.message);
    return { todayMemos: [], upcomingMemos: [], overdueMemos: [] };
  }
}

const TIMETABLE_DAY_MAP = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const TIMETABLE_DAY_LABEL_MAP = {
  mon: '週一',
  tue: '週二',
  wed: '週三',
  thu: '週四',
  fri: '週五',
  sat: '週六',
  sun: '週日',
};

/**
 * 運算指定日期「明天」的家庭課表與接送快報（支援個人學生專注 vs 家長全家接送 vs 家庭群組）
 */
export function buildTomorrowTimetableAlerts(
  rawTimetables,
  targetTwDate,
  profileMap,
  filterOpts = { mode: 'legacy' },
  ledgerCreatedBy = null
) {
  if (!Array.isArray(rawTimetables) || rawTimetables.length === 0) return null;
  if (filterOpts?.includeMemos === false) return null;

  const active = rawTimetables
    .filter(t => t && !t.is_archived)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  if (active.length === 0) return null;

  const tomorrowDate = new Date(
    targetTwDate.getFullYear(),
    targetTwDate.getMonth(),
    targetTwDate.getDate() + 1,
    0,
    0,
    0,
    0
  );
  const dayKey = TIMETABLE_DAY_MAP[tomorrowDate.getDay()] || 'mon';
  const dayLabel = TIMETABLE_DAY_LABEL_MAP[dayKey] || '明日';
  const tomorrowYmd = `${tomorrowDate.getFullYear()}-${String(tomorrowDate.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(tomorrowDate.getDate()).padStart(2, '0')}`;

  const recipientIds = new Set(filterOpts?.recipientUserIds || []);
  const isUserMode = filterOpts?.mode === 'user' && recipientIds.size > 0;
  const isCreator = ledgerCreatedBy && recipientIds.has(ledgerCreatedBy);
  const mySchoolTables = isUserMode
    ? active.filter(t => recipientIds.has(t.member_id) && t.mode === 'school')
    : [];
  const isStudentOnlyView = isUserMode && !isCreator && mySchoolTables.length > 0;

  const scopedTables = isStudentOnlyView
    ? active.filter(t => recipientIds.has(t.member_id))
    : active;

  const items = [];
  for (const tt of scopedTables) {
    const payload = tt.payload && typeof tt.payload === 'object' ? tt.payload : tt;
    const mode = tt.mode === 'schedule' ? 'schedule' : 'school';
    const periods = Array.isArray(payload.periods) ? payload.periods : [];
    const schoolGrid = payload.school_grid || {};
    const dayCells = schoolGrid[dayKey] || {};
    const afterEvents = Array.isArray(payload.after_school_events) ? payload.after_school_events : [];
    const subjectRules = Array.isArray(payload.subject_rules) ? payload.subject_rules : [];
    const dayOverrides = (Array.isArray(payload.day_overrides) ? payload.day_overrides : []).filter(
      ov => ov && ov.date === tomorrowYmd
    );

    const schoolClasses = [];
    if (mode === 'school') {
      for (const slot of periods) {
        const cell = dayCells[slot.key];
        if (cell && typeof cell.subject === 'string' && cell.subject.trim()) {
          schoolClasses.push({
            periodKey: slot.key,
            endTime: slot.endTime,
            subject: cell.subject.trim(),
          });
        }
      }
    }

    const dayEvents = afterEvents
      .filter(ev => ev && ev.day === dayKey)
      .sort((a, b) => String(a.startTime || '').localeCompare(String(b.startTime || '')));

    if (schoolClasses.length === 0 && dayEvents.length === 0 && dayOverrides.length === 0) {
      continue;
    }

    // 服裝與必帶提醒
    const bringSet = new Set();
    const subjectsLower = schoolClasses.map(c => c.subject.toLowerCase());
    for (const rule of subjectRules) {
      const kws = String(rule.keyword || '')
        .split(/[|｜,，、/]+/)
        .map(k => k.trim().toLowerCase())
        .filter(Boolean);
      if (kws.length > 0 && rule.badge && subjectsLower.some(s => kws.some(kw => s.includes(kw)))) {
        bringSet.add(String(rule.badge).trim());
      }
    }
    for (const ov of dayOverrides) {
      if (Array.isArray(ov.extraBringItems)) {
        ov.extraBringItems.forEach(x => {
          if (x && String(x).trim()) bringSet.add(String(x).trim());
        });
      }
    }
    for (const ev of dayEvents) {
      if (Array.isArray(ev.bringItems)) {
        ev.bringItems.forEach(x => {
          if (x && String(x).trim()) bringSet.add(String(x).trim());
        });
      }
    }

    // 放學時間
    const overrideDismissal = dayOverrides.find(ov => ov.dismissalTimeOverride)?.dismissalTimeOverride;
    let dismissalText = '';
    if (overrideDismissal) {
      dismissalText = `${overrideDismissal} 放學(臨調)`;
    } else if (mode === 'school' && schoolClasses.length > 0) {
      const last = schoolClasses[schoolClasses.length - 1];
      const has8 = schoolClasses.some(c => c.periodKey === '8');
      dismissalText = `${last.endTime} 放學${has8 ? '(含第8節)' : ''}`;
    }

    const overridePickupId = dayOverrides.find(ov => ov.pickupMemberIdOverride)?.pickupMemberIdOverride;
    const eventTexts = dayEvents.map(ev => {
      const effectivePickupId =
        overridePickupId && ev.pickupMode !== 'none' ? overridePickupId : ev.pickupMemberId;
      const effectiveMode =
        overridePickupId && ev.pickupMode !== 'none' ? 'member' : ev.pickupMode;
      const timeStr = ev.endTime || ev.startTime || '';
      let pickupTag = '';
      if (effectiveMode === 'member' && effectivePickupId) {
        const pName = (profileMap?.get(effectivePickupId)?.display_name || '家人')
          .replace(/\s*\(.*?\)\s*/g, '')
          .trim();
        if (isUserMode && recipientIds.has(effectivePickupId)) {
          pickupTag = '(🚗 輪到您接)';
        } else {
          pickupTag = `(${pName}接)`;
        }
      } else if (effectiveMode === 'self') {
        pickupTag = '(自返)';
      }
      return `${timeStr} ${ev.title}${pickupTag}`.trim();
    });

    const memberNameRaw = profileMap?.get(tt.member_id)?.display_name || tt.title || '成員';
    const memberName = memberNameRaw.replace(/\s*\(.*?\)\s*/g, '').trim() || memberNameRaw;
    const parts = [];
    if (bringSet.size > 0) parts.push(Array.from(bringSet).slice(0, 2).join('、'));
    if (dismissalText) parts.push(dismissalText);
    if (eventTexts.length > 0) parts.push(eventTexts.join('、'));
    if (dayOverrides.length > 0) parts.push(`📌 ${dayOverrides[0].note}`);

    items.push({
      memberId: tt.member_id,
      memberName,
      summaryLine: isStudentOnlyView ? parts.join(' · ') : `• ${memberName}：${parts.join(' · ')}`,
    });
  }

  if (items.length === 0) return null;

  return {
    dayLabel,
    tomorrowYmd,
    isStudentOnlyView,
    items,
  };
}

/**
 * 查詢明日家庭課表提醒（資料表尚未建立時安全靜默降級回傳 null）
 */
export async function checkTomorrowTimetableAlerts(
  supabase,
  ledgerId,
  targetTwDate,
  profileMap,
  filterOpts = { mode: 'legacy' },
  ledgerCreatedBy = null
) {
  try {
    if (filterOpts?.includeMemos === false) return null;
    const { data, error } = await supabase
      .from('ledger_timetables')
      .select('*')
      .eq('ledger_id', ledgerId)
      .eq('is_archived', false);

    if (error || !Array.isArray(data) || data.length === 0) {
      return null;
    }

    return buildTomorrowTimetableAlerts(
      data,
      targetTwDate,
      profileMap,
      filterOpts,
      ledgerCreatedBy
    );
  } catch {
    return null;
  }
}

/**
 * 建立單本帳簿的 LINE Flex Bubble（支援單張與 Carousel 多帳簿合併共用）
 */
export function buildFlexBubble({
  ledgerName,
  formattedDate,
  yearMonthStr,
  todayExpense,
  todayIncome,
  todayBalance,
  todayCount,
  todayExpenseCount,
  memberExpenseMap,
  detailedItems,
  monthExpense,
  monthBalance,
  billingAlerts = [],
  memoAlerts = null,
  timetableAlerts = null,
  audienceLabel = '',
  omitSummary = false,
}) {
  const isZero = todayCount === 0;
  const expenseCount = typeof todayExpenseCount === 'number' ? todayExpenseCount : todayCount;
  const bodyContents = [];

  // 0. 信用卡結帳／繳款到期精簡分群提醒卡片
  if (billingAlerts && billingAlerts.length > 0) {
    const hasDueToday = billingAlerts.some(a => a.type === 'due_today');
    const hasDueSoon = billingAlerts.some(a => a.type === 'due_soon');
    const theme = hasDueToday
      ? { bg: '#FEF2F2', border: '#FECACA', header: '#DC2626', sep: '#FCA5A5' }
      : hasDueSoon
      ? { bg: '#FFFBEB', border: '#FDE68A', header: '#B45309', sep: '#FCD34D' }
      : { bg: '#F0F9FF', border: '#BAE6FD', header: '#0369A1', sep: '#7DD3FC' };

    const alertItems = [];
    let lastSubgroupKey = '';

    billingAlerts.forEach((a, idx) => {
      const isGroupedFormat = Boolean(a.displayTitle && a.amountLabel);
      if (isGroupedFormat) {
        const subKey = a.type === 'due_soon' ? `due_soon_${a.dueDateStr}_${a.diffDays}` : a.type;
        if (subKey !== lastSubgroupKey) {
          lastSubgroupKey = subKey;
          const groupLabel =
            a.type === 'due_today'
              ? '🔴 今日繳款截止'
              : a.type === 'due_soon'
              ? `🟠 即將到期（${a.dueDateStr} · 剩 ${a.diffDays} 天）`
              : '🔵 本期已出帳';
          const groupColor =
            a.type === 'due_today' ? '#DC2626' : a.type === 'due_soon' ? '#D97706' : '#0284C7';

          alertItems.push({
            type: 'text',
            text: groupLabel,
            size: 'xs',
            weight: 'bold',
            color: groupColor,
            margin: idx === 0 ? 'xs' : 'md',
            wrap: true,
          });
        }

        const amountColor =
          a.amountLabel === '見帳單'
            ? '#64748B'
            : a.type === 'due_today'
            ? '#DC2626'
            : a.type === 'due_soon'
            ? '#B45309'
            : '#0369A1';

        const rowContents = [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              {
                type: 'text',
                text: a.displayTitle,
                size: 'sm',
                weight: 'bold',
                color: '#1E293B',
                flex: 6,
                wrap: true,
              },
              {
                type: 'text',
                text: a.amountLabel,
                size: 'sm',
                weight: 'bold',
                align: 'end',
                color: amountColor,
                flex: 4,
              },
            ],
          },
        ];

        const subParts = [];
        if (a.shortCardList) subParts.push(a.shortCardList);
        if (a.type === 'statement' && a.dueDateStr) subParts.push(`繳款日 ${a.dueDateStr}`);
        if (subParts.length > 0) {
          rowContents.push({
            type: 'text',
            text: subParts.join(' · '),
            size: 'xxs',
            color: '#64748B',
            wrap: true,
            margin: 'none',
          });
        }

        alertItems.push({
          type: 'box',
          layout: 'vertical',
          spacing: 'none',
          margin: 'xs',
          contents: rowContents,
        });
      } else {
        alertItems.push({
          type: 'text',
          text: a.title || a.cardName || '信用卡帳單提醒',
          size: 'sm',
          weight: 'bold',
          color: '#991B1B',
          wrap: true,
          margin: idx === 0 ? 'xs' : 'sm',
        });
        if (a.body) {
          alertItems.push({
            type: 'text',
            text: a.body,
            size: 'xs',
            color: '#B91C1C',
            wrap: true,
            margin: 'none',
          });
        }
      }
    });

    bodyContents.push({
      type: 'box',
      layout: 'vertical',
      backgroundColor: theme.bg,
      cornerRadius: '12px',
      paddingAll: '12px',
      borderWidth: '1px',
      borderColor: theme.border,
      contents: [
        {
          type: 'box',
          layout: 'horizontal',
          contents: [
            {
              type: 'text',
              text: '💳 信用卡帳單提醒',
              weight: 'bold',
              size: 'xs',
              color: theme.header,
              flex: 7,
            },
            {
              type: 'text',
              text: `共 ${billingAlerts.length} 筆`,
              size: 'xxs',
              color: theme.header,
              align: 'end',
              flex: 3,
            },
          ],
        },
        {
          type: 'separator',
          color: theme.sep,
          margin: 'xs',
        },
        ...alertItems,
        {
          type: 'separator',
          color: theme.border,
          margin: 'sm',
        },
        {
          type: 'text',
          text: '💡 金額依帳本未對帳消費估算，實際以銀行帳單為準',
          size: 'xxs',
          color: '#94A3B8',
          wrap: true,
          margin: 'xs',
        },
      ],
    });
  }

  // 0.5 生活記事與待辦備忘提醒卡片
  if (memoAlerts && (memoAlerts.todayMemos.length > 0 || memoAlerts.overdueMemos.length > 0 || memoAlerts.upcomingMemos.length > 0)) {
    const memoRows = [];

    memoAlerts.todayMemos.forEach(m => {
      memoRows.push({
        type: 'text',
        text: m.formattedText || `📌 今日待辦：【${m.title}】${m.content}`,
        size: 'xs',
        color: '#1E293B',
        weight: 'bold',
        wrap: true,
        margin: 'xs',
      });
    });

    memoAlerts.overdueMemos.slice(0, 3).forEach(m => {
      memoRows.push({
        type: 'text',
        text: m.formattedText || `⚠️ 逾期待辦：【${m.title}】${m.content}`,
        size: 'xs',
        color: '#B91C1C',
        wrap: true,
        margin: 'xs',
      });
    });

    memoAlerts.upcomingMemos.slice(0, 3).forEach(m => {
      memoRows.push({
        type: 'text',
        text: m.formattedText || `📅 預告：【${m.title}】${m.content}`,
        size: 'xs',
        color: '#475569',
        wrap: true,
        margin: 'xs',
      });
    });

    bodyContents.push({
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#F8FAFC',
      cornerRadius: '12px',
      paddingAll: '12px',
      borderWidth: '1px',
      borderColor: '#E2E8F0',
      margin: 'sm',
      contents: [
        {
          type: 'text',
          text: '📌 生活記事與待辦備忘提醒',
          weight: 'bold',
          size: 'xs',
          color: '#334155',
          margin: 'none',
        },
        {
          type: 'separator',
          color: '#CBD5E1',
          margin: 'xs',
        },
        ...memoRows,
      ],
    });
  }

  // 0.8 明日上學與接送快報卡片
  if (timetableAlerts && Array.isArray(timetableAlerts.items) && timetableAlerts.items.length > 0) {
    const ttRows = timetableAlerts.items.slice(0, 6).map(item => ({
      type: 'text',
      text: item.summaryLine,
      size: 'xs',
      color: '#0C4A6E',
      weight: 'bold',
      wrap: true,
      margin: 'xs',
    }));

    bodyContents.push({
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#F0F9FF',
      cornerRadius: '12px',
      paddingAll: '12px',
      borderWidth: '1px',
      borderColor: '#BAE6FD',
      margin: 'sm',
      contents: [
        {
          type: 'text',
          text: timetableAlerts.isStudentOnlyView
            ? `🎒 明日上學提醒（${timetableAlerts.dayLabel}）`
            : `🎒 明日上學與接送快報（${timetableAlerts.dayLabel}）`,
          weight: 'bold',
          size: 'xs',
          color: '#0369A1',
          margin: 'none',
        },
        {
          type: 'separator',
          color: '#BAE6FD',
          margin: 'xs',
        },
        ...ttRows,
      ],
    });
  }

  // 1~4. 收支摘要、成員支出與今日明細（支援依訂閱設定略過摘要只留提醒）
  if (!omitSummary) {
    if (isZero) {
      bodyContents.push({
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#F0FDF4',
        cornerRadius: '12px',
        paddingAll: '14px',
        contents: [
          {
            type: 'text',
            text: '🎉 今日全家零支出！',
            weight: 'bold',
            size: 'md',
            color: '#16A34A',
          },
          {
            type: 'text',
            text: '今天沒有任何開銷紀錄，荷包滿滿～大家都辛苦囉！',
            size: 'xs',
            color: '#15803D',
            margin: 'sm',
            wrap: true,
          },
        ],
      });
    } else {
      const kpiBox = [
        {
          type: 'text',
          text: `💸 今日總支出 (${expenseCount}筆)`,
          size: 'xs',
          color: '#64748B',
        },
        {
          type: 'text',
          text: `NT$ ${todayExpense.toLocaleString()}`,
          weight: 'bold',
          size: 'xxl',
          color: '#E11D48',
          margin: 'xs',
        },
      ];

      if (todayIncome > 0) {
        kpiBox.push({
          type: 'box',
          layout: 'horizontal',
          margin: 'sm',
          contents: [
            { type: 'text', text: '💰 今日總收入', size: 'xs', color: '#64748B' },
            { type: 'text', text: `+NT$ ${todayIncome.toLocaleString()}`, size: 'xs', weight: 'bold', align: 'end', color: '#16A34A' },
          ],
        });
        kpiBox.push({
          type: 'box',
          layout: 'horizontal',
          contents: [
            { type: 'text', text: '⚖️ 今日淨結餘', size: 'xs', color: '#64748B' },
            {
              type: 'text',
              text: `${todayBalance >= 0 ? '+' : ''}NT$ ${todayBalance.toLocaleString()}`,
              size: 'xs',
              weight: 'bold',
              align: 'end',
              color: todayBalance >= 0 ? '#16A34A' : '#E11D48',
            },
          ],
        });
      }

      bodyContents.push({
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#F8FAFC',
        cornerRadius: '12px',
        paddingAll: '12px',
        contents: kpiBox,
      });
    }

    if (memberExpenseMap && memberExpenseMap.size > 0) {
      const memberRows = [];
      for (const [name, info] of memberExpenseMap.entries()) {
        memberRows.push({
          type: 'box',
          layout: 'horizontal',
          contents: [
            { type: 'text', text: `${info.avatar || '👤'} ${name}`, size: 'sm', color: '#334155' },
            {
              type: 'text',
              text: `NT$ ${info.total.toLocaleString()} (${info.count}筆)`,
              size: 'sm',
              weight: 'bold',
              align: 'end',
              color: '#0F172A',
            },
          ],
        });
      }

      bodyContents.push({
        type: 'box',
        layout: 'vertical',
        spacing: 'xs',
        margin: 'md',
        contents: [
          { type: 'text', text: '👥 成員支出明細', size: 'xs', weight: 'bold', color: '#64748B' },
          ...memberRows,
        ],
      });
    }

    if (detailedItems && detailedItems.length > 0) {
      bodyContents.push({ type: 'separator', color: '#E2E8F0', margin: 'md' });

      const itemRows = [];
      const displayList = detailedItems.slice(0, 8);
      for (const item of displayList) {
        const merchant = (item.merchant || '').trim();
        const catName = (item.categoryName || item.name || '其他').trim();
        const primaryTitle = merchant || catName;
        const cleanNote = cleanTransactionNote(item.note);
        const hasInv = Boolean(item.hasInvoice) || hasInvoiceTag(item.note);
        const metaParts = [
          item.timeStr,
          item.payerName || '家人',
          merchant ? catName : '',
          item.paymentLabel,
        ].filter(Boolean);
        const metaLine = `${metaParts.join(' · ')}${hasInv ? ' 🧾' : ''}`.trim();

        const rowChildren = [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              {
                type: 'text',
                text: `${item.icon || '📝'} ${primaryTitle}`,
                size: 'sm',
                weight: 'bold',
                color: '#0F172A',
                flex: 7,
                wrap: true,
                maxLines: 1,
              },
              {
                type: 'text',
                text: `${item.type === 'income' ? '+' : '-'}NT$ ${Number(item.amount || 0).toLocaleString()}`,
                size: 'sm',
                weight: 'bold',
                align: 'end',
                color: item.type === 'income' ? '#16A34A' : '#E11D48',
                flex: 5,
              },
            ],
          },
        ];

        if (metaLine) {
          rowChildren.push({
            type: 'text',
            text: metaLine,
            size: 'xxs',
            color: '#94A3B8',
            wrap: true,
            maxLines: 1,
            margin: 'none',
          });
        }

        if (cleanNote) {
          rowChildren.push({
            type: 'text',
            text: cleanNote,
            size: 'xs',
            color: '#475569',
            wrap: true,
            maxLines: 2,
            margin: 'none',
          });
        }

        itemRows.push({
          type: 'box',
          layout: 'vertical',
          spacing: 'none',
          margin: 'sm',
          contents: rowChildren,
        });
      }

      if (detailedItems.length > 8) {
        itemRows.push({
          type: 'text',
          text: `... 另有 ${detailedItems.length - 8} 筆明細，請開 App 查看`,
          size: 'xs',
          color: '#94A3B8',
          align: 'center',
          margin: 'sm',
        });
      }

      bodyContents.push({
        type: 'box',
        layout: 'vertical',
        spacing: 'xs',
        contents: [
          { type: 'text', text: '🛒 今日消費清單', size: 'xs', weight: 'bold', color: '#64748B' },
          ...itemRows,
        ],
      });
    }

    bodyContents.push({ type: 'separator', color: '#E2E8F0', margin: 'md' });
    bodyContents.push({
      type: 'box',
      layout: 'vertical',
      spacing: 'xs',
      contents: [
        {
          type: 'box',
          layout: 'horizontal',
          contents: [
            { type: 'text', text: `📊 ${yearMonthStr}累計支出`, size: 'xs', color: '#64748B' },
            { type: 'text', text: `NT$ ${monthExpense.toLocaleString()}`, size: 'xs', weight: 'bold', align: 'end', color: '#334155' },
          ],
        },
        {
          type: 'box',
          layout: 'horizontal',
          contents: [
            { type: 'text', text: `💰 ${yearMonthStr}累計結餘`, size: 'xs', color: '#64748B' },
            {
              type: 'text',
              text: `${monthBalance >= 0 ? '+' : ''}NT$ ${monthBalance.toLocaleString()}`,
              size: 'xs',
              weight: 'bold',
              align: 'end',
              color: monthBalance >= 0 ? '#16A34A' : '#E11D48',
            },
          ],
        },
      ],
    });
  }

  if (bodyContents.length === 0) {
    bodyContents.push({
      type: 'text',
      text: '✨ 今日暫無新增待辦或帳單提醒，祝您順心！',
      size: 'xs',
      color: '#64748B',
      wrap: true,
    });
  }

  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#FFF1F2',
      paddingTop: '16px',
      paddingBottom: '14px',
      paddingStart: '18px',
      paddingEnd: '18px',
      contents: [
        {
          type: 'box',
          layout: 'horizontal',
          contents: [
            { type: 'text', text: '💖 甜心記帳本', weight: 'bold', color: '#E11D48', size: 'sm' },
            {
              type: 'text',
              text: ledgerName || '家庭公帳',
              size: 'xs',
              color: '#9F1239',
              align: 'end',
              weight: 'bold',
            },
          ],
        },
        {
          type: 'text',
          text: audienceLabel ? `今日收支日報 · ${audienceLabel}` : '今日收支日報',
          weight: 'bold',
          size: 'lg',
          color: '#1C1917',
          margin: 'sm',
          wrap: true,
        },
        {
          type: 'text',
          text: `📅 ${formattedDate}`,
          size: 'xs',
          color: '#78716C',
          margin: 'xs',
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      paddingAll: '18px',
      contents: bodyContents,
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      paddingAll: '12px',
      contents: [
        {
          type: 'text',
          text: '🌟 每一筆紀錄，都是全家人的溫馨生活記憶！',
          size: 'xxs',
          color: '#94A3B8',
          align: 'center',
        },
      ],
    },
  };
}

/**
 * 相容單本帳簿 Flex 訊息建置函式
 */
export function buildFlexMessage(reportData) {
  return {
    type: 'flex',
    altText: `💖 甜心記帳本・${reportData.ledgerName || '今日'}收支日報 (今日支出: NT$ ${Number(reportData.todayExpense || 0).toLocaleString()})`,
    contents: buildFlexBubble(reportData),
  };
}

/**
 * 將多本帳簿報表封裝為單一推播載荷（1 本出單張 Bubble，2~12 本自動轉 Carousel，節省推播額度）
 */
export function buildCarouselFlexMessage(reportDataList, altPrefix = '💖 甜心記帳本・今日收支日報') {
  if (!Array.isArray(reportDataList) || reportDataList.length === 0) return null;
  if (reportDataList.length === 1) {
    return buildFlexMessage(reportDataList[0]);
  }
  const bubbles = reportDataList.slice(0, 12).map(data => buildFlexBubble(data));
  const summaryNames = reportDataList.slice(0, 3).map(d => d.ledgerName || '帳本').join('、');
  const suffix = reportDataList.length > 3 ? ` 等 ${reportDataList.length} 本` : ` (${reportDataList.length} 本)`;
  const altText = `${altPrefix}：${summaryNames}${suffix}`.slice(0, 390);
  return {
    type: 'flex',
    altText,
    contents: {
      type: 'carousel',
      contents: bubbles,
    },
  };
}

/**
 * 建立乾淨、防折行的純文字訊息 (單本備援用途)
 */
export function buildTextMessage({
  ledgerName,
  formattedDate,
  yearMonthStr,
  todayExpense,
  todayIncome,
  todayBalance,
  todayCount,
  todayExpenseCount,
  memberExpenseMap,
  detailedItems,
  monthExpense,
  monthBalance,
  billingAlerts = [],
  memoAlerts = null,
  timetableAlerts = null,
  audienceLabel = '',
  omitSummary = false,
}) {
  const expenseCount = typeof todayExpenseCount === 'number' ? todayExpenseCount : todayCount;
  const lines = [
    `💖 甜心記帳本 · 收支日報${audienceLabel ? ` (${audienceLabel})` : ''}`,
    `🏠 ${ledgerName || '家庭公帳'}`,
    `📅 ${formattedDate}`,
    `───────────────`,
  ];

  if (billingAlerts && billingAlerts.length > 0) {
    lines.push(`💳 信用卡帳單提醒 (共 ${billingAlerts.length} 筆)：`);
    let lastSubgroupKey = '';
    billingAlerts.forEach(a => {
      if (a.displayTitle && a.amountLabel) {
        const subKey = a.type === 'due_soon' ? `due_soon_${a.dueDateStr}_${a.diffDays}` : a.type;
        if (subKey !== lastSubgroupKey) {
          lastSubgroupKey = subKey;
          const groupLabel =
            a.type === 'due_today'
              ? '🔴 今日繳款截止'
              : a.type === 'due_soon'
              ? `🟠 即將到期（${a.dueDateStr} · 剩 ${a.diffDays} 天）`
              : '🔵 本期已出帳';
          lines.push(groupLabel);
        }
        lines.push(`  • ${a.displayTitle}｜${a.amountLabel}`);
        const subParts = [];
        if (a.shortCardList) subParts.push(a.shortCardList);
        if (a.type === 'statement' && a.dueDateStr) subParts.push(`繳款日 ${a.dueDateStr}`);
        if (subParts.length > 0) {
          lines.push(`    (${subParts.join(' · ')})`);
        }
      } else {
        lines.push(`• ${a.title}`);
        if (a.body) lines.push(`  ${a.body}`);
      }
    });
    lines.push('💡 金額依帳本未對帳消費估算，實際以銀行帳單為準');
    lines.push('───────────────');
  }

  if (memoAlerts && (memoAlerts.todayMemos.length > 0 || memoAlerts.overdueMemos.length > 0 || memoAlerts.upcomingMemos.length > 0)) {
    lines.push('📌 生活記事與待辦備忘提醒：');
    memoAlerts.todayMemos.forEach(m => {
      lines.push(`• ${m.formattedText || `今日待辦：【${m.title}】${m.content}`}`);
    });
    memoAlerts.overdueMemos.slice(0, 3).forEach(m => {
      lines.push(`• ${m.formattedText || `逾期待辦：【${m.title}】${m.content}`}`);
    });
    memoAlerts.upcomingMemos.slice(0, 3).forEach(m => {
      lines.push(`• ${m.formattedText || `預告：【${m.title}】${m.content}`}`);
    });
    lines.push('───────────────');
  }

  if (timetableAlerts && Array.isArray(timetableAlerts.items) && timetableAlerts.items.length > 0) {
    lines.push(
      timetableAlerts.isStudentOnlyView
        ? `🎒 明日上學提醒（${timetableAlerts.dayLabel}）：`
        : `🎒 明日上學與接送快報（${timetableAlerts.dayLabel}）：`
    );
    timetableAlerts.items.slice(0, 6).forEach(item => {
      lines.push(item.summaryLine);
    });
    lines.push('───────────────');
  }

  if (!omitSummary) {
    if (todayCount === 0) {
      lines.push(`🎉 今日全家零支出！`);
      lines.push(`今天沒有任何花費開銷，荷包滿滿～大家辛苦囉！`);
    } else {
      lines.push(`💸 今日總支出 (${expenseCount}筆)`);
      lines.push(`   NT$ ${todayExpense.toLocaleString()}`);

      if (todayIncome > 0) {
        lines.push(`💰 今日總收入`);
        lines.push(`   +NT$ ${todayIncome.toLocaleString()}`);
        lines.push(`⚖️ 今日淨結餘`);
        lines.push(`   ${todayBalance >= 0 ? '+' : ''}NT$ ${todayBalance.toLocaleString()}`);
      }

      if (memberExpenseMap && memberExpenseMap.size > 0) {
        lines.push('');
        lines.push(`👥 成員支出：`);
        for (const [name, info] of memberExpenseMap.entries()) {
          lines.push(`• ${info.avatar || '👤'} ${name}：NT$ ${info.total.toLocaleString()} (${info.count}筆)`);
        }
      }

      if (detailedItems && detailedItems.length > 0) {
        lines.push('');
        lines.push(`🛒 今日消費清單：`);
        detailedItems.slice(0, 8).forEach(item => {
          const merchant = (item.merchant || '').trim();
          const catName = (item.categoryName || item.name || '其他').trim();
          const primaryTitle = merchant || catName;
          const cleanNote = cleanTransactionNote(item.note);
          const hasInv = Boolean(item.hasInvoice) || hasInvoiceTag(item.note);
          const sign = item.type === 'income' ? '+' : '-';
          const metaParts = [
            item.timeStr,
            item.payerName || '家人',
            merchant ? catName : '',
            item.paymentLabel,
          ].filter(Boolean);
          const metaLine = `${metaParts.join(' · ')}${hasInv ? ' 🧾' : ''}`.trim();

          lines.push(`• ${item.icon || '📝'} ${primaryTitle}  ${sign}NT$ ${Number(item.amount || 0).toLocaleString()}`);
          if (metaLine) {
            lines.push(`  ${metaLine}`);
          }
          if (cleanNote) {
            lines.push(`  備註：${cleanNote}`);
          }
        });
        if (detailedItems.length > 8) {
          lines.push(`  ... 另有 ${detailedItems.length - 8} 筆請看 App`);
        }
      }
    }

    lines.push(`───────────────`);
    lines.push(`📊 ${yearMonthStr}累計支出：NT$ ${monthExpense.toLocaleString()}`);
    lines.push(`💰 ${yearMonthStr}累計結餘：${monthBalance >= 0 ? '+' : ''}NT$ ${monthBalance.toLocaleString()}`);
  }

  lines.push(`🌟 辛苦了，每一筆都是愛的痕跡！`);

  return lines.join('\n');
}

/**
 * 將多本帳簿的純文字備援報表合併為單則訊息
 */
export function buildCombinedTextMessage(reportDataList) {
  if (!Array.isArray(reportDataList) || reportDataList.length === 0) return '';
  if (reportDataList.length === 1) return buildTextMessage(reportDataList[0]);
  return reportDataList
    .slice(0, 12)
    .map(data => buildTextMessage(data))
    .join('\n\n════════════════\n\n');
}

/**
 * 發送 LINE 訊息至指定對象：優先發送 Flex 卡片，若失敗則無縫降級為防折行純文字
 */
async function sendLineMessage(targetId, accessToken, flexPayload, textPayload) {
  if (!accessToken || !targetId) {
    console.log('ℹ️ [LINE] 未偵測到 LINE_CHANNEL_ACCESS_TOKEN 或推播對象 ID，跳過 LINE 發送。');
    return false;
  }

  try {
    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        to: targetId,
        messages: [flexPayload],
      }),
    });

    if (res.ok) {
      console.log(`✅ [LINE] 成功將 Flex 卡片日報推播至目標 (${targetId.slice(0, 6)}...)！`);
      return true;
    } else {
      const errText = await res.text();
      console.warn(`⚠️ [LINE] Flex 卡片推播未通過 (HTTP ${res.status}): ${errText}，切換純文字備援...`);
    }
  } catch (err) {
    console.warn('⚠️ [LINE] Flex 卡片網路傳輸異常，切換純文字備援:', err);
  }

  try {
    const fallbackRes = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        to: targetId,
        messages: [{ type: 'text', text: textPayload.slice(0, 4900) }],
      }),
    });

    if (fallbackRes.ok) {
      console.log(`✅ [LINE] 成功將備援純文字日報推播至目標 (${targetId.slice(0, 6)}...)！`);
      return true;
    } else {
      const errText = await fallbackRes.text();
      console.error(`❌ [LINE] 備援文字推播失敗 (HTTP ${fallbackRes.status}):`, errText);
    }
  } catch (err) {
    console.error('❌ [LINE] 備援文字網路連線錯誤:', err);
  }
  return false;
}

/**
 * 建立請求級帳本交易快取與統一報表組裝函式（避免多成員訂閱同帳本時重複查詢 Supabase）
 */
function createLedgerReportBuilder({
  supabase,
  catMap,
  profileMap,
  timeRange,
}) {
  const snapshotCache = new Map();

  async function getLedgerSnapshot(ledgerId) {
    if (snapshotCache.has(ledgerId)) {
      return snapshotCache.get(ledgerId);
    }

    const [{ data: todayTx, error: txErr }, { data: monthTx }, { data: ledgerAccounts }] = await Promise.all([
      supabase
        .from('transactions')
        .select('*')
        .eq('ledger_id', ledgerId)
        .gte('transacted_at', timeRange.startOfDayIso)
        .lte('transacted_at', timeRange.endOfDayIso)
        .order('transacted_at', { ascending: true }),
      supabase
        .from('transactions')
        .select('amount, type')
        .eq('ledger_id', ledgerId)
        .gte('transacted_at', timeRange.startOfMonthIso)
        .lte('transacted_at', timeRange.endOfDayIso),
      supabase
        .from('payment_accounts')
        .select('id, name, type')
        .eq('ledger_id', ledgerId),
    ]);

    if (txErr) {
      console.warn(`查詢帳本 (${ledgerId}) 今日交易失敗:`, txErr.message);
      snapshotCache.set(ledgerId, null);
      return null;
    }

    const accountMap = new Map();
    (ledgerAccounts || []).forEach(acc => {
      if (acc?.id) accountMap.set(acc.id, acc);
    });

    let monthExpense = 0;
    let monthIncome = 0;
    (monthTx || []).forEach(t => {
      const amt = Number(t.amount) || 0;
      if (t.type === 'expense') monthExpense += amt;
      else if (t.type === 'income') monthIncome += amt;
    });

    let todayExpense = 0;
    let todayIncome = 0;
    let todayExpenseCount = 0;
    let todayIncomeCount = 0;
    const memberExpenseMap = new Map();
    const detailedItems = [];

    (todayTx || []).forEach(t => {
      const amt = Number(t.amount) || 0;
      const cat = catMap.get(t.category_id) || { name: '其他', icon: '📝' };
      const payer = profileMap.get(t.paid_by) || profileMap.get(t.creator_id) || { display_name: '家人', avatar_url: '👤' };
      const cleanNote = cleanTransactionNote(t.note);
      const hasInvoice = hasInvoiceTag(t.note);
      const timeStr = formatTaiwanTimeHHmm(t.transacted_at);
      const paymentLabel = resolvePaymentLabel(t, accountMap);
      const merchant = (t.merchant || '').trim();

      if (t.type === 'expense') {
        todayExpense += amt;
        todayExpenseCount += 1;
        const cur = memberExpenseMap.get(payer.display_name) || { total: 0, count: 0, avatar: payer.avatar_url || '👤' };
        cur.total += amt;
        cur.count += 1;
        memberExpenseMap.set(payer.display_name, cur);

        detailedItems.push({
          type: 'expense',
          amount: amt,
          icon: cat.icon || '📝',
          name: cat.name || '其他',
          categoryName: cat.name || '其他',
          merchant,
          note: cleanNote,
          hasInvoice,
          payerName: payer.display_name,
          timeStr,
          paymentLabel,
        });
      } else if (t.type === 'income') {
        todayIncome += amt;
        todayIncomeCount += 1;
        detailedItems.push({
          type: 'income',
          amount: amt,
          icon: '💰',
          name: cat.name || '收入',
          categoryName: cat.name || '收入',
          merchant,
          note: cleanNote,
          hasInvoice,
          payerName: payer.display_name,
          timeStr,
          paymentLabel,
        });
      }
    });

    const snapshot = {
      todayExpense,
      todayIncome,
      todayBalance: todayIncome - todayExpense,
      todayCount: todayExpenseCount + todayIncomeCount,
      todayExpenseCount,
      todayIncomeCount,
      memberExpenseMap,
      detailedItems,
      monthExpense,
      monthBalance: monthIncome - monthExpense,
    };
    snapshotCache.set(ledgerId, snapshot);
    return snapshot;
  }

  return async function buildReportForRecipient(ledger, opts = {}) {
    if (!ledger || isExcludedDemoLedger(ledger)) return null;
    const snapshot = await getLedgerSnapshot(ledger.id);
    if (!snapshot) return null;

    const filterOpts = {
      mode: opts.mode || 'legacy',
      recipientUserIds: opts.recipientUserIds || [],
      recipientNames: opts.recipientNames || [],
      includeCreditCards: opts.includeCreditCards,
      includeMemos: opts.includeMemos,
    };

    const [billingAlerts, memoAlerts, timetableAlerts] = await Promise.all([
      checkCreditCardAlerts(supabase, ledger.id, timeRange.targetTwDate, profileMap, filterOpts),
      checkMemoAlerts(supabase, ledger.id, timeRange.targetTwDate, profileMap, filterOpts),
      checkTomorrowTimetableAlerts(
        supabase,
        ledger.id,
        timeRange.targetTwDate,
        profileMap,
        filterOpts,
        ledger.created_by || null
      ),
    ]);

    const memoCount =
      memoAlerts.todayMemos.length +
      memoAlerts.overdueMemos.length +
      memoAlerts.upcomingMemos.length;

    const omitSummary = opts.includeSummary === false;
    const quiet = isQuietDayReport({
      todayCount: omitSummary ? 0 : snapshot.todayCount,
      billingAlertsCount: billingAlerts.length,
      memoAlertsCount: memoCount,
    });

    if (opts.skipQuietDay && quiet) {
      return null;
    }

    return {
      ledgerName: ledger.name,
      formattedDate: timeRange.formattedDate,
      yearMonthStr: timeRange.yearMonthStr,
      ...snapshot,
      billingAlerts,
      memoAlerts,
      timetableAlerts,
      audienceLabel: opts.audienceLabel || '',
      omitSummary,
    };
  };
}

/**
 * 解析同位使用者（含同 auth_email）的所有 profile IDs 與姓名
 */
function resolveRecipientIdentity(bindingUserId, allProfiles) {
  const uids = new Set([bindingUserId]);
  const names = new Set();
  const baseProfile = allProfiles.find(p => p.id === bindingUserId);
  if (baseProfile?.display_name) names.add(baseProfile.display_name.trim());

  const email = (baseProfile?.auth_email || '').trim().toLowerCase();
  if (email && email.includes('@') && !email.endsWith('@family.local') && !email.includes('anonymous')) {
    allProfiles.forEach(p => {
      if (p.auth_email && p.auth_email.trim().toLowerCase() === email) {
        uids.add(p.id);
        if (p.display_name) names.add(p.display_name.trim());
      }
    });
  }
  return {
    recipientUserIds: Array.from(uids),
    recipientNames: Array.from(names),
  };
}

export async function main() {
  const { SUPABASE_URL, SUPABASE_KEY, LINE_CHANNEL_ACCESS_TOKEN, LINE_TARGET_ID, TARGET_LEDGER_ID } = getEnvConfig();

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.error('❌ 錯誤：未設定 SUPABASE_URL 或 SUPABASE_KEY 環境變數！');
    process.exit(1);
  }

  const supabase = createSupabaseBackendClient(SUPABASE_URL, SUPABASE_KEY);

  console.log('🚀 開始執行 Supabase Keep-Alive 防休眠與收支日報生成任務...');

  // 1. 【防休眠保活】透過真實 API 查詢 Supabase profiles
  const { data: pingProfiles, error: profileErr } = await supabase
    .from('profiles')
    .select('id, display_name')
    .limit(5);

  if (profileErr) {
    console.warn('⚠️ 查詢 profiles 時發生警示:', profileErr.message);
  } else {
    console.log(`✅ [Keep-Alive] 成功讀取 Supabase profiles (${pingProfiles?.length || 0} 筆)，防休眠存取已生效！`);
  }

  // 1.5 【容量瘦身】自動清理超過 30 天的交易回收桶過期快照（保留墓碑 ID 防舊裝置復活）
  try {
    const { data: purgeRes, error: purgeErr } = await supabase.rpc('secure_purge_expired_deleted_snapshots', {
      p_retention_days: 30,
    });
    if (purgeErr) {
      console.log('ℹ️ 過期刪除快照清理略過（資料庫尚未套用回收桶遷移腳本）:', purgeErr.message);
    } else if (purgeRes?.rows_affected > 0) {
      console.log(`🧹 已自動清理 ${purgeRes.rows_affected} 筆超過 30 天之過期刪除快照`);
    }
  } catch {}

  // 2. 取得共用參考表（分類、成員名冊）與時間區間
  const [{ data: categories }, { data: allProfiles }] = await Promise.all([
    supabase.from('categories').select('*'),
    supabase.from('profiles').select('*'),
  ]);

  const catMap = new Map();
  (categories || []).forEach(c => catMap.set(c.id, c));

  const profileMap = new Map();
  (allProfiles || []).forEach(p => profileMap.set(p.id, p));

  const timeRange = getTaiwanTimeRanges();
  const buildReportForRecipient = createLedgerReportBuilder({
    supabase,
    catMap,
    profileMap,
    timeRange,
  });

  // 3. 優先嘗試載入雲端 LINE 個人自主訂閱與家庭群組雙軌設定
  let cloudRoutingAvailable = false;
  let userBindings = [];
  let ledgerSubscriptions = [];
  let groupBindings = [];

  try {
    const [ubRes, subRes, gbRes] = await Promise.all([
      supabase.from('line_user_bindings').select('*'),
      supabase.from('line_ledger_subscriptions').select('*'),
      supabase.from('line_group_bindings').select('*'),
    ]);

    if (!ubRes.error && !subRes.error && !gbRes.error) {
      userBindings = ubRes.data || [];
      ledgerSubscriptions = subRes.data || [];
      groupBindings = gbRes.data || [];
      cloudRoutingAvailable = userBindings.length > 0 || groupBindings.length > 0;
      if (cloudRoutingAvailable) {
        console.log(
          `📡 [雲端雙軌日報] 偵測到 ${userBindings.length} 位個人 LINE 綁定、${groupBindings.length} 個家庭群組綁定，啟用動態隱私分流推播！`
        );
      } else {
        console.log('ℹ️ [雲端雙軌日報] 資料表已就緒但尚無正式綁定紀錄，暫沿用預設環境變數模式。');
      }
    } else {
      const msg = ubRes.error?.message || subRes.error?.message || gbRes.error?.message || '';
      console.log(`ℹ️ [相容模式] 雲端 LINE 訂閱表尚未建立或無權限讀取 (${msg})，沿用舊版環境變數模式。`);
    }
  } catch (err) {
    console.warn('⚠️ 檢查雲端訂閱設定時發生例外，安全降級至舊版模式:', err.message);
  }

  // =========================================================================
  // 模式一：雲端訂閱驅動雙軌推播（個人自主訂閱 ＋ 家庭群組公開播報）
  // =========================================================================
  if (cloudRoutingAvailable) {
    const [{ data: allLedgers }, { data: allMembers }] = await Promise.all([
      supabase.from('ledgers').select('id, name, created_by, created_at'),
      supabase.from('ledger_members').select('ledger_id, user_id'),
    ]);

    const ledgerMap = new Map();
    (allLedgers || []).forEach(l => {
      if (!isExcludedDemoLedger(l)) ledgerMap.set(l.id, l);
    });

    const ledgerMemberSetMap = new Map();
    (allMembers || []).forEach(m => {
      if (!ledgerMemberSetMap.has(m.ledger_id)) ledgerMemberSetMap.set(m.ledger_id, new Set());
      ledgerMemberSetMap.get(m.ledger_id).add(m.user_id);
    });

    let pushCount = 0;

    // 軌道 A：個人自主訂閱推播
    for (const ub of userBindings) {
      if (!ub.enabled || !ub.line_user_id) continue;

      const { recipientUserIds, recipientNames } = resolveRecipientIdentity(ub.user_id, allProfiles || []);
      const userSubs = ledgerSubscriptions.filter(s => s.user_id === ub.user_id && s.enabled);

      const userReports = [];
      for (const sub of userSubs) {
        const ledger = ledgerMap.get(sub.ledger_id);
        if (!ledger) continue;

        const memberSet = ledgerMemberSetMap.get(ledger.id) || new Set();
        const isStillMember =
          recipientUserIds.some(uid => memberSet.has(uid) || ledger.created_by === uid);
        if (!isStillMember) continue;

        const reportData = await buildReportForRecipient(ledger, {
          mode: 'user',
          recipientUserIds,
          recipientNames,
          includeSummary: sub.include_summary !== false,
          includeCreditCards: sub.include_credit_cards !== false,
          includeMemos: sub.include_memos !== false,
          skipQuietDay: Boolean(ub.skip_quiet_day),
          audienceLabel: '個人專屬',
        });

        if (reportData) userReports.push(reportData);
      }

      if (userReports.length === 0) {
        console.log(`🌙 [個人訂閱] ${ub.line_display_name || ub.user_id} 今日無須發送（未勾選或為安靜日）。`);
        continue;
      }

      const flexPayload = buildCarouselFlexMessage(userReports, '💖 甜心記帳本・您的專屬收支日報');
      const textPayload = buildCombinedTextMessage(userReports);
      console.log(`\n📤 準備發送給個人訂閱者「${ub.line_display_name || ub.user_id}」(${userReports.length} 本帳簿)...`);
      await sendLineMessage(ub.line_user_id, LINE_CHANNEL_ACCESS_TOKEN, flexPayload, textPayload);
      pushCount += 1;
    }

    // 軌道 B：家庭群組公開播報（強制隱藏 personal 私密備忘，信用卡依群組隱私開關決定）
    for (const gb of groupBindings) {
      if (!gb.enabled || !gb.line_group_id) continue;
      const ledger = ledgerMap.get(gb.ledger_id);
      if (!ledger) continue;

      const groupReport = await buildReportForRecipient(ledger, {
        mode: 'group',
        includeSummary: true,
        includeCreditCards: Boolean(gb.include_credit_cards),
        includeMemos: true,
        skipQuietDay: Boolean(gb.skip_quiet_day),
        audienceLabel: '家庭公開版',
      });

      if (!groupReport) {
        console.log(`🌙 [群組播報] 《${ledger.name}》今日為安靜日，已依設定略過群組推播。`);
        continue;
      }

      const flexPayload = buildFlexMessage(groupReport);
      const textPayload = buildTextMessage(groupReport);
      console.log(`\n📤 準備發送至家庭群組「${gb.group_name || ledger.name}」...`);
      await sendLineMessage(gb.line_group_id, LINE_CHANNEL_ACCESS_TOKEN, flexPayload, textPayload);
      pushCount += 1;
    }

    console.log(`🎉 雲端雙軌日報任務完成！本次共執行 ${pushCount} 次精準推播。`);
    return;
  }

  // =========================================================================
  // 模式二：舊版環境變數備援模式（未設任何雲端綁定時自動沿用，並自動排除示範帳本）
  // =========================================================================
  let ledgersToReport = [];
  if (TARGET_LEDGER_ID) {
    const { data: specificLedger } = await supabase
      .from('ledgers')
      .select('id, name')
      .eq('id', TARGET_LEDGER_ID)
      .maybeSingle();
    if (specificLedger && !isExcludedDemoLedger(specificLedger)) {
      ledgersToReport = [specificLedger];
    }
  } else {
    const { data: allLedgers } = await supabase
      .from('ledgers')
      .select('id, name, created_at')
      .order('created_at', { ascending: false });

    const realLedgers = (allLedgers || []).filter(l => !isExcludedDemoLedger(l));
    if (realLedgers.length === 1) {
      ledgersToReport = realLedgers;
    } else if (realLedgers.length > 1) {
      const realLedgerIds = new Set(realLedgers.map(l => l.id));
      const { data: recentTx } = await supabase
        .from('transactions')
        .select('ledger_id')
        .order('transacted_at', { ascending: false })
        .limit(20);

      const activeRow = (recentTx || []).find(r => realLedgerIds.has(r.ledger_id));
      const matched = activeRow && realLedgers.find(l => l.id === activeRow.ledger_id);
      ledgersToReport = [matched || realLedgers[0]];
    }
  }

  if (ledgersToReport.length === 0) {
    const fallbackText = [
      '💖 甜心記帳本 · 系統守護打卡',
      `📅 ${timeRange.formattedDate}`,
      '───────────────',
      '🌟 雲端資料庫 Keep-Alive 自動存取已順利完成！',
      '目前尚未建立雲端帳本或無交易資料，隨時打開 App 即可秒開使用～',
      '───────────────',
      '🏠 每一筆記錄，都是全家人的溫馨生活記憶。',
    ].join('\n');

    const fallbackFlex = {
      type: 'flex',
      altText: '💖 甜心記帳本・系統守護打卡',
      contents: {
        type: 'bubble',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#FFF1F2',
          paddingAll: '16px',
          contents: [
            { type: 'text', text: '💖 甜心記帳本', weight: 'bold', color: '#E11D48', size: 'sm' },
            { type: 'text', text: '系統守護打卡', weight: 'bold', size: 'lg', color: '#1C1917', margin: 'xs' },
            { type: 'text', text: `📅 ${timeRange.formattedDate}`, size: 'xs', color: '#78716C', margin: 'xs' },
          ],
        },
        body: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '16px',
          contents: [
            { type: 'text', text: '🌟 雲端資料庫 Keep-Alive 已順利完成！', weight: 'bold', size: 'sm', color: '#16A34A' },
            { type: 'text', text: '目前尚未建立雲端帳本或尚無交易，打開 App 即可秒開使用～', size: 'xs', color: '#64748B', margin: 'sm', wrap: true },
          ],
        },
      },
    };

    console.log('\n--- 日報預覽 ---\n' + fallbackText + '\n----------------');
    await sendLineMessage(LINE_TARGET_ID, LINE_CHANNEL_ACCESS_TOKEN, fallbackFlex, fallbackText);
    return;
  }

  for (const ledger of ledgersToReport) {
    console.log(`\n📊 正在彙整帳本「${ledger.name}」(${ledger.id}) 的收支數據...`);
    const reportData = await buildReportForRecipient(ledger, { mode: 'legacy' });
    if (!reportData) continue;

    if (reportData.billingAlerts.length > 0) {
      console.log(`💳 偵測到 ${reportData.billingAlerts.length} 則信用卡帳單出帳或繳款警戒提醒！`);
    }
    const memoCount =
      reportData.memoAlerts.todayMemos.length +
      reportData.memoAlerts.overdueMemos.length +
      reportData.memoAlerts.upcomingMemos.length;
    if (memoCount > 0) {
      console.log(
        `📌 偵測到 ${memoCount} 則生活記事待辦提醒 (今日: ${reportData.memoAlerts.todayMemos.length}, 逾期: ${reportData.memoAlerts.overdueMemos.length}, 預告: ${reportData.memoAlerts.upcomingMemos.length})！`
      );
    }

    const flexPayload = buildFlexMessage(reportData);
    const textPayload = buildTextMessage(reportData);

    console.log('\n--- 產生之純文字版預覽 ---\n' + textPayload + '\n------------------------\n');

    await sendLineMessage(LINE_TARGET_ID, LINE_CHANNEL_ACCESS_TOKEN, flexPayload, textPayload);
  }

  console.log('🎉 任務全部順利執行完畢！');
}

const isDirectCliRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectCliRun) {
  main().catch(err => {
    console.error('💥 任務執行失敗:', err);
    process.exit(1);
  });
}
