import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasInvoiceTag,
  cleanTransactionNote,
  formatTaiwanTimeHHmm,
  resolvePaymentLabel,
  stripBankPrefixFromCardName,
  groupAndSortBillingAlerts,
  buildFlexBubble,
  buildTextMessage,
} from '../daily-report.mjs';

function assertValidFlexTree(node, path = 'root') {
  assert.ok(node && typeof node === 'object', `${path} 應為物件`);
  if (node.type === 'text') {
    assert.equal(typeof node.text, 'string', `${path}.text 應為字串`);
    assert.ok(node.text.trim().length > 0, `${path}.text 不可為空字串`);
  }
  if (Array.isArray(node.contents)) {
    assert.ok(node.contents.length > 0, `${path}.contents 不可為空陣列`);
    node.contents.forEach((child, idx) => assertValidFlexTree(child, `${path}.contents[${idx}]`));
  }
}

describe('LINE 收支日報工具函式與排版測試', () => {
  it('hasInvoiceTag 與 cleanTransactionNote 應正確偵測並清理發票內部編碼', () => {
    const raw1 = '[🧾 HV-87576164|2026-12||pending|0|]';
    assert.equal(hasInvoiceTag(raw1), true);
    assert.equal(cleanTransactionNote(raw1), '');

    const raw2 = '晚餐買飲料\n鮮奶茶微糖 [📄 HV-79049445|2026-12|2903|pending|0|]';
    assert.equal(hasInvoiceTag(raw2), true);
    assert.equal(cleanTransactionNote(raw2), '晚餐買飲料 鮮奶茶微糖');

    const raw3 = '鮮乳 $92 [🧾 EF-59301284|2026-12||pending|0||cloud_imported|2026-11-29T12:00:00Z|載具]';
    assert.equal(hasInvoiceTag(raw3), true);
    assert.equal(cleanTransactionNote(raw3), '鮮乳 $92');

    const plain = '買給寶寶的冬衣';
    assert.equal(hasInvoiceTag(plain), false);
    assert.equal(cleanTransactionNote(plain), '買給寶寶的冬衣');
  });

  it('formatTaiwanTimeHHmm 應正確將 UTC ISO 時間換算為台灣時間 HH:mm', () => {
    assert.equal(formatTaiwanTimeHHmm('2026-12-06T04:18:00.000Z'), '12:18');
    assert.equal(formatTaiwanTimeHHmm('2026-12-06T16:05:00.000Z'), '00:05');
    assert.equal(formatTaiwanTimeHHmm('invalid-date'), '');
    assert.equal(formatTaiwanTimeHHmm(''), '');
  });

  it('resolvePaymentLabel 應正確組合現金、電子支付與信用卡名稱', () => {
    const accountMap = new Map([
      ['acc-fubon', { id: 'acc-fubon', name: '富邦momo卡', type: 'credit_card' }],
      ['acc-easy', { id: 'acc-easy', name: '爸爸悠遊卡', type: 'stored_value' }],
    ]);

    assert.equal(resolvePaymentLabel({ payment_method: 'cash' }, accountMap), '現金');
    assert.equal(resolvePaymentLabel({ payment_method: 'line_pay' }, accountMap), 'LINE Pay');
    assert.equal(
      resolvePaymentLabel({ payment_method: 'credit_card', account_id: 'acc-fubon' }, accountMap),
      '富邦momo卡'
    );
    assert.equal(
      resolvePaymentLabel({ payment_method: 'line_pay', account_id: 'acc-fubon' }, accountMap),
      'LINE Pay·富邦momo卡'
    );
    assert.equal(
      resolvePaymentLabel({ payment_method: 'stored_value', account_id: 'acc-easy' }, accountMap),
      '爸爸悠遊卡'
    );
  });

  it('stripBankPrefixFromCardName 應精簡同銀行重複前綴且保留卡別名稱', () => {
    assert.equal(stripBankPrefixFromCardName('富邦娃娃J卡', '台北富邦'), '娃娃J卡');
    assert.equal(stripBankPrefixFromCardName('富邦momo卡', '台北富邦'), 'momo卡');
    assert.equal(stripBankPrefixFromCardName('富邦數位生活卡', '台北富邦'), '數位生活卡');
    assert.equal(stripBankPrefixFromCardName('玉山Only卡', '玉山銀行'), 'Only卡');
    assert.equal(stripBankPrefixFromCardName('玉山Pi卡', '玉山銀行'), 'Pi卡');
  });

  it('groupAndSortBillingAlerts 應依持卡人×銀行×狀態合併並依緊急度排序', () => {
    const rawAlerts = [
      {
        type: 'due_soon',
        cardId: 'c1',
        cardName: '富邦娃娃J卡',
        bankName: '台北富邦',
        holderId: 'u-dad',
        holderName: '智爸',
        isShared: false,
        pendingTotal: 380,
        dueDateStr: '12/8',
        diffDays: 2,
      },
      {
        type: 'due_today',
        cardId: 'c2',
        cardName: '玉山Only卡',
        bankName: '玉山銀行',
        holderId: 'u-dad',
        holderName: '智爸',
        isShared: false,
        pendingTotal: 0,
        dueDateStr: '12/6',
        diffDays: 0,
      },
      {
        type: 'due_today',
        cardId: 'c3',
        cardName: '台新GoGo卡',
        bankName: '台新銀行',
        holderId: 'u-dad',
        holderName: '智爸',
        isShared: false,
        pendingTotal: 310,
        dueDateStr: '12/6',
        diffDays: 0,
      },
      {
        type: 'due_soon',
        cardId: 'c4',
        cardName: '富邦momo卡',
        bankName: '台北富邦',
        holderId: 'u-dad',
        holderName: '智爸',
        isShared: false,
        pendingTotal: 1112,
        dueDateStr: '12/8',
        diffDays: 2,
      },
      {
        type: 'due_soon',
        cardId: 'c5',
        cardName: '富邦數位生活卡',
        bankName: '台北富邦',
        holderId: 'u-dad',
        holderName: '智爸',
        isShared: false,
        pendingTotal: 0,
        dueDateStr: '12/8',
        diffDays: 2,
      },
      {
        type: 'due_today',
        cardId: 'c6',
        cardName: '玉山Pi卡',
        bankName: '玉山銀行',
        holderId: 'u-dad',
        holderName: '智爸',
        isShared: false,
        pendingTotal: 80,
        dueDateStr: '12/6',
        diffDays: 0,
      },
    ];

    const grouped = groupAndSortBillingAlerts(rawAlerts, { mode: 'user' });
    assert.equal(grouped.length, 3);

    // 1. 今日截止且金額較高：台新GoGo卡 (310)
    assert.equal(grouped[0].type, 'due_today');
    assert.equal(grouped[0].displayTitle, '台新GoGo卡');
    assert.equal(grouped[0].amountLabel, '約 NT$ 310');

    // 2. 今日截止：玉山銀行 (2張) (80)
    assert.equal(grouped[1].type, 'due_today');
    assert.equal(grouped[1].displayTitle, '玉山銀行 (2張)');
    assert.equal(grouped[1].shortCardList, 'Only卡、Pi卡');
    assert.equal(grouped[1].amountLabel, '約 NT$ 80');

    // 3. 即將到期：台北富邦 (3張) (1,492)
    assert.equal(grouped[2].type, 'due_soon');
    assert.equal(grouped[2].displayTitle, '台北富邦 (3張)');
    assert.equal(grouped[2].shortCardList, '娃娃J卡、momo卡、數位生活卡');
    assert.equal(grouped[2].amountLabel, '約 NT$ 1,492');

    // 群組模式或多持卡人應顯示持卡人名稱
    const groupModeAlerts = groupAndSortBillingAlerts(rawAlerts, { mode: 'group' });
    assert.equal(groupModeAlerts[0].displayTitle, '台新GoGo卡 (智爸)');
    assert.equal(groupModeAlerts[1].displayTitle, '玉山銀行 (2張) (智爸)');
  });

  it('buildFlexBubble 與 buildTextMessage 應正確渲染明細資訊、隱藏發票編碼並顯示分群帳單', () => {
    const billingAlerts = groupAndSortBillingAlerts(
      [
        {
          type: 'due_today',
          cardId: 'c2',
          cardName: '玉山Only卡',
          bankName: '玉山銀行',
          holderId: 'u-dad',
          holderName: '智爸',
          isShared: false,
          pendingTotal: 0,
          dueDateStr: '12/6',
          diffDays: 0,
        },
        {
          type: 'due_today',
          cardId: 'c6',
          cardName: '玉山Pi卡',
          bankName: '玉山銀行',
          holderId: 'u-dad',
          holderName: '智爸',
          isShared: false,
          pendingTotal: 80,
          dueDateStr: '12/6',
          diffDays: 0,
        },
        {
          type: 'due_soon',
          cardId: 'c1',
          cardName: '富邦娃娃J卡',
          bankName: '台北富邦',
          holderId: 'u-dad',
          holderName: '智爸',
          isShared: false,
          pendingTotal: 380,
          dueDateStr: '12/8',
          diffDays: 2,
        },
      ],
      { mode: 'user' }
    );

    const reportInput = {
      ledgerName: '幸福小窩',
      formattedDate: '2026/12/06 (日) · 05:20 發送',
      yearMonthStr: '12月',
      todayExpense: 2221,
      todayIncome: 0,
      todayBalance: -2221,
      todayCount: 7,
      todayExpenseCount: 7,
      memberExpenseMap: new Map([['瑩媽', { total: 2221, count: 7, avatar: '🐰' }]]),
      detailedItems: [
        {
          type: 'expense',
          amount: 1254,
          icon: '🛒',
          name: '生鮮超市',
          categoryName: '生鮮超市',
          merchant: '全聯福利中心',
          note: '',
          hasInvoice: true,
          payerName: '瑩媽',
          timeStr: '17:42',
          paymentLabel: '全支付·富邦momo卡',
        },
        {
          type: 'expense',
          amount: 50,
          icon: '🍲',
          name: '餐飲伙食',
          categoryName: '餐飲伙食',
          merchant: '',
          note: '[🧾 HV-87576164|2026-12||pending|0|]',
          hasInvoice: true,
          payerName: '瑩媽',
          timeStr: '18:05',
          paymentLabel: '現金',
        },
        {
          type: 'expense',
          amount: 145,
          icon: '🍲',
          name: '餐飲伙食',
          categoryName: '餐飲伙食',
          merchant: '麥當勞',
          note: '大麥克套餐 [🧾 AA-12345678|2026-12||pending|0|]',
          hasInvoice: true,
          payerName: '瑩媽',
          timeStr: '12:18',
          paymentLabel: 'LINE Pay',
        },
      ],
      monthExpense: 9446,
      monthBalance: -9446,
      billingAlerts,
      memoAlerts: { todayMemos: [], upcomingMemos: [], overdueMemos: [] },
      audienceLabel: '個人專屬',
    };

    const bubble = buildFlexBubble(reportInput);
    assertValidFlexTree(bubble.header, 'header');
    assertValidFlexTree(bubble.body, 'body');
    assertValidFlexTree(bubble.footer, 'footer');

    const flexJson = JSON.stringify(bubble);
    assert.ok(flexJson.includes('💸 今日總支出 (7筆)'));
    assert.ok(flexJson.includes('全聯福利中心'));
    assert.ok(flexJson.includes('17:42 · 瑩媽 · 生鮮超市 · 全支付·富邦momo卡 🧾'));
    assert.ok(flexJson.includes('大麥克套餐'));
    assert.ok(!flexJson.includes('pending|0|'));
    assert.ok(!flexJson.includes('HV-87576164'));
    assert.ok(flexJson.includes('🔴 今日繳款截止'));
    assert.ok(flexJson.includes('🟠 即將到期（12/8 · 剩 2 天）'));
    assert.ok(flexJson.includes('玉山銀行 (2張)'));

    const textMsg = buildTextMessage(reportInput);
    assert.ok(textMsg.includes('💸 今日總支出 (7筆)'));
    assert.ok(textMsg.includes('🛒 全聯福利中心  -NT$ 1,254'));
    assert.ok(textMsg.includes('17:42 · 瑩媽 · 生鮮超市 · 全支付·富邦momo卡 🧾'));
    assert.ok(textMsg.includes('備註：大麥克套餐'));
    assert.ok(!textMsg.includes('pending|0|'));
    assert.ok(textMsg.includes('🔴 今日繳款截止'));
    assert.ok(textMsg.includes('玉山銀行 (2張)｜約 NT$ 80'));
  });
});
