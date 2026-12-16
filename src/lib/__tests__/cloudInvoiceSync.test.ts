import {
  appendInvoiceItemsToNote,
  areInvoiceMerchantsEquivalent,
  buildDuplicatePairKey,
  buildLocalCloudInvoiceTransactedAtIso,
  buildMatchedCloudReviewDisplayText,
  buildMergeDuplicateCloudInvoiceUpdates,
  buildMergeDuplicateInvoiceToManualUpdates,
  buildPaperInvoiceBackfillUpdates,
  canMergeDuplicatePairInCurrentMode,
  canModifyTransactionInCurrentMode,
  canReviewCloudInvoiceTransaction,
  CLOUD_REVIEW_WINDOW_DAYS,
  DUPLICATE_DIFF_MERCHANT_MAX_DAYS,
  DUPLICATE_SCAN_DEFAULT_DAYS,
  extractCloudDismissedDuplicatePairKeys,
  extractLocalYmdFromIso,
  findAllPotentialDuplicateInvoicePairs,
  findExistingCarrierAccount,
  findManualBackfillCandidatesForPaperInvoice,
  findMatchingAccount,
  findMatchingTransaction,
  findPotentialDuplicateManualTransaction,
  findPotentialDuplicatePairForTransaction,
  formatCloudCarrierDisplayLabel,
  formatCloudInvoiceItemsToNote,
  getPendingCloudReviewTransactions,
  getPendingSyncPreviewItems,
  getRecentCloudSyncedTransactions,
  inferCloudInvoiceCategoryId,
  inferScannedInvoiceCategoryId,
  isPendingCloudReviewTransaction,
  matchesDuplicatePairMemberFilter,
  matchesDuplicatePairMonthFilter,
  mergeDismissedDuplicatePairKeys,
  parseLocalYmdToNoonMs,
  parseMofInvoiceCsv,
  processCloudInvoicesSync,
  shouldRecordMerchantToHistory,
  shouldShowDuplicatePairInCurrentMode,
  SyncProcessResult,
} from '../cloudInvoiceSync';
import { decodeInvoiceTag, resolveUpdatedTransactionInvoiceState } from '../invoice';
import { Category, CloudInvoiceItem, PaymentAccount, Profile, Transaction, CarrierRule } from '../../types/database';

describe('cloudInvoiceSync 智慧比對引擎測試', () => {
  const mockAccounts: PaymentAccount[] = [
    {
      id: 'acc_easycard_dad',
      ledger_id: 'ledger_1',
      name: '智市民卡',
      type: 'stored_value',
      user_id: 'user_dad',
      card_number: '1000419002328227',
      balance: 418,
      sort_order: 1,
      created_at: '2026-01-01',
    },
    {
      id: 'acc_cc_mom',
      ledger_id: 'ledger_1',
      name: '雅媽國泰 CUBE 卡',
      type: 'credit_card',
      user_id: 'user_mom',
      last_four_digits: '8829',
      balance: 0,
      sort_order: 2,
      created_at: '2026-01-01',
    },
  ];

  const mockMembers: Profile[] = [
    { id: 'user_dad', display_name: '智爸' },
    { id: 'user_mom', display_name: '雅媽' },
  ];

  describe('findMatchingAccount 卡號智慧比對', () => {
    it('應能透過完整 16 碼悠遊卡號精準命中智市民卡', () => {
      const match = findMatchingAccount('1000419002328227', '1K0001', mockAccounts);
      expect(match).toBeDefined();
      expect(match?.id).toBe('acc_easycard_dad');
      expect(match?.user_id).toBe('user_dad');
    });

    it('應能透過含遮罩的信用卡號（末四碼 8829）精準命中雅媽 CUBE 卡', () => {
      const match = findMatchingAccount('4147-****-****-8829', '2G0001', mockAccounts);
      expect(match).toBeDefined();
      expect(match?.id).toBe('acc_cc_mom');
      expect(match?.user_id).toBe('user_mom');
    });

    it('應能支援單一卡片帳戶綁定多組載具代碼（以逗號分隔）', () => {
      const accountsWithTokens: PaymentAccount[] = [
        {
          id: 'acc_jko_dad',
          ledger_id: 'ledger_1',
          name: '智爸台新街口卡',
          type: 'credit_card',
          user_id: 'user_dad',
          card_number: '356558hkku998127, 421378e+UI7812',
          last_four_digits: '5566',
          balance: 0,
          sort_order: 3,
          created_at: '2026-01-01',
        },
      ];

      // 比對第一組代碼
      const match1 = findMatchingAccount('356558hkku998127', '2G0001', accountsWithTokens);
      expect(match1).toBeDefined();
      expect(match1?.id).toBe('acc_jko_dad');

      // 比對第二組代碼
      const match2 = findMatchingAccount('421378e+UI7812', '2G0001', accountsWithTokens);
      expect(match2).toBeDefined();
      expect(match2?.id).toBe('acc_jko_dad');
    });

    it('若無符合卡號應回傳 undefined', () => {
      const match = findMatchingAccount('9999-9999-9999-9999', '2G0001', mockAccounts);
      expect(match).toBeUndefined();
    });

    it('應支援不分大小寫比對網購與會員載具代碼及 Email 載具', () => {
      const carrierAccounts: PaymentAccount[] = [
        {
          id: 'acc_uniopen',
          ledger_id: 'ledger_1',
          name: 'uniopen會員載具',
          type: 'carrier',
          user_id: 'user_dad',
          card_number: 'GID37899791210110',
          balance: 0,
          sort_order: 1,
          created_at: '2026-01-01',
        },
        {
          id: 'acc_email',
          ledger_id: 'ledger_1',
          name: '跨境電商電子郵件載具',
          type: 'carrier',
          user_id: 'user_dad',
          card_number: 'MattYu09@gmail.com',
          balance: 0,
          sort_order: 2,
          created_at: '2026-01-01',
        },
      ];

      expect(findMatchingAccount('gid37899791210110', '3J0002', carrierAccounts)?.id).toBe('acc_uniopen');
      expect(findMatchingAccount('mattyu09@gmail.com', 'email', carrierAccounts)?.id).toBe('acc_email');
    });
  });

  describe('findExistingCarrierAccount 網購會員載具防重複比對', () => {
    const carrierAccounts: PaymentAccount[] = [
      ...mockAccounts,
      {
        id: 'acc_uniopen_dad',
        ledger_id: 'ledger_1',
        name: 'uniopen會員載具',
        type: 'carrier',
        user_id: 'user_dad',
        card_number: 'GID37899791210110',
        balance: 0,
        sort_order: 3,
        created_at: '2026-01-01',
      },
      {
        id: 'acc_other_ledger_uniopen',
        ledger_id: 'ledger_2',
        name: 'uniopen會員載具',
        type: 'carrier',
        user_id: 'user_mom',
        card_number: 'GID37899791210110',
        balance: 0,
        sort_order: 1,
        created_at: '2026-01-01',
      },
      {
        id: 'acc_physical_same_code',
        ledger_id: 'ledger_1',
        name: '實體悠遊卡',
        type: 'stored_value',
        user_id: 'user_dad',
        card_number: '1000419002328227',
        balance: 100,
        sort_order: 4,
        created_at: '2026-01-01',
      },
    ];

    it('同帳本相同載具代碼（忽略大小寫與前後空白）應命中既有載具帳戶', () => {
      const hit = findExistingCarrierAccount(carrierAccounts, '  gid37899791210110  ', 'ledger_1');
      expect(hit?.id).toBe('acc_uniopen_dad');
    });

    it('不同帳本相同載具代碼不應誤判命中', () => {
      const hit = findExistingCarrierAccount(carrierAccounts, 'GID37899791210110', 'ledger_3');
      expect(hit).toBeUndefined();
    });

    it('同代碼但非 carrier 類型的實體卡片不應被視為重複網購載具', () => {
      const hit = findExistingCarrierAccount(carrierAccounts, '1000419002328227', 'ledger_1');
      expect(hit).toBeUndefined();
    });
  });

  describe('findMatchingTransaction 既有手動交易媒合', () => {
    const existingTransactions: Transaction[] = [
      {
        id: 'tx_1',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_coffee',
        amount: 45,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-11-05T08:30:00.000Z',
        merchant: '全家',
        note: '我和老王喝咖啡',
        is_settled: true,
        created_at: '2026-11-05T08:30:00.000Z',
      },
    ];

    it('金額相同、日期相同且店家相近時，應成功媒合', () => {
      const invoice: CloudInvoiceItem = {
        invoiceNumber: 'EF-21608064',
        invoiceDate: '2026-11-05',
        sellerName: '全家便利商店 忠孝店',
        amount: 45,
        randomCode: '8821',
      };

      const match = findMatchingTransaction(invoice, existingTransactions);
      expect(match).toBeDefined();
      expect(match?.id).toBe('tx_1');
    });

    it('金額不同時絕對不應媒合', () => {
      const invoice: CloudInvoiceItem = {
        invoiceNumber: 'EF-99999999',
        invoiceDate: '2026-11-05',
        sellerName: '全家便利商店 忠孝店',
        amount: 55,
      };

      const match = findMatchingTransaction(invoice, existingTransactions);
      expect(match).toBeUndefined();
    });

    it('日期差距超過 2 天時（-2 天且無發票號碼）不應媒合', () => {
      const invoice: CloudInvoiceItem = {
        invoiceNumber: 'EF-21608064',
        invoiceDate: '2026-11-01',
        sellerName: '全家便利商店 忠孝店',
        amount: 45,
      };

      const match = findMatchingTransaction(invoice, existingTransactions);
      expect(match).toBeUndefined();
    });

    it('週六手動記帳台灣電力公司，週一開立台電發票（+2 天）應成功媒合', () => {
      const taipowerTxs: Transaction[] = [
        {
          id: 'tx_taipower_sat',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_utility',
          amount: 1382,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-28T12:00:00.000Z',
          merchant: '台灣電力公司',
          note: '[2-5樓電費] 2026年 10~11月期',
          is_settled: true,
          created_at: '2026-11-28T12:00:00.000Z',
        },
      ];

      const invoice: CloudInvoiceItem = {
        invoiceNumber: 'HN-19506627',
        invoiceDate: '2026-11-30',
        sellerName: '台灣電力股份有限公司',
        sellerTaxId: '03795904',
        amount: 1382,
      };

      const match = findMatchingTransaction(invoice, taipowerTxs);
      expect(match?.id).toBe('tx_taipower_sat');
    });

    it('同店家發票晚開 +7 天應成功媒合，晚開 +8 天則不應媒合', () => {
      const taipowerTxs: Transaction[] = [
        {
          id: 'tx_taipower_base',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_utility',
          amount: 1382,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-28T12:00:00.000Z',
          merchant: '台灣電力公司',
          is_settled: true,
          created_at: '2026-11-28T12:00:00.000Z',
        },
      ];

      const plus7Match = findMatchingTransaction(
        {
          invoiceNumber: 'HN-19506627',
          invoiceDate: '2026-12-05',
          sellerName: '台電',
          amount: 1382,
        },
        taipowerTxs
      );
      expect(plus7Match?.id).toBe('tx_taipower_base');

      const plus8Match = findMatchingTransaction(
        {
          invoiceNumber: 'HN-19506627',
          invoiceDate: '2026-12-06',
          sellerName: '台電',
          amount: 1382,
        },
        taipowerTxs
      );
      expect(plus8Match).toBeUndefined();
    });

    it('同店家但發票早於記帳 -2 天時不應媒合（僅限 -1 ～ +7 天）', () => {
      const taipowerTxs: Transaction[] = [
        {
          id: 'tx_taipower_base',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_utility',
          amount: 1382,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-28T12:00:00.000Z',
          merchant: '台灣電力公司',
          is_settled: true,
          created_at: '2026-11-28T12:00:00.000Z',
        },
      ];

      const minus2Match = findMatchingTransaction(
        {
          invoiceNumber: 'HN-19506627',
          invoiceDate: '2026-11-26',
          sellerName: '台電',
          amount: 1382,
        },
        taipowerTxs
      );
      expect(minus2Match).toBeUndefined();
    });

    it('店家不同或未填店家時，發票晚開 +2 天不應媒合（維持 ±1 天嚴格限制）', () => {
      const txs: Transaction[] = [
        {
          id: 'tx_diff_merchant',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_utility',
          amount: 1382,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-28T12:00:00.000Z',
          merchant: '中華電信',
          is_settled: true,
          created_at: '2026-11-28T12:00:00.000Z',
        },
        {
          id: 'tx_empty_merchant',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_utility',
          amount: 1382,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-28T12:00:00.000Z',
          merchant: '',
          is_settled: true,
          created_at: '2026-11-28T12:00:00.000Z',
        },
      ];

      const match = findMatchingTransaction(
        {
          invoiceNumber: 'HN-19506627',
          invoiceDate: '2026-11-30',
          sellerName: '台電',
          amount: 1382,
        },
        txs
      );
      expect(match).toBeUndefined();
    });

    it('同時存在 11/28 與 11/30 兩筆同金額同店家紀錄時，11/30 發票應優先媒合日期最接近的 11/30 紀錄', () => {
      const txs: Transaction[] = [
        {
          id: 'tx_1128',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_utility',
          amount: 1382,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-28T12:00:00.000Z',
          merchant: '台灣電力公司',
          is_settled: true,
          created_at: '2026-11-28T12:00:00.000Z',
        },
        {
          id: 'tx_1130',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_utility',
          amount: 1382,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-30T12:00:00.000Z',
          merchant: '台灣電力公司',
          is_settled: true,
          created_at: '2026-11-30T12:00:00.000Z',
        },
      ];

      const match = findMatchingTransaction(
        {
          invoiceNumber: 'HN-19506627',
          invoiceDate: '2026-11-30',
          sellerName: '台電',
          amount: 1382,
        },
        txs
      );
      expect(match?.id).toBe('tx_1130');
    });

    it('雙方皆有明確店家名稱但完全不吻合且無同卡／備註佐證時，絕不誤配（鮮堡漢堡 vs 日月亭停車費）', () => {
      const txs: Transaction[] = [
        {
          id: 'tx_burger',
          ledger_id: 'ledger_1',
          creator_id: 'user_mom',
          category_id: 'cat_dining',
          amount: 125,
          type: 'expense',
          paid_by: 'user_mom',
          transacted_at: '2026-11-21T09:09:37.87+00:00',
          merchant: '鮮堡漢堡',
          note: '',
          payment_method: 'cash',
          is_settled: false,
          created_at: '2026-11-21T09:09:38.252Z',
        },
      ];

      const parkingInv: CloudInvoiceItem = {
        invoiceNumber: 'HR-47670660',
        invoiceDate: '2026-11-21',
        sellerName: '日月亭股份有限公司三軍總醫院內湖院區營業所',
        sellerTaxId: '00647638',
        amount: 125,
        carrierType: '3J0002',
        carrierNo: '/R-VNORQ',
        items: [{ name: '停車費', quantity: 1, unit_price: 125, amount: 125 }],
      };

      const match = findMatchingTransaction(parkingInv, txs);
      expect(match).toBeUndefined();
    });

    it('手動記帳未填店家名稱時，同日同金額應正常放行媒合補齊', () => {
      const txs: Transaction[] = [
        {
          id: 'tx_no_merchant',
          ledger_id: 'ledger_1',
          creator_id: 'user_mom',
          category_id: 'cat_dining',
          amount: 125,
          type: 'expense',
          paid_by: 'user_mom',
          transacted_at: '2026-11-21T12:00:00.000Z',
          merchant: '',
          note: '',
          payment_method: 'cash',
          is_settled: false,
          created_at: '2026-11-21T12:00:00.000Z',
        },
      ];

      const parkingInv: CloudInvoiceItem = {
        invoiceNumber: 'HR-47670660',
        invoiceDate: '2026-11-21',
        sellerName: '日月亭股份有限公司三軍總醫院內湖院區營業所',
        amount: 125,
        items: [{ name: '停車費', quantity: 1, unit_price: 125, amount: 125 }],
      };

      const match = findMatchingTransaction(parkingInv, txs);
      expect(match?.id).toBe('tx_no_merchant');
    });

    it('異店同日同金額但有同一張實體信用卡佐證時，應允許媒合補齊', () => {
      const txs: Transaction[] = [
        {
          id: 'tx_same_card',
          ledger_id: 'ledger_1',
          creator_id: 'user_mom',
          category_id: 'cat_dining',
          amount: 155,
          type: 'expense',
          paid_by: 'user_mom',
          transacted_at: '2026-11-21T12:00:00.000Z',
          merchant: '三總午餐',
          payment_method: 'credit_card',
          account_id: 'acc_cc_mom',
          is_settled: false,
          created_at: '2026-11-21T12:00:00.000Z',
        },
      ];

      const inv: CloudInvoiceItem = {
        invoiceNumber: 'HV-91718619',
        invoiceDate: '2026-11-21',
        sellerName: '好食城實業社',
        amount: 155,
        carrierType: '2G0001',
        carrierNo: '4147-****-****-8829',
        items: [{ name: '中式快餐', quantity: 1, unit_price: 155, amount: 155 }],
      };

      const matchedAcc = mockAccounts.find(a => a.id === 'acc_cc_mom');
      const match = findMatchingTransaction(inv, txs, matchedAcc);
      expect(match?.id).toBe('tx_same_card');
    });

    it('異店同日同金額但原交易備註含有發票品項關鍵字時，應允許媒合補齊', () => {
      const txs: Transaction[] = [
        {
          id: 'tx_note_hint',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_traffic',
          amount: 125,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-21T12:00:00.000Z',
          merchant: '三總外出',
          note: '停車',
          payment_method: 'cash',
          is_settled: false,
          created_at: '2026-11-21T12:00:00.000Z',
        },
      ];

      const parkingInv: CloudInvoiceItem = {
        invoiceNumber: 'HR-47670660',
        invoiceDate: '2026-11-21',
        sellerName: '日月亭股份有限公司三軍總醫院內湖院區營業所',
        amount: 125,
        items: [{ name: '停車費', quantity: 1, unit_price: 125, amount: 125 }],
      };

      const match = findMatchingTransaction(parkingInv, txs);
      expect(match?.id).toBe('tx_note_hint');
    });
  });

  describe('processCloudInvoicesSync 整批同步處理', () => {
    it('應能將媒合到的交易進行自動補齊，並將未媒合的發票以卡號所屬成員建立新交易', () => {
      const existingTransactions: Transaction[] = [
        {
          id: 'tx_coffee',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 45,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-05T08:20:00.000Z',
          merchant: '全家',
          note: '手動記帳備註',
          is_settled: true,
          created_at: '2026-11-05',
        },
      ];

      const cloudInvoices: CloudInvoiceItem[] = [
        // 發票 1：應媒合 tx_coffee
        {
          invoiceNumber: 'EF-21608064',
          invoiceDate: '2026-11-05',
          sellerName: '全家便利商店 忠孝店',
          amount: 45,
          carrierType: '1K0001',
          carrierNo: '1000419002328227',
          randomCode: '8821',
          items: [{ name: '大杯拿鐵', quantity: 1, unit_price: 45, amount: 45 }],
        },
        // 發票 2：全聯全新發票（刷雅媽信用卡），應全新建立並指派給雅媽
        {
          invoiceNumber: 'EF-59301284',
          invoiceDate: '2026-11-05',
          sellerName: '全聯福利中心 成功店',
          amount: 350,
          carrierType: '2G0001',
          carrierNo: '4147-****-****-8829',
          randomCode: '4392',
          items: [{ name: '鮮乳', quantity: 1, unit_price: 350, amount: 350 }],
        },
      ];

      const result = processCloudInvoicesSync(
        cloudInvoices,
        existingTransactions,
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );

      // 驗證統計
      expect(result.stats.totalInvoices).toBe(2);
      expect(result.stats.updatedCount).toBe(1);
      expect(result.stats.newCount).toBe(1);

      // 驗證更新的交易：保留原本手寫備註並換行附加發票明細，保留分類，填入發票號碼與標籤
      const updated = result.updatedTransactions[0];
      expect(updated.transactionId).toBe('tx_coffee');
      expect(updated.updates.invoice_number).toBe('EF-21608064');
      expect(updated.updates.invoice_sync_status).toBe('matched_cloud');
      expect(updated.updates.cloud_carrier_name).toBe('智市民卡');
      expect(updated.updates.note).toBe('手動記帳備註\n發票明細：大杯拿鐵 $45');
      expect(updated.changedFields).toContain('品項備註');
      expect(updated.original.note).toBe('手動記帳備註');
      expect(updated.original.category_id).toBe('cat_dining');

      // 驗證新建立的交易：自動指派給雅媽、店家去贅字為全聯，並於備註寫入帶金額之品項文字
      const newTx = result.newTransactions[0];
      expect(newTx.data.invoice_number).toBe('EF-59301284');
      expect(newTx.data.merchant).toBe('全聯');
      expect(newTx.data.paid_by).toBe('user_mom'); // 核心需求：依卡片來源歸給雅媽！
      expect(newTx.data.account_id).toBe('acc_cc_mom');
      expect(newTx.data.invoice_sync_status).toBe('cloud_imported');
      expect(newTx.data.note).toBe('鮮乳 $350');
    });

    it('週六手動記台電電費後週一開立雲端發票匯入，應自動補齊既有紀錄而非重複新增', () => {
      const existingTransactions: Transaction[] = [
        {
          id: 'tx_taipower_manual',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_utility',
          amount: 1382,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-28T12:00:00.000Z',
          merchant: '台灣電力公司',
          payment_method: 'credit_card',
          account_id: 'acc_jko_dad',
          note: '[2-5樓電費] 2026年 10~11月期',
          is_settled: true,
          created_at: '2026-11-28T12:00:00.000Z',
        },
      ];

      const cloudInvoices: CloudInvoiceItem[] = [
        {
          invoiceNumber: 'HN-19506627',
          invoiceDate: '2026-11-30',
          sellerName: '台灣電力股份有限公司',
          sellerTaxId: '03795904',
          amount: 1382,
          carrierType: '3J0002',
          carrierNo: '/ABC+123',
          items: [{ name: '電費', quantity: 1, unit_price: 1382, amount: 1382 }],
        },
      ];

      const result = processCloudInvoicesSync(
        cloudInvoices,
        existingTransactions,
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );

      expect(result.stats.updatedCount).toBe(1);
      expect(result.stats.newCount).toBe(0);

      const updated = result.updatedTransactions[0];
      expect(updated.transactionId).toBe('tx_taipower_manual');
      expect(updated.updates.invoice_number).toBe('HN-19506627');
      expect(updated.updates.invoice_sync_status).toBe('matched_cloud');
      expect(updated.updates.note).toBe('[2-5樓電費] 2026年 10~11月期\n發票明細：電費 $1382');
      expect(updated.updates.paid_by).toBeUndefined();
      expect(updated.updates.category_id).toBeUndefined();
      expect(updated.original.category_id).toBe('cat_utility');
    });

    it('整批同步遇到同日同金額但異店發票（鮮堡漢堡 vs 日月亭停車費）時，應保留原紀錄並獨立新增停車費交易', () => {
      const existingTransactions: Transaction[] = [
        {
          id: 'tx_burger',
          ledger_id: 'ledger_1',
          creator_id: 'user_mom',
          category_id: 'cat_dining',
          amount: 125,
          type: 'expense',
          paid_by: 'user_mom',
          transacted_at: '2026-11-21T09:09:37.87+00:00',
          merchant: '鮮堡漢堡',
          note: '',
          payment_method: 'cash',
          is_settled: false,
          created_at: '2026-11-21T09:09:38.252Z',
        },
      ];

      const cloudInvoices: CloudInvoiceItem[] = [
        {
          invoiceNumber: 'HR-47670660',
          invoiceDate: '2026-11-21',
          sellerName: '日月亭股份有限公司三軍總醫院內湖院區營業所',
          sellerTaxId: '00647638',
          amount: 125,
          carrierType: '3J0002',
          carrierNo: '/R-VNORQ',
          items: [{ name: '停車費', quantity: 1, unit_price: 125, amount: 125 }],
        },
      ];

      const result = processCloudInvoicesSync(
        cloudInvoices,
        existingTransactions,
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );

      expect(result.stats.updatedCount).toBe(0);
      expect(result.stats.newCount).toBe(1);
      expect(result.newTransactions[0].data.invoice_number).toBe('HR-47670660');
      expect(result.newTransactions[0].data.merchant).toBe('日月亭');
      expect(result.newTransactions[0].data.note).toBe('停車費 $125');
    });

    it('媒合補齊既有交易時若原備註為空應補上品項金額文字，若僅含發票標籤亦應補上且不覆蓋手寫備註', () => {
      const existingTransactions: Transaction[] = [
        {
          id: 'tx_empty_note',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 160,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-06T12:00:00.000Z',
          merchant: '全聯',
          note: '[🧾 |2026-11||pending|0|]',
          is_settled: true,
          created_at: '2026-11-06',
        },
        {
          id: 'tx_manual_note',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 90,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-06T12:00:00.000Z',
          merchant: '星巴克',
          note: '請同事喝咖啡',
          is_settled: true,
          created_at: '2026-11-06',
        },
      ];

      const cloudInvoices: CloudInvoiceItem[] = [
        {
          invoiceNumber: 'EF-11112222',
          invoiceDate: '2026-11-06',
          sellerName: '全聯福利中心',
          amount: 160,
          carrierType: '3J0002',
          carrierNo: '/ABC+123',
          items: [
            { name: '鮮乳', quantity: 1, unit_price: 92, amount: 92 },
            { name: '洗選紅蛋', quantity: 1, unit_price: 68, amount: 68 },
          ],
        },
        {
          invoiceNumber: 'EF-33334444',
          invoiceDate: '2026-11-06',
          sellerName: '星巴克',
          amount: 90,
          carrierType: '3J0002',
          carrierNo: '/ABC+123',
          items: [
            { name: '拿鐵', quantity: 2, unit_price: 45, amount: 90 },
          ],
        },
      ];

      const result = processCloudInvoicesSync(
        cloudInvoices,
        existingTransactions,
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );

      const emptyUpdated = result.updatedTransactions.find(u => u.transactionId === 'tx_empty_note');
      const manualUpdated = result.updatedTransactions.find(u => u.transactionId === 'tx_manual_note');

      expect(emptyUpdated?.updates.note).toBe('鮮乳 $92、洗選紅蛋 $68');
      expect(emptyUpdated?.changedFields).toContain('品項備註');
      expect(manualUpdated?.updates.note).toBe('請同事喝咖啡\n發票明細：拿鐵 x2 $90');
      expect(manualUpdated?.changedFields).toContain('品項備註');
      expect(manualUpdated?.original.note).toBe('請同事喝咖啡');

      expect(formatCloudInvoiceItemsToNote([
        { name: '拿鐵', quantity: 2, unit_price: 45, amount: 90 },
        { name: '123', quantity: 1, unit_price: 10, amount: 10 },
      ])).toBe('拿鐵 x2 $90');
    });

    it('若已存在過去匯入過之發票，應自動標記防重且不重複新增', () => {
      const existingTransactions: Transaction[] = [
        {
          id: 'tx_already_synced',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 848,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-09-01T12:00:00.000Z',
          merchant: '全聯實業股份有限公司大溪文化分公司',
          invoice_number: 'EU46266518',
          invoice_sync_status: 'cloud_imported',
          cloud_synced_at: '2026-10-01T10:00:00.000Z',
          is_settled: true,
          created_at: '2026-10-01',
        },
      ];

      const invoices: CloudInvoiceItem[] = [
        {
          invoiceNumber: 'EU46266518',
          invoiceDate: '2026-09-01',
          sellerName: '全聯實業股份有限公司大溪文化分公司',
          amount: 848,
          carrierType: '3J0002',
          carrierNo: '/R-VNORQ',
        },
      ];

      const result = processCloudInvoicesSync(
        invoices,
        existingTransactions,
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );

      expect(result.stats.totalInvoices).toBe(1);
      expect(result.stats.alreadySyncedCount).toBe(1);
      expect(result.stats.updatedCount).toBe(0);
      expect(result.stats.newCount).toBe(0);
      expect(result.updatedTransactions[0].isAlreadySynced).toBe(true);
    });

    it('若發票含有未建檔之卡片載具，應正確彙整至 unregisteredCarriers', () => {
      const invoices: CloudInvoiceItem[] = [
        {
          invoiceNumber: 'IP-12345678',
          invoiceDate: '2026-09-05',
          sellerName: '高雄捷運',
          amount: 35,
          carrierType: '1H0001',
          carrierName: '一卡通',
          carrierNo: '0123456789012345',
        },
      ];

      const result = processCloudInvoicesSync(
        invoices,
        [],
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );

      expect(result.unregisteredCarriers.length).toBe(1);
      expect(result.unregisteredCarriers[0].carrierNo).toBe('0123456789012345');
      expect(result.unregisteredCarriers[0].carrierName).toBe('一卡通');
      expect(result.unregisteredCarriers[0].invoiceCount).toBe(1);
      expect(result.unregisteredCarriers[0].totalAmount).toBe(35);
    });

    it('發票若命中載具分流規則（隱喻的第三張卡），應自動指派成員且不列入未建檔載具', () => {
      const mockRules: CarrierRule[] = [
        {
          id: 'rule_shopee_mom',
          ledger_id: 'ledger_1',
          carrier_no: '16729177',
          carrier_name: '【樂購蝦皮】載具',
          user_id: 'user_mom',
          created_at: '2026-01-01',
          updated_at: '2026-01-01',
        },
        {
          id: 'rule_psn_dad',
          ledger_id: 'ledger_1',
          carrier_no: 'mattyu09@gmail.com',
          carrier_name: 'PSN跨境電商',
          user_id: 'user_dad',
          account_id: 'acc_cc_mom', // 假設綁定媽媽的卡扣款
          created_at: '2026-01-01',
          updated_at: '2026-01-01',
        },
      ];

      const invoices: CloudInvoiceItem[] = [
        {
          invoiceNumber: 'SP-11112222',
          invoiceDate: '2026-09-10',
          sellerName: '樂購蝦皮拍賣',
          amount: 520,
          carrierNo: '16729177',
          carrierName: '蝦皮購物載具',
        },
        {
          invoiceNumber: 'PS-33334444',
          invoiceDate: '2026-09-11',
          sellerName: 'Sony Interactive Entertainment',
          amount: 1490,
          carrierNo: 'mattyu09@gmail.com',
          carrierName: '跨境電商載具',
        },
      ];

      const result = processCloudInvoicesSync(
        invoices,
        [],
        mockAccounts,
        mockMembers,
        'user_dad', // 預設付費人是智爸
        'ledger_1',
        'cat_general',
        mockRules
      );

      // 1. 蝦皮發票應指派給雅媽 (user_mom)
      const shopeeTx = result.newTransactions.find(t => t.data.invoice_number === 'SP-11112222');
      expect(shopeeTx).toBeDefined();
      expect(shopeeTx?.data.paid_by).toBe('user_mom');

      // 2. PSN 發票應指派給智爸 (user_dad)，且關聯指定帳戶 (acc_cc_mom)
      const psnTx = result.newTransactions.find(t => t.data.invoice_number === 'PS-33334444');
      expect(psnTx).toBeDefined();
      expect(psnTx?.data.paid_by).toBe('user_dad');
      expect(psnTx?.data.account_id).toBe('acc_cc_mom');

      // 3. 兩筆發票都命中規則，未註冊載具清單應為空！
      expect(result.unregisteredCarriers.length).toBe(0);
    });

    it('發票若命中 PaymentAccount 中的網購會員載具卡 (type: carrier)，應自動分流成員且不關聯扣款帳戶', () => {
      const accountsWithCarrier: PaymentAccount[] = [
        ...mockAccounts,
        {
          id: 'acc_carrier_shopee',
          ledger_id: 'ledger_1',
          name: '【樂購蝦皮】載具',
          type: 'carrier',
          user_id: 'user_mom',
          card_number: '16729177',
          balance: 0,
          sort_order: 4,
          created_at: '2026-01-01',
        },
      ];

      const invoices: CloudInvoiceItem[] = [
        {
          invoiceNumber: 'SP-88889999',
          invoiceDate: '2026-09-12',
          sellerName: '蝦皮購物嚴選',
          amount: 880,
          carrierNo: '16729177',
          carrierName: '蝦皮會員載具',
        },
      ];

      const result = processCloudInvoicesSync(
        invoices,
        [],
        accountsWithCarrier,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );

      const tx = result.newTransactions.find(t => t.data.invoice_number === 'SP-88889999');
      expect(tx).toBeDefined();
      expect(tx?.data.paid_by).toBe('user_mom'); // 自動分流給雅媽
      expect(tx?.data.cloud_carrier_name).toBe('【樂購蝦皮】載具');
      expect(tx?.data.account_id).toBeUndefined(); // 網購載具不作為金融扣款帳戶
      expect(result.unregisteredCarriers.length).toBe(0);
    });

    it('同批發票若有大小寫或空白差異之未登記載具代碼應合併為 1 筆，且登記載具重算後應立即移出未登記清單', () => {
      const invoices: CloudInvoiceItem[] = [
        {
          invoiceNumber: 'UN-11112222',
          invoiceDate: '2026-11-10',
          sellerName: '統一超商',
          amount: 85,
          carrierNo: 'GID37899791210110',
          carrierName: 'uniopen會員載具',
        },
        {
          invoiceNumber: 'UN-33334444',
          invoiceDate: '2026-11-11',
          sellerName: '康是美',
          amount: 199,
          carrierNo: ' gid37899791210110 ',
          carrierName: 'uniopen會員載具',
        },
      ];

      // 登記前：同一載具僅應彙整為 1 筆未登記項目
      const beforeBind = processCloudInvoicesSync(
        invoices,
        [],
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );
      expect(beforeBind.unregisteredCarriers.length).toBe(1);
      expect(beforeBind.unregisteredCarriers[0].carrierNo).toBe('GID37899791210110');
      expect(beforeBind.unregisteredCarriers[0].invoiceCount).toBe(2);
      expect(beforeBind.unregisteredCarriers[0].totalAmount).toBe(284);

      // 登記為雅媽的 uniopen 會員載具並以最新 accounts 重算
      const updatedAccounts: PaymentAccount[] = [
        ...mockAccounts,
        {
          id: 'acc_uniopen_mom',
          ledger_id: 'ledger_1',
          name: 'uniopen會員載具',
          type: 'carrier',
          user_id: 'user_mom',
          card_number: 'GID37899791210110',
          balance: 0,
          sort_order: 3,
          created_at: '2026-11-26',
        },
      ];

      const afterBind = processCloudInvoicesSync(
        invoices,
        [],
        updatedAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );
      expect(afterBind.unregisteredCarriers.length).toBe(0);
      expect(afterBind.newTransactions.every(t => t.data.paid_by === 'user_mom')).toBe(true);
    });

    it('已補齊發票的交易（含連字號差異 FB-47844491 vs FB47844491）重複匯入時應判為已同步且不重複修改', () => {
      const existingTransactions: Transaction[] = [
        {
          id: 'tx_711',
          ledger_id: 'ledger_1',
          creator_id: 'user_mom',
          category_id: 'cat_dining',
          amount: 333,
          type: 'expense',
          paid_by: 'user_mom',
          transacted_at: '2026-10-27T11:20:48.736Z',
          merchant: '7-11',
          invoice_number: 'FB-47844491',
          invoice_sync_status: 'matched_cloud',
          cloud_synced_at: '2026-11-26T10:00:00.000Z',
          is_settled: false,
          created_at: '2026-10-27T11:20:48.736Z',
        },
      ];

      const invoices: CloudInvoiceItem[] = [
        {
          invoiceNumber: 'FB47844491',
          invoiceDate: '2026-10-27',
          sellerName: '統一超商',
          amount: 333,
          carrierType: '3J0002',
          carrierNo: '/R-VNORQ',
        },
      ];

      const result = processCloudInvoicesSync(
        invoices,
        existingTransactions,
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );

      expect(result.stats.alreadySyncedCount).toBe(1);
      expect(result.stats.updatedCount).toBe(0);
      expect(result.stats.newCount).toBe(0);
      expect(result.updatedTransactions[0].isAlreadySynced).toBe(true);
    });

    it('第一次補齊既有手動交易時應正確列出 changedFields 補齊項目摘要', () => {
      const existingTransactions: Transaction[] = [
        {
          id: 'tx_manual_no_merchant',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 120,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-08T12:00:00.000Z',
          is_settled: false,
          created_at: '2026-11-08T12:00:00.000Z',
        },
      ];

      const invoices: CloudInvoiceItem[] = [
        {
          invoiceNumber: 'UV12345678',
          invoiceDate: '2026-11-08',
          sellerName: '八方雲集',
          amount: 120,
          carrierType: '1K0001',
          carrierNo: '1000419002328227',
          items: [{ name: '招牌鍋貼', quantity: 1, unit_price: 120, amount: 120 }],
        },
      ];

      const result = processCloudInvoicesSync(
        invoices,
        existingTransactions,
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );

      expect(result.updatedTransactions[0].isAlreadySynced).toBe(false);
      expect(result.updatedTransactions[0].changedFields).toEqual([
        '發票號碼',
        '店家名稱',
        '扣款卡片',
        '品項備註',
      ]);
      expect(result.updatedTransactions[0].updates.invoice_items).toEqual([
        { name: '招牌鍋貼', quantity: 1, unit_price: 120, amount: 120 },
      ]);
    });
  });

  describe('getRecentCloudSyncedTransactions 跨月異動交易集中彙整', () => {
    const nowMs = new Date('2026-11-26T18:00:00.000Z').getTime();
    const txs: Transaction[] = [
      {
        id: 'tx_matched_oct',
        ledger_id: 'ledger_1',
        creator_id: 'user_mom',
        category_id: 'cat_1',
        amount: 333,
        type: 'expense',
        paid_by: 'user_mom',
        transacted_at: '2026-10-27T11:20:00.000Z',
        merchant: '7-11',
        invoice_number: 'FB-47844491',
        invoice_sync_status: 'matched_cloud',
        cloud_synced_at: '2026-11-26T17:30:00.000Z',
        cloud_carrier_name: '手機條碼載具',
        is_settled: false,
        created_at: '2026-10-27',
      },
      {
        id: 'tx_imported_nov',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_1',
        amount: 848,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-11-01T12:00:00.000Z',
        merchant: '全聯',
        invoice_number: 'EU-46266518',
        invoice_sync_status: 'cloud_imported',
        cloud_synced_at: '2026-11-26T17:45:00.000Z',
        is_settled: false,
        created_at: '2026-11-26',
      },
      {
        id: 'tx_old_synced',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_1',
        amount: 99,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-09-15T12:00:00.000Z',
        merchant: '全家',
        invoice_sync_status: 'cloud_imported',
        cloud_synced_at: '2026-11-20T10:00:00.000Z',
        is_settled: false,
        created_at: '2026-11-20',
      },
      {
        id: 'tx_manual_only',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_1',
        amount: 50,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-11-26T09:00:00.000Z',
        merchant: '早餐店',
        invoice_sync_status: 'manual',
        is_settled: false,
        created_at: '2026-11-26',
      },
    ];

    it('應按同步時間降冪排列並支援 24 小時區間與異動類型篩選', () => {
      const recent24h = getRecentCloudSyncedTransactions(txs, { withinHours: 24, nowMs });
      expect(recent24h.map(i => i.transaction.id)).toEqual(['tx_imported_nov', 'tx_matched_oct']);

      const matchedOnly = getRecentCloudSyncedTransactions(txs, {
        withinHours: 24,
        filterType: 'matched_cloud',
        nowMs,
      });
      expect(matchedOnly.map(i => i.transaction.id)).toEqual(['tx_matched_oct']);

      const allSynced = getRecentCloudSyncedTransactions(txs, { nowMs });
      expect(allSynced.map(i => i.transaction.id)).toEqual([
        'tx_imported_nov',
        'tx_matched_oct',
        'tx_old_synced',
      ]);
    });
  });

  describe('parseMofInvoiceCsv 財政部官方 CSV 解析器', () => {
    const sampleCsv = `
表頭=M|載具名稱|載具號碼|發票日期|商店統編|商店店名|發票號碼|總金額|發票狀態|
明細=D|發票號碼|小計|品項名稱|
M|手機條碼|/R-VNORQ|20260901|28984380|全聯實業股份有限公司大溪文化分公司|EU46266518|848|開立|
D|EU46266518|0|柏賓士印花張|
D|EU46266518|6|PCR購物袋大|
D|EU46266518|166|瑞穗全脂鮮奶|
D|EU46266518|-203|折讓|
M|手機條碼|/R-VNORQ|20260901|61392995|統一超商股份有限公司桃園市第九十三門市|FB47823008|338|開立|
D|FB47823008|2|購物袋-特大袋|
D|FB47823008|70|愛餡大亨-煉乳牛奶|
M|悠遊卡|1000419002328227|20260903|23060248|全家便利商店|FA11223344|50|開立|
D|FA11223344|50|拿鐵咖啡|
M|手機條碼|/R-VNORQ|20260902|12345678|測試作廢商店|XX99999999|100|作廢|
D|XX99999999|100|測試項目|
    `.trim();

    it('應能正確解析主發票 M 與商品明細 D，並濾除作廢發票', () => {
      const parsed = parseMofInvoiceCsv(sampleCsv);
      expect(parsed.length).toBe(3); // 4 筆中有一筆作廢

      // 第 1 筆：全聯發票
      const inv1 = parsed[0];
      expect(inv1.invoiceNumber).toBe('EU46266518');
      expect(inv1.invoiceDate).toBe('2026-09-01');
      expect(inv1.sellerName).toBe('全聯實業股份有限公司大溪文化分公司');
      expect(inv1.sellerTaxId).toBe('28984380');
      expect(inv1.amount).toBe(848);
      expect(inv1.carrierNo).toBe('/R-VNORQ');
      expect(inv1.carrierName).toBe('手機條碼');
      expect(inv1.items?.length).toBe(4);
      expect(inv1.items?.[2]).toEqual({
        name: '瑞穗全脂鮮奶',
        quantity: 1,
        unit_price: 166,
        amount: 166,
      });
      // 驗證負數折讓項目正確解析
      expect(inv1.items?.[3]).toEqual({
        name: '折讓',
        quantity: 1,
        unit_price: -203,
        amount: -203,
      });

      // 第 2 筆：統一超商
      const inv2 = parsed[1];
      expect(inv2.invoiceNumber).toBe('FB47823008');
      expect(inv2.amount).toBe(338);
      expect(inv2.items?.length).toBe(2);

      // 第 3 筆：悠遊卡載具
      const inv3 = parsed[2];
      expect(inv3.invoiceNumber).toBe('FA11223344');
      expect(inv3.carrierType).toBe('1K0001');
      expect(inv3.carrierName).toBe('悠遊卡');
      expect(inv3.carrierNo).toBe('1000419002328227');
    });

    it('空字串應回傳空陣列', () => {
      expect(parseMofInvoiceCsv('')).toEqual([]);
      expect(parseMofInvoiceCsv('   ')).toEqual([]);
    });
  });

  describe('店家名稱去贅字、備註換行附加與常用店家過濾', () => {
    it('雲端新增與補齊交易時，應套用 cleanBusinessName 去除公司與門市贅字', () => {
      const existingTransactions: Transaction[] = [
        {
          id: 'tx_no_merchant',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 180,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-12T09:00:00.000Z',
          is_settled: false,
          created_at: '2026-11-12T09:00:00.000Z',
        },
      ];

      const invoices: CloudInvoiceItem[] = [
        {
          invoiceNumber: 'AB-10000001',
          invoiceDate: '2026-11-12',
          sellerName: '統一超商股份有限公司桃園市第九十三門市',
          amount: 180,
          carrierNo: '/ABC+123',
        },
        {
          invoiceNumber: 'AB-10000002',
          invoiceDate: '2026-11-12',
          sellerName: '全聯實業股份有限公司大溪文化分公司',
          amount: 320,
          carrierNo: '/ABC+123',
        },
        {
          invoiceNumber: 'AB-10000003',
          invoiceDate: '2026-11-12',
          sellerName: '某某手作烘焙股份有限公司中山營業所',
          amount: 210,
          carrierNo: '/ABC+123',
        },
      ];

      const result = processCloudInvoicesSync(
        invoices,
        existingTransactions,
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );

      expect(result.updatedTransactions[0].updates.merchant).toBe('7-ELEVEN');
      expect(result.newTransactions[0].data.merchant).toBe('全聯');
      expect(result.newTransactions[1].data.merchant).toBe('某某手作烘焙');
    });

    it('appendInvoiceItemsToNote 應支援無備註直填、已有備註換行附加與防重複附加', () => {
      expect(appendInvoiceItemsToNote(undefined, '拿鐵 $45')).toEqual({
        nextNote: '拿鐵 $45',
        changed: true,
      });

      expect(appendInvoiceItemsToNote('早餐外帶', '拿鐵 $45')).toEqual({
        nextNote: '早餐外帶\n發票明細：拿鐵 $45',
        changed: true,
      });

      // 已附帶相同發票明細時不應重複附加
      expect(
        appendInvoiceItemsToNote(
          '早餐外帶\n發票明細：拿鐵 $45 [🧾 AB-12345678|2026-12||pending|0|]',
          '拿鐵 $45'
        )
      ).toEqual({
        changed: false,
      });
    });

    it('shouldRecordMerchantToHistory 應阻擋雲端同步與公司長全名寫入常用店家，保留一般手動輸入', () => {
      expect(
        shouldRecordMerchantToHistory('全聯', { syncStatus: 'cloud_imported' })
      ).toBe(false);
      expect(
        shouldRecordMerchantToHistory('7-ELEVEN', { syncStatus: 'matched_cloud' })
      ).toBe(false);
      expect(
        shouldRecordMerchantToHistory('全家', { skipRecordMerchant: true })
      ).toBe(false);
      expect(
        shouldRecordMerchantToHistory('全聯', {
          note: '鮮乳 $92 [🧾 EF-59301284|2026-12||pending|0||cloud_imported|2026-11-29T12:00:00Z|載具]',
        })
      ).toBe(false);
      expect(
        shouldRecordMerchantToHistory('統一超商股份有限公司桃園市第九十三門市')
      ).toBe(false);

      expect(shouldRecordMerchantToHistory('巷口麵店')).toBe(true);
      expect(shouldRecordMerchantToHistory('全家')).toBe(true);
    });
  });

  describe('inferCloudInvoiceCategoryId 4 層支出分類推斷', () => {
    const mockCategories: Category[] = [
      { id: 'cat_dining', name: '餐飲伙食', icon: '🍲', color: '#EF4444', type: 'expense', sort_order: 1 },
      { id: 'cat_grocery', name: '生鮮超市', icon: '🛒', color: '#F59E0B', type: 'expense', sort_order: 2 },
      { id: 'cat_utility', name: '居家水電', icon: '💡', color: '#3B82F6', type: 'expense', sort_order: 3 },
      { id: 'cat_traffic', name: '交通出行', icon: '🚗', color: '#10B981', type: 'expense', sort_order: 4 },
      { id: 'cat_fun', name: '休閒娛樂', icon: '🎬', color: '#8B5CF6', type: 'expense', sort_order: 5 },
      { id: 'cat_medical', name: '醫療保健', icon: '💊', color: '#EC4899', type: 'expense', sort_order: 6 },
      { id: 'cat_kids', name: '育兒教育', icon: '👶', color: '#06B6D4', type: 'expense', sort_order: 7 },
      { id: 'cat_beauty', name: '衣飾美容', icon: '👕', color: '#8B5CF6', type: 'expense', sort_order: 8 },
      { id: 'cat_3c', name: '數位３Ｃ', icon: '💻', color: '#6B7280', type: 'expense', sort_order: 9 },
      { id: 'cat_income', name: '薪資收入', icon: '💰', color: '#059669', type: 'income', sort_order: 10 },
    ];

    it('第 1 層：應優先從自家非 cloud_imported 歷史交易自學習店家分類', () => {
      const historyTxs: Transaction[] = [
        // 舊的雲端匯入誤歸類為餐飲伙食（應被手動紀錄優先覆過）
        {
          id: 'tx_cloud_old_1',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 100,
          type: 'expense',
          paid_by: 'user_dad',
          merchant: '寶雅',
          invoice_sync_status: 'cloud_imported',
          transacted_at: '2026-11-01T10:00:00.000Z',
          is_settled: false,
          created_at: '2026-11-01T10:00:00.000Z',
        },
        {
          id: 'tx_cloud_old_2',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 200,
          type: 'expense',
          paid_by: 'user_dad',
          merchant: '寶雅',
          invoice_sync_status: 'cloud_imported',
          transacted_at: '2026-11-02T10:00:00.000Z',
          is_settled: false,
          created_at: '2026-11-02T10:00:00.000Z',
        },
        // 手動記帳紀錄「寶雅」歸為醫療保健
        {
          id: 'tx_manual_poya',
          ledger_id: 'ledger_1',
          creator_id: 'user_mom',
          category_id: 'cat_medical',
          amount: 350,
          type: 'expense',
          paid_by: 'user_mom',
          merchant: '寶雅',
          transacted_at: '2026-11-03T10:00:00.000Z',
          is_settled: false,
          created_at: '2026-11-03T10:00:00.000Z',
        },
      ];

      const inv: CloudInvoiceItem = {
        invoiceNumber: 'PO-11223344',
        invoiceDate: '2026-11-20',
        sellerName: '寶雅國際股份有限公司中壢門市',
        sellerTaxId: '97151664',
        amount: 420,
      };

      expect(
        inferCloudInvoiceCategoryId(inv, historyTxs, mockCategories, 'cat_dining')
      ).toBe('cat_medical');
    });

    it('第 2 層：應能依賣方 8 碼統編對應分類，並於綜合電商依商品明細細分', () => {
      const pxmartInv: CloudInvoiceItem = {
        invoiceNumber: 'PX-11112222',
        invoiceDate: '2026-11-20',
        sellerName: '全聯實業股份有限公司',
        sellerTaxId: '16740494',
        amount: 450,
      };
      expect(
        inferCloudInvoiceCategoryId(pxmartInv, [], mockCategories, 'cat_dining')
      ).toBe('cat_grocery');

      const cpcInv: CloudInvoiceItem = {
        invoiceNumber: 'CP-11112222',
        invoiceDate: '2026-11-20',
        sellerName: '台灣中油股份有限公司',
        sellerTaxId: '03707901',
        amount: 600,
      };
      expect(
        inferCloudInvoiceCategoryId(cpcInv, [], mockCategories, 'cat_dining')
      ).toBe('cat_traffic');

      // 蝦皮綜合電商買無線滑鼠應依商品明細細分為數位３Ｃ
      const shopee3CInv: CloudInvoiceItem = {
        invoiceNumber: 'SP-99887766',
        invoiceDate: '2026-11-20',
        sellerName: '樂購蝦皮股份有限公司',
        sellerTaxId: '24941832',
        amount: 790,
        items: [{ name: '羅技無線滑鼠', quantity: 1, unit_price: 790, amount: 790 }],
      };
      expect(
        inferCloudInvoiceCategoryId(shopee3CInv, [], mockCategories, 'cat_dining')
      ).toBe('cat_3c');
    });

    it('第 3 與第 4 層：未知統編應依店名與明細關鍵字推斷，無法推斷則回退預設分類且補齊不覆蓋原分類', () => {
      const fuelInv: CloudInvoiceItem = {
        invoiceNumber: 'XX-10000001',
        invoiceDate: '2026-11-20',
        sellerName: '永安加盟站',
        sellerTaxId: '99999991',
        amount: 150,
        items: [{ name: '95無鉛汽油', quantity: 1, unit_price: 150, amount: 150 }],
      };
      expect(inferCloudInvoiceCategoryId(fuelInv, [], mockCategories, 'cat_dining')).toBe('cat_traffic');

      const diaperInv: CloudInvoiceItem = {
        invoiceNumber: 'XX-10000002',
        invoiceDate: '2026-11-20',
        sellerName: '幸福商行',
        sellerTaxId: '99999992',
        amount: 880,
        items: [{ name: '幫寶適紙尿褲箱購', quantity: 1, unit_price: 880, amount: 880 }],
      };
      expect(inferCloudInvoiceCategoryId(diaperInv, [], mockCategories, 'cat_dining')).toBe('cat_kids');

      const unknownInv: CloudInvoiceItem = {
        invoiceNumber: 'XX-10000003',
        invoiceDate: '2026-11-20',
        sellerName: '神秘小舖',
        sellerTaxId: '99999993',
        amount: 250,
        items: [{ name: '雜項物品', quantity: 1, unit_price: 250, amount: 250 }],
      };
      expect(inferCloudInvoiceCategoryId(unknownInv, [], mockCategories, 'cat_dining')).toBe('cat_dining');

      // 驗證 processCloudInvoicesSync 整合：補齊交易不覆蓋原分類，新增交易套用推斷分類
      const existingManual: Transaction[] = [
        {
          id: 'tx_existing_custom_cat',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_fun', // 使用者故意手動歸為休閒娛樂
          amount: 150,
          type: 'expense',
          paid_by: 'user_dad',
          merchant: '永安加盟站',
          transacted_at: '2026-11-20T10:00:00.000Z',
          is_settled: false,
          created_at: '2026-11-20T10:00:00.000Z',
        },
      ];

      const syncRes = processCloudInvoicesSync(
        [fuelInv, diaperInv],
        existingManual,
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_dining',
        [],
        mockCategories
      );

      expect(syncRes.updatedTransactions[0].updates.category_id).toBeUndefined();
      expect(syncRes.updatedTransactions[0].original.category_id).toBe('cat_fun');
      expect(syncRes.newTransactions[0].data.category_id).toBe('cat_kids');
    });

    it('重複匯入曾同步過的發票時，若原交易尚缺換行明細應自動補齊；已附過明細則應略過', () => {
      const invoice: CloudInvoiceItem = {
        invoiceNumber: 'EF-21608064',
        invoiceDate: '2026-11-05',
        sellerName: '全家便利商店 忠孝店',
        amount: 45,
        carrierType: '1K0001',
        carrierNo: '1000419002328227',
        items: [{ name: '大杯拿鐵', quantity: 1, unit_price: 45, amount: 45 }],
      };

      const prevSyncedMissingItemsNote: Transaction[] = [
        {
          id: 'tx_prev_synced_no_items',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 45,
          type: 'expense',
          paid_by: 'user_dad',
          account_id: 'acc_easycard_dad',
          merchant: '全家',
          note: '買咖啡 [🧾 EF-21608064|2026-12||pending|0||matched_cloud|2026-11-28T10:00:00Z|智市民卡]',
          invoice_number: 'EF-21608064',
          invoice_sync_status: 'matched_cloud',
          cloud_synced_at: '2026-11-28T10:00:00.000Z',
          transacted_at: '2026-11-05T08:30:00.000Z',
          is_settled: false,
          created_at: '2026-11-05T08:30:00.000Z',
        },
      ];

      const backfillResult = processCloudInvoicesSync(
        [invoice],
        prevSyncedMissingItemsNote,
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_dining',
        [],
        mockCategories
      );

      expect(backfillResult.stats.updatedCount).toBe(1);
      expect(backfillResult.stats.alreadySyncedCount).toBe(0);
      expect(backfillResult.updatedTransactions[0].isAlreadySynced).toBe(false);
      expect(backfillResult.updatedTransactions[0].updates.note).toBe('買咖啡\n發票明細：大杯拿鐵 $45');
      expect(backfillResult.updatedTransactions[0].changedFields).toContain('品項備註');

      // 再次重複匯入已含明細者應安全略過
      const alreadyWithItemsNote: Transaction[] = [
        {
          ...prevSyncedMissingItemsNote[0],
          note: '買咖啡\n發票明細：大杯拿鐵 $45 [🧾 EF-21608064|2026-12||pending|0||matched_cloud|2026-11-28T10:00:00Z|智市民卡]',
        },
      ];

      const secondResult = processCloudInvoicesSync(
        [invoice],
        alreadyWithItemsNote,
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_dining',
        [],
        mockCategories
      );

      expect(secondResult.stats.updatedCount).toBe(0);
      expect(secondResult.stats.alreadySyncedCount).toBe(1);
      expect(secondResult.updatedTransactions[0].isAlreadySynced).toBe(true);
    });

    it('inferScannedInvoiceCategoryId 單張掃描推斷應整合歷史自學習、明細關鍵字與稅籍分類', () => {
      const historyTxs: Transaction[] = [
        {
          id: 'tx_hist_local',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_kids',
          amount: 500,
          type: 'expense',
          paid_by: 'user_dad',
          merchant: '巷口小舖',
          transacted_at: '2026-11-01T10:00:00.000Z',
          is_settled: false,
          created_at: '2026-11-01T10:00:00.000Z',
        },
      ];

      // (a) 優先採納帳本歷史自學習
      expect(
        inferScannedInvoiceCategoryId({ merchantName: '巷口小舖' }, historyTxs, mockCategories)
      ).toBe('cat_kids');

      // (b) 未知店家但商品明細 (items / itemsNote) 含關鍵字
      expect(
        inferScannedInvoiceCategoryId(
          {
            merchantName: '陌生商號',
            items: [{ name: '無線藍牙耳機', quantity: 1, unitPrice: 990, amount: 990 }],
          },
          [],
          mockCategories
        )
      ).toBe('cat_3c');
      expect(
        inferScannedInvoiceCategoryId(
          {
            merchantName: '陌生商號',
            itemsNote: '95無鉛汽油 $150',
          },
          [],
          mockCategories
        )
      ).toBe('cat_traffic');

      // (c) 線上稅籍建議分類作為備援
      expect(
        inferScannedInvoiceCategoryId(
          {
            merchantName: '誠信實業',
            defaultCategoryName: '居家水電',
          },
          [],
          mockCategories
        )
      ).toBe('cat_utility');

      // (d) 皆無法推斷時回傳 undefined
      expect(
        inferScannedInvoiceCategoryId(
          {
            merchantName: '完全未知小店',
            itemsNote: '雜項',
          },
          [],
          mockCategories
        )
      ).toBeUndefined();
    });
  });

  describe('雲端發票本地時區處理與凌晨跨日比對', () => {
    it('buildLocalCloudInvoiceTransactedAtIso 應以本地時區組合日期與時間，不因硬補 Z 而跨日', () => {
      const noTimeIso = buildLocalCloudInvoiceTransactedAtIso('2026-12-06');
      const noTimeDate = new Date(noTimeIso);
      expect(noTimeDate.getFullYear()).toBe(2026);
      expect(noTimeDate.getMonth()).toBe(11);
      expect(noTimeDate.getDate()).toBe(6);
      expect(noTimeDate.getHours()).toBe(12);
      expect(noTimeDate.getMinutes()).toBe(0);
      expect(noTimeDate.getSeconds()).toBe(0);

      const afternoonIso = buildLocalCloudInvoiceTransactedAtIso('2026-12-06', '17:40:22');
      const afternoonDate = new Date(afternoonIso);
      expect(afternoonDate.getFullYear()).toBe(2026);
      expect(afternoonDate.getMonth()).toBe(11);
      expect(afternoonDate.getDate()).toBe(6);
      expect(afternoonDate.getHours()).toBe(17);
      expect(afternoonDate.getMinutes()).toBe(40);
      expect(afternoonDate.getSeconds()).toBe(22);

      const shortTimeIso = buildLocalCloudInvoiceTransactedAtIso('2026/12/06', '08:25');
      const shortTimeDate = new Date(shortTimeIso);
      expect(shortTimeDate.getFullYear()).toBe(2026);
      expect(shortTimeDate.getMonth()).toBe(11);
      expect(shortTimeDate.getDate()).toBe(6);
      expect(shortTimeDate.getHours()).toBe(8);
      expect(shortTimeDate.getMinutes()).toBe(25);
      expect(shortTimeDate.getSeconds()).toBe(0);

      expect(extractLocalYmdFromIso('2026/12/6')).toBe('2026-12-06');
      expect(isNaN(parseLocalYmdToNoonMs('2026-02-31'))).toBe(true);
    });

    it('processCloudInvoicesSync 匯入全新雲端發票時，transacted_at 轉回本地應維持原發票日期與時間', () => {
      const inv: CloudInvoiceItem = {
        invoiceNumber: 'AB-88776655',
        invoiceDate: '2026-12-06',
        invoiceTime: '17:40:22',
        sellerName: '全聯福利中心 成功店',
        amount: 350,
        carrierType: '2G0001',
        carrierNo: '4147-****-****-8829',
      };

      const res = processCloudInvoicesSync(
        [inv],
        [],
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_dining',
        [],
        []
      );

      expect(res.newTransactions).toHaveLength(1);
      const localDt = new Date(res.newTransactions[0].data.transacted_at);
      expect(localDt.getFullYear()).toBe(2026);
      expect(localDt.getMonth()).toBe(11);
      expect(localDt.getDate()).toBe(6);
      expect(localDt.getHours()).toBe(17);
      expect(localDt.getMinutes()).toBe(40);
      expect(localDt.getSeconds()).toBe(22);
    });

    it('findMatchingTransaction 應依本地日期比對，凌晨 00:30 消費可獲得同日加分優先媒合當日交易', () => {
      const midnightLocalIso = new Date(2026, 11, 6, 0, 30, 0).toISOString();
      const nextDayNoonLocalIso = new Date(2026, 11, 7, 12, 0, 0).toISOString();

      const txs: Transaction[] = [
        {
          id: 'tx_next_day',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 120,
          type: 'expense',
          paid_by: 'user_dad',
          merchant: '早餐店',
          transacted_at: nextDayNoonLocalIso,
          is_settled: false,
          created_at: nextDayNoonLocalIso,
        },
        {
          id: 'tx_same_day_midnight',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 120,
          type: 'expense',
          paid_by: 'user_dad',
          merchant: '早餐店',
          transacted_at: midnightLocalIso,
          is_settled: false,
          created_at: midnightLocalIso,
        },
      ];

      const inv: CloudInvoiceItem = {
        invoiceNumber: 'CD-11223344',
        invoiceDate: '2026-12-06',
        sellerName: '巷口早餐店',
        amount: 120,
        carrierType: '3J0002',
        carrierNo: '/ABCD123',
      };

      const matched = findMatchingTransaction(inv, txs);
      expect(matched?.id).toBe('tx_same_day_midnight');
    });
  });

  describe('getPendingSyncPreviewItems 匯入前待更新預覽清單', () => {
    const buildTx = (id: string, merchant: string): Transaction => ({
      id,
      ledger_id: 'ledger_1',
      creator_id: 'user_dad',
      category_id: 'cat_dining',
      amount: 100,
      type: 'expense',
      paid_by: 'user_dad',
      merchant,
      transacted_at: '2026-11-28T12:00:00.000Z',
      is_settled: true,
      created_at: '2026-11-28T12:00:00.000Z',
    });

    const buildInv = (invoiceNumber: string, sellerName: string, amount = 100): CloudInvoiceItem => ({
      invoiceNumber,
      invoiceDate: '2026-11-28',
      sellerName,
      amount,
      carrierType: '3J0002',
      carrierNo: '/ABC+123',
    });

    it('已同步略過 35 筆 + 待補齊 2 筆時，預覽僅回傳實際待補齊的 2 筆並帶出 changedFields', () => {
      const skipped35 = Array.from({ length: 35 }, (_, idx) => ({
        transactionId: `tx_skip_${idx}`,
        original: buildTx(`tx_skip_${idx}`, `舊店_${idx}`),
        updates: {},
        invoice: buildInv(`OLD-${1000 + idx}`, `舊店_${idx}`),
        isAlreadySynced: true,
        changedFields: [],
      }));

      const pending2 = [
        {
          transactionId: 'tx_pending_1',
          original: buildTx('tx_pending_1', '台灣電力公司'),
          updates: { invoice_number: 'HN-19506627', note: '[2-5樓電費]\n發票明細：電費 $1382' },
          invoice: buildInv('HN-19506627', '台電', 1382),
          isAlreadySynced: false,
          changedFields: ['發票號碼', '品項備註'],
        },
        {
          transactionId: 'tx_pending_2',
          original: buildTx('tx_pending_2', '全家'),
          updates: { invoice_number: 'GP-89911263' },
          invoice: buildInv('GP-89911263', '全家便利商店', 187),
          isAlreadySynced: false,
          changedFields: ['發票號碼'],
        },
      ];

      const mockResult: SyncProcessResult = {
        updatedTransactions: [...skipped35, ...pending2],
        newTransactions: [],
        unregisteredCarriers: [],
        stats: {
          totalInvoices: 37,
          updatedCount: 2,
          alreadySyncedCount: 35,
          newCount: 0,
          totalAmount: 24651,
        },
      };

      const preview = getPendingSyncPreviewItems(mockResult, 4);
      expect(preview.totalPendingCount).toBe(2);
      expect(preview.items).toHaveLength(2);
      expect(preview.items.map(i => i.invoice.invoiceNumber)).toEqual(['HN-19506627', 'GP-89911263']);
      expect(preview.items[0].kind).toBe('updated');
      expect(preview.items[0].displayMerchant).toBe('台灣電力公司');
      expect(preview.items[0].changedFields).toEqual(['發票號碼', '品項備註']);
    });

    it('全部皆已同步、無待更新項目時，應回傳空陣列與 totalPendingCount 為 0', () => {
      const mockResult: SyncProcessResult = {
        updatedTransactions: [
          {
            transactionId: 'tx_skip',
            original: buildTx('tx_skip', '萬家福'),
            updates: {},
            invoice: buildInv('HG-76094681', '萬家福', 274),
            isAlreadySynced: true,
            changedFields: [],
          },
        ],
        newTransactions: [],
        unregisteredCarriers: [],
        stats: {
          totalInvoices: 1,
          updatedCount: 0,
          alreadySyncedCount: 1,
          newCount: 0,
          totalAmount: 274,
        },
      };

      const preview = getPendingSyncPreviewItems(mockResult, 4);
      expect(preview.totalPendingCount).toBe(0);
      expect(preview.items).toEqual([]);
    });

    it('待更新超過 4 筆（3 筆待補齊 + 3 筆待新增）時，totalPendingCount 為 6 且截斷為前 4 筆', () => {
      const pendingUpdated = [1, 2, 3].map(n => ({
        transactionId: `tx_u_${n}`,
        original: buildTx(`tx_u_${n}`, `補齊店_${n}`),
        updates: { invoice_number: `UP-000${n}` },
        invoice: buildInv(`UP-000${n}`, `補齊店_${n}`),
        isAlreadySynced: false,
        changedFields: ['發票號碼'],
      }));

      const pendingNew = [1, 2, 3].map(n => ({
        data: {
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 200 + n,
          type: 'expense' as const,
          paid_by: 'user_dad',
          transacted_at: '2026-11-30T12:00:00.000Z',
          merchant: `新增店_${n}`,
          is_settled: false,
        },
        invoice: buildInv(`NW-000${n}`, `新增店_${n}`, 200 + n),
      }));

      const mockResult: SyncProcessResult = {
        updatedTransactions: pendingUpdated,
        newTransactions: pendingNew,
        unregisteredCarriers: [],
        stats: {
          totalInvoices: 6,
          updatedCount: 3,
          alreadySyncedCount: 0,
          newCount: 3,
          totalAmount: 906,
        },
      };

      const preview = getPendingSyncPreviewItems(mockResult, 4);
      expect(preview.totalPendingCount).toBe(6);
      expect(preview.items).toHaveLength(4);
      expect(preview.items.map(i => i.invoice.invoiceNumber)).toEqual([
        'UP-0001',
        'UP-0002',
        'UP-0003',
        'NW-0001',
      ]);
      expect(preview.items[3].kind).toBe('new');
      expect(preview.items[3].categoryId).toBe('cat_dining');
    });
  });

  describe('跨裝置待核對雲端發票清單與疑似重複偵測', () => {
    const nowMs = new Date('2026-12-10T12:00:00+08:00').getTime();

    it(`getPendingCloudReviewTransactions 應只保留近 ${CLOUD_REVIEW_WINDOW_DAYS} 天內同步且尚未核對之雲端發票`, () => {
      const day13Iso = new Date(nowMs - 13 * 24 * 3600 * 1000).toISOString();
      const day15Iso = new Date(nowMs - 15 * 24 * 3600 * 1000).toISOString();

      const txs: Transaction[] = [
        {
          id: 'tx_pending_13d',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 187,
          type: 'expense',
          paid_by: 'user_mom',
          transacted_at: '2026-12-08T12:00:00+08:00',
          merchant: '全家',
          invoice_number: 'GP-89911263',
          invoice_sync_status: 'cloud_imported',
          cloud_synced_at: day13Iso,
          is_settled: false,
          created_at: day13Iso,
        },
        {
          id: 'tx_reviewed_13d',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 261,
          type: 'expense',
          paid_by: 'user_mom',
          transacted_at: '2026-12-08T12:00:00+08:00',
          merchant: '家樂福',
          invoice_number: 'HG-76102491',
          invoice_sync_status: 'matched_cloud',
          cloud_synced_at: day13Iso,
          cloud_reviewed_at: '2026-12-10T01:00:00.000Z',
          is_settled: false,
          created_at: day13Iso,
        },
        {
          id: 'tx_expired_15d',
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 460,
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: '2026-11-20T12:00:00+08:00',
          merchant: 'Netflix',
          invoice_number: 'GM-27215860',
          invoice_sync_status: 'cloud_imported',
          cloud_synced_at: day15Iso,
          is_settled: false,
          created_at: day15Iso,
        },
      ];

      const pending = getPendingCloudReviewTransactions(txs, { nowMs });
      expect(pending.map(p => p.transaction.id)).toEqual(['tx_pending_13d']);
      expect(pending[0].isUnreviewed).toBe(true);
    });

    it('isPendingCloudReviewTransaction 應對近 14 天未核對雲端發票回傳 true，已核對、超過 14 天或手動發票回傳 false', () => {
      const hour1Iso = new Date(nowMs - 3600 * 1000).toISOString();
      const day5Iso = new Date(nowMs - 5 * 24 * 3600 * 1000).toISOString();
      const day15Iso = new Date(nowMs - 15 * 24 * 3600 * 1000).toISOString();

      // 超過 24 小時（第 5 天）但仍在 14 天內且未核對 ➔ 亮 ✨
      expect(
        isPendingCloudReviewTransaction(
          {
            type: 'expense',
            invoice_sync_status: 'matched_cloud',
            cloud_synced_at: day5Iso,
          },
          nowMs
        )
      ).toBe(true);

      // 剛同步不到 1 小時但已標記核對 ➔ 立即消失
      expect(
        isPendingCloudReviewTransaction(
          {
            type: 'expense',
            invoice_sync_status: 'cloud_imported',
            cloud_synced_at: hour1Iso,
            cloud_reviewed_at: new Date(nowMs - 60000).toISOString(),
          },
          nowMs
        )
      ).toBe(false);

      // 超過 14 天（第 15 天）➔ 自動消退
      expect(
        isPendingCloudReviewTransaction(
          {
            type: 'expense',
            invoice_sync_status: 'cloud_imported',
            cloud_synced_at: day15Iso,
          },
          nowMs
        )
      ).toBe(false);

      // 手動發票或生活記事 ➔ false
      expect(
        isPendingCloudReviewTransaction(
          {
            type: 'expense',
            invoice_sync_status: 'manual',
            cloud_synced_at: hour1Iso,
          },
          nowMs
        )
      ).toBe(false);
      expect(
        isPendingCloudReviewTransaction(
          {
            type: 'memo',
            invoice_sync_status: 'cloud_imported',
            cloud_synced_at: hour1Iso,
          },
          nowMs
        )
      ).toBe(false);
    });

    it('canReviewCloudInvoiceTransaction 應允許本人與帳本管理員核對，禁止非管理員成員代核他人發票', () => {
      const momTx = { paid_by: 'user_mom' };
      const ledger = { created_by: 'user_dad' };

      // 本人可核對
      expect(canReviewCloudInvoiceTransaction(momTx, { id: 'user_mom', role: 'member' }, ledger, false)).toBe(true);
      // 帳本建立者 / 管理員 / admin 模式可代核
      expect(canReviewCloudInvoiceTransaction(momTx, { id: 'user_dad', role: 'owner' }, ledger, false)).toBe(true);
      expect(canReviewCloudInvoiceTransaction(momTx, { id: 'user_admin', role: 'admin' }, ledger, false)).toBe(true);
      expect(canReviewCloudInvoiceTransaction(momTx, { id: 'user_helper', role: 'member' }, ledger, true)).toBe(true);
      expect(canReviewCloudInvoiceTransaction(momTx, { id: 'user_dad', role: 'member' }, ledger, false)).toBe(true);
      // 其他一般成員不可代核
      expect(canReviewCloudInvoiceTransaction(momTx, { id: 'user_kid', role: 'member' }, ledger, false)).toBe(false);
    });

    it('findPotentialDuplicateManualTransaction 應偵測 ±7 天內同金額手動支出，並忽略不同發票或超過 7 天之交易', () => {
      const cloudNewTx: Transaction = {
        id: 'tx_cloud_taipower',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_utility',
        amount: 1382,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-11-30T12:00:00+08:00',
        merchant: '台電',
        invoice_number: 'HN-19506627',
        invoice_sync_status: 'cloud_imported',
        is_settled: false,
        created_at: '2026-12-09',
      };

      const manualSameAmt2d: Transaction = {
        id: 'tx_manual_taipower',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_utility',
        amount: 1382,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-11-28T00:32:00+08:00',
        merchant: '台灣電力公司',
        is_settled: false,
        created_at: '2026-11-28',
      };

      const diffInvoiceTx: Transaction = {
        id: 'tx_diff_inv',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_utility',
        amount: 1382,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-11-30T10:00:00+08:00',
        merchant: '其他消費',
        invoice_number: 'AA-11112222',
        is_settled: false,
        created_at: '2026-11-30',
      };

      const oldTx10d: Transaction = {
        id: 'tx_old_10d',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_utility',
        amount: 1382,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-11-18T12:00:00+08:00',
        merchant: '早期消費',
        is_settled: false,
        created_at: '2026-11-18',
      };

      expect(
        findPotentialDuplicateManualTransaction(cloudNewTx, [cloudNewTx, diffInvoiceTx, oldTx10d, manualSameAmt2d])?.id
      ).toBe('tx_manual_taipower');

      // 若排除手動電費，綁定不同發票或超過 7 天者都不應誤報
      expect(
        findPotentialDuplicateManualTransaction(cloudNewTx, [cloudNewTx, diffInvoiceTx, oldTx10d])
      ).toBeUndefined();
    });
  });

  describe('來源載具名稱統一與正規化規則', () => {
    it('手機條碼發票在「修改補齊」與「雲端新增」應統一紀錄為「手機條碼」', () => {
      const manualMomTx: Transaction = {
        id: 'tx_pxmart_mom',
        ledger_id: 'ledger_1',
        creator_id: 'user_mom',
        category_id: 'cat_supermarket',
        amount: 814,
        type: 'expense',
        paid_by: 'user_mom',
        transacted_at: '2026-11-28T14:20:00+08:00',
        merchant: '全聯',
        payment_method: 'cash',
        is_settled: false,
        created_at: '2026-11-28',
      };

      const matchedBarcodeInv: CloudInvoiceItem = {
        carrierType: '3J0002',
        carrierName: '手機條碼',
        carrierNo: '/R-VNORQ',
        invoiceDate: '2026-11-28',
        sellerTaxId: '28984380',
        sellerName: '全聯實業股份有限公司',
        invoiceNumber: 'GW-46531008',
        amount: 814,
        items: [{ name: '蝦味先原味', quantity: 1, unit_price: 50, amount: 50 }],
      };

      const importedBarcodeInv: CloudInvoiceItem = {
        carrierType: '3J0002',
        carrierName: '手機條碼',
        carrierNo: '/R-VNORQ',
        invoiceDate: '2026-11-29',
        sellerTaxId: '28984380',
        sellerName: '全聯實業股份有限公司',
        invoiceNumber: 'GW-46532513',
        amount: 184,
        items: [{ name: '鮮乳', quantity: 1, unit_price: 184, amount: 184 }],
      };

      const syncRes = processCloudInvoicesSync(
        [matchedBarcodeInv, importedBarcodeInv],
        [manualMomTx],
        [],
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_other',
        [],
        []
      );

      expect(syncRes.updatedTransactions).toHaveLength(1);
      expect(syncRes.updatedTransactions[0].updates.cloud_carrier_name).toBe('手機條碼');
      expect(syncRes.newTransactions).toHaveLength(1);
      expect(syncRes.newTransactions[0].data.cloud_carrier_name).toBe('手機條碼');
    });

    it('跨境電商等非手機條碼走「修改補齊」時應保留 CSV 原載具名稱而非誤寫手機條碼', () => {
      const manualNetflixTx: Transaction = {
        id: 'tx_netflix_manual',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_other',
        amount: 460,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-11-02T10:00:00+08:00',
        merchant: 'Netflix',
        payment_method: 'credit_card',
        is_settled: false,
        created_at: '2026-11-02',
      };

      const emailInv: CloudInvoiceItem = {
        carrierType: 'EJ0001',
        carrierName: '跨境電商電子郵件載具',
        carrierNo: 'dad@example.com',
        invoiceDate: '2026-11-02',
        sellerTaxId: '00000000',
        sellerName: 'Netflix Pte. Ltd.',
        invoiceNumber: 'GM-27215860',
        amount: 460,
        items: [{ name: 'Subscription', quantity: 1, unit_price: 460, amount: 460 }],
      };

      const syncRes = processCloudInvoicesSync(
        [emailInv],
        [manualNetflixTx],
        [],
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_other',
        [],
        []
      );

      expect(syncRes.updatedTransactions).toHaveLength(1);
      expect(syncRes.updatedTransactions[0].updates.cloud_carrier_name).toBe('跨境電商電子郵件載具');
    });

    it('formatCloudCarrierDisplayLabel 應將舊版「手機條碼載具／悠遊卡載具」正規化並保留自訂卡片名', () => {
      expect(formatCloudCarrierDisplayLabel('手機條碼載具')).toBe('手機條碼');
      expect(formatCloudCarrierDisplayLabel(' 悠遊卡載具 ')).toBe('悠遊卡');
      expect(formatCloudCarrierDisplayLabel('手機條碼')).toBe('手機條碼');
      expect(formatCloudCarrierDisplayLabel('智市民卡')).toBe('智市民卡');
      expect(formatCloudCarrierDisplayLabel('跨境電商電子郵件載具')).toBe('跨境電商電子郵件載具');
      expect(formatCloudCarrierDisplayLabel(undefined)).toBe('');
    });
  });

  describe('buildMergeDuplicateCloudInvoiceUpdates 合併疑似重複雲端新增至原手動記帳', () => {
    it('應補入發票號碼、商品明細、正規化載具與核對時間，並完整保留原手動店名與個人備註', () => {
      const manualTx: Transaction = {
        id: 'tx_manual_cht',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_utility',
        amount: 888,
        type: 'expense',
        paid_by: 'user_dad',
        payment_method: 'credit_card',
        account_id: 'acc_cc_mom',
        transacted_at: '2026-10-17T10:00:00+08:00',
        merchant: '中華電信',
        note: '10月手機費 [🧾 OLD-00000001|2026-10||pending|0]',
        is_settled: false,
        created_at: '2026-10-17',
      };

      const cloudDupTx: Transaction = {
        id: 'tx_cloud_cht',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 888,
        type: 'expense',
        paid_by: 'user_dad',
        payment_method: 'cash',
        transacted_at: '2026-10-19T12:00:00+08:00',
        merchant: '中華電信股份有限公司台北營運處',
        note: '行動寬頻月租費 $888 [🧾 EP-13036684|2026-10||pending|0||cloud_imported|2026-10-20T08:00:00Z|手機條碼載具]',
        invoice_number: 'EP-13036684',
        invoice_random_code: '4567',
        invoice_period: '2026-10',
        invoice_status: 'pending',
        invoice_sync_status: 'cloud_imported',
        cloud_synced_at: '2026-10-20T08:00:00Z',
        cloud_carrier_name: '手機條碼載具',
        invoice_items: [{ name: '行動寬頻月租費', quantity: 1, unit_price: 888, amount: 888 }],
        is_settled: false,
        created_at: '2026-10-20',
      };

      const reviewedNow = '2026-12-10T09:00:00.000Z';
      const updates = buildMergeDuplicateCloudInvoiceUpdates(cloudDupTx, manualTx, reviewedNow);

      expect(updates.invoice_number).toBe('EP-13036684');
      expect(updates.invoice_random_code).toBe('4567');
      expect(updates.invoice_period).toBe('2026-10');
      expect(updates.invoice_sync_status).toBe('matched_cloud');
      expect(updates.cloud_carrier_name).toBe('手機條碼');
      expect(updates.cloud_reviewed_at).toBe(reviewedNow);
      expect(updates.invoice_items).toHaveLength(1);
      // 不覆蓋原手動店家、分類與付款方式（updates 不包含 merchant/category_id/payment_method）
      expect(updates.merchant).toBeUndefined();
      expect(updates.category_id).toBeUndefined();
      expect(updates.payment_method).toBeUndefined();
      // 保留手動備註並換行附上明細（不殘留舊發票標籤）
      expect(updates.note).toBe('10月手機費\n發票明細：行動寬頻月租費 $888');
    });

    it('僅在原手動記帳沒有店家名稱時，才從雲端新增補齊店家名稱', () => {
      const emptyMerchantManual: Transaction = {
        id: 'tx_manual_no_merchant',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_other',
        amount: 190,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-10-13T10:00:00+08:00',
        merchant: '',
        note: '',
        is_settled: false,
        created_at: '2026-10-13',
      };

      const cloudWaterTx: Transaction = {
        id: 'tx_cloud_water',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_utility',
        amount: 190,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-10-20T12:00:00+08:00',
        merchant: '台灣自來水',
        note: '水費 $190 [🧾 ET-10677320|2026-10||pending|0]',
        invoice_number: 'ET-10677320',
        invoice_sync_status: 'cloud_imported',
        cloud_synced_at: '2026-10-21T08:00:00Z',
        cloud_carrier_name: '手機條碼',
        is_settled: false,
        created_at: '2026-10-21',
      };

      const updates = buildMergeDuplicateCloudInvoiceUpdates(cloudWaterTx, emptyMerchantManual);
      expect(updates.merchant).toBe('台灣自來水');
      expect(updates.note).toBe('水費 $190');
    });
  });

  describe('已核對交易修改後再度同步補齊應重置核對狀態並重列待核對清單', () => {
    it('已核對交易（含超過 14 天的舊同步時間）若被清空店家後再同步補齊，應清除 cloud_reviewed_at 並刷新 cloud_synced_at', () => {
      const oldSyncedAt = '2026-10-10T08:00:00.000Z';
      const oldReviewedAt = '2026-10-10T09:00:00.000Z';
      const invoice: CloudInvoiceItem = {
        invoiceNumber: 'EF-21608064',
        invoiceDate: '2026-10-10',
        invoiceTime: '08:30:00',
        sellerName: '全家便利商店股份有限公司',
        sellerTaxId: '23060248',
        amount: 45,
        carrierType: '1K0001',
        carrierNo: '1000419002328227',
        carrierName: '悠遊卡載具',
        items: [{ name: '大杯拿鐵', quantity: 1, unit_price: 45, amount: 45 }],
      };

      // 模擬原本已核對、但使用者進編輯頁刪除店家後的交易
      const reviewedThenEditedTx: Transaction = {
        id: 'tx_reviewed_then_edited',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 45,
        type: 'expense',
        paid_by: 'user_dad',
        account_id: 'acc_easycard_dad',
        merchant: undefined,
        note: `發票明細：大杯拿鐵 $45 [🧾 EF-21608064|2026-10||pending|0||matched_cloud|${oldSyncedAt}|智市民卡|${oldReviewedAt}]`,
        invoice_number: 'EF-21608064',
        invoice_sync_status: 'matched_cloud',
        cloud_synced_at: oldSyncedAt,
        cloud_reviewed_at: oldReviewedAt,
        cloud_carrier_name: '智市民卡',
        transacted_at: '2026-10-10T08:30:00.000Z',
        is_settled: false,
        created_at: '2026-10-10T08:30:00.000Z',
      };

      const res = processCloudInvoicesSync(
        [invoice],
        [reviewedThenEditedTx],
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_dining',
        [],
        []
      );

      expect(res.stats.updatedCount).toBe(1);
      expect(res.updatedTransactions[0].isAlreadySynced).toBe(false);
      expect(res.updatedTransactions[0].changedFields).toEqual(['店家名稱']);
      const { updates } = res.updatedTransactions[0];
      expect(updates.merchant).toBe('全家');
      expect(updates.invoice_items).toEqual(invoice.items);
      expect(updates.cloud_reviewed_at).toBe('');
      expect(updates.cloud_synced_at).toBeTruthy();
      expect(updates.cloud_synced_at).not.toBe(oldSyncedAt);

      // 套用 resolveUpdatedTransactionInvoiceState（同 LedgerContext.updateTransaction）
      const resolved = resolveUpdatedTransactionInvoiceState({
        data: {
          ...updates,
          note: updates.note,
        },
        existing: reviewedThenEditedTx,
      });

      expect(resolved.cloud_reviewed_at).toBeUndefined();
      expect(resolved.cloud_synced_at).toBe(updates.cloud_synced_at);
      expect(decodeInvoiceTag(resolved.effectiveNote)?.reviewedAt).toBeUndefined();

      const updatedTx: Transaction = {
        ...reviewedThenEditedTx,
        ...updates,
        ...resolved,
        note: resolved.effectiveNote,
      };
      const nowMs = new Date(updates.cloud_synced_at!).getTime() + 1000;
      expect(isPendingCloudReviewTransaction(updatedTx, nowMs)).toBe(true);
    });

    it('未修改且無需補齊的已核對交易再次同步應略過，不應誤清 cloud_reviewed_at', () => {
      const oldSyncedAt = '2026-12-08T08:00:00.000Z';
      const oldReviewedAt = '2026-12-08T09:00:00.000Z';
      const invoice: CloudInvoiceItem = {
        invoiceNumber: 'EF-21608064',
        invoiceDate: '2026-12-08',
        invoiceTime: '08:30:00',
        sellerName: '全家便利商店股份有限公司',
        sellerTaxId: '23060248',
        amount: 45,
        carrierType: '1K0001',
        carrierNo: '1000419002328227',
        carrierName: '悠遊卡載具',
        items: [{ name: '大杯拿鐵', quantity: 1, unit_price: 45, amount: 45 }],
      };

      const untouchedReviewedTx: Transaction = {
        id: 'tx_untouched_reviewed',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 45,
        type: 'expense',
        paid_by: 'user_dad',
        account_id: 'acc_easycard_dad',
        merchant: '全家',
        note: `買咖啡\n發票明細：大杯拿鐵 $45 [🧾 EF-21608064|2026-12||pending|0||matched_cloud|${oldSyncedAt}|智市民卡|${oldReviewedAt}]`,
        invoice_number: 'EF-21608064',
        invoice_sync_status: 'matched_cloud',
        cloud_synced_at: oldSyncedAt,
        cloud_reviewed_at: oldReviewedAt,
        cloud_carrier_name: '智市民卡',
        transacted_at: '2026-12-08T08:30:00.000Z',
        is_settled: false,
        created_at: '2026-12-08T08:30:00.000Z',
      };

      const res = processCloudInvoicesSync(
        [invoice],
        [untouchedReviewedTx],
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_dining',
        [],
        []
      );

      expect(res.stats.updatedCount).toBe(0);
      expect(res.stats.alreadySyncedCount).toBe(1);
      expect(res.updatedTransactions[0].isAlreadySynced).toBe(true);
      expect(res.updatedTransactions[0].updates.cloud_reviewed_at).toBeUndefined();
      expect(res.updatedTransactions[0].updates.cloud_synced_at).toBe(oldSyncedAt);
    });
  });

  describe('待核對工作台修改補齊文案對齊測試 (buildMatchedCloudReviewDisplayText)', () => {
    it('僅補齊店家名稱或發票號碼時，應如實顯示實際補齊欄位並獨立呈現品項明細參考', () => {
      const tx = {
        invoice_items: [{ name: '曼秀雷敦薄荷修護潤唇膏', quantity: 1, unit_price: 135, amount: 135 }],
        note: '發票明細：曼秀雷敦薄荷修護潤唇膏 $135 [🧾 FB-47823405|2026-09||pending|0||matched_cloud|2026-12-10T10:00:00Z|手機條碼]',
      };

      const merchantOnly = buildMatchedCloudReviewDisplayText(tx, ['店家名稱']);
      expect(merchantOnly.primaryHint).toBe('✨ 已補齊：店家名稱');
      expect(merchantOnly.itemSummary).toBe('曼秀雷敦薄荷修護潤唇膏 $135');

      const invoiceOnly = buildMatchedCloudReviewDisplayText(tx, ['發票號碼']);
      expect(invoiceOnly.primaryHint).toBe('✨ 已補齊：發票號碼');
      expect(invoiceOnly.itemSummary).toBe('曼秀雷敦薄荷修護潤唇膏 $135');

      const multiFields = buildMatchedCloudReviewDisplayText(tx, ['發票號碼', '店家名稱', '品項備註']);
      expect(multiFields.primaryHint).toBe('✨ 已補齊：發票號碼、店家名稱、品項備註');
    });

    it('近 14 天待核對清單無當次 changedFields 時，應顯示「官方發票資訊」並妥善清理備註中的發票標籤與重複前綴', () => {
      const historyTx = {
        invoice_items: undefined,
        note: '買咖啡\n發票明細：大杯拿鐵 $45 [🧾 EF-21608064|2026-12||pending|0||matched_cloud|2026-12-10T10:00:00Z|智市民卡]',
      };

      const res = buildMatchedCloudReviewDisplayText(historyTx);
      expect(res.primaryHint).toBe('✨ 已補齊：官方發票資訊');
      expect(res.itemSummary).toBe('買咖啡 · 大杯拿鐵 $45');

      const pureNoteOnly = buildMatchedCloudReviewDisplayText({
        invoice_items: [],
        note: '發票明細：三明治 $35 [🧾 EF-21608064|2026-12||pending|0]',
      });
      expect(pureNoteOnly.primaryHint).toBe('✨ 已補齊：官方發票資訊');
      expect(pureNoteOnly.itemSummary).toBe('三明治 $35');
    });
  });

  describe('家庭多支手機條碼精準分流與防誤配測試', () => {
    it('不同成員的手機條碼（含 + - . 與大小寫差異）應精準分流給對應成員且保留「手機條碼」載具名稱，不誤觸末四碼', () => {
      const accountsWithBarcodes: PaymentAccount[] = [
        ...mockAccounts,
        {
          id: 'acc_barcode_dad',
          ledger_id: 'ledger_1',
          name: '智爸的手機條碼',
          type: 'carrier',
          user_id: 'user_dad',
          card_number: '/DAD+829',
          icon: 'shared_mobile_barcode',
          balance: 0,
          sort_order: 3,
          created_at: '2026-01-01',
        },
        {
          id: 'acc_barcode_mom',
          ledger_id: 'ledger_1',
          name: '雅媽的手機條碼',
          type: 'carrier',
          user_id: 'user_mom',
          card_number: '/MOM-456',
          icon: 'personal_mobile_barcode',
          balance: 0,
          sort_order: 4,
          created_at: '2026-01-01',
        },
      ];

      // 即使條碼末四碼與雅媽國泰卡 (8829) 相近，或未登記的 /NEW8829，絕不能誤配給信用卡帳戶
      expect(findMatchingAccount('/NEW8829', '3J0002', accountsWithBarcodes)).toBeUndefined();
      expect(findMatchingAccount('/mom-456', '3J0002', accountsWithBarcodes)?.id).toBe('acc_barcode_mom');
      expect(findMatchingAccount('/MOM456', '3J0002', accountsWithBarcodes)).toBeUndefined();

      const invoices: CloudInvoiceItem[] = [
        {
          invoiceNumber: 'AA-11112222',
          invoiceDate: '2026-12-01',
          sellerName: '全聯福利中心',
          amount: 250,
          carrierType: '3J0002',
          carrierName: '手機條碼',
          carrierNo: '/mom-456',
        },
        {
          invoiceNumber: 'BB-33334444',
          invoiceDate: '2026-12-01',
          sellerName: '台灣中油',
          amount: 120,
          carrierType: '3J0002',
          carrierName: '手機條碼',
          carrierNo: '/UNR+999',
        },
      ];

      // 即使由智爸操作匯入，/mom-456 應自動分流給雅媽，未登記的 /UNR+999 應列入 unregisteredCarriers
      const res = processCloudInvoicesSync(
        invoices,
        [],
        accountsWithBarcodes,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_general'
      );

      const momTx = res.newTransactions.find(t => t.data.invoice_number === 'AA-11112222');
      expect(momTx?.data.paid_by).toBe('user_mom');
      expect(momTx?.data.account_id).toBeUndefined();
      expect(momTx?.data.cloud_carrier_name).toBe('手機條碼');

      expect(res.unregisteredCarriers).toHaveLength(1);
      expect(res.unregisteredCarriers[0].carrierNo).toBe('/UNR+999');
      expect(res.unregisteredCarriers[0].carrierName).toBe('手機條碼');
    });
  });

  describe('紙本發票補齊舊帳、編輯頁雙向合併與異抬頭統一附記（選項 B）', () => {
    it('areInvoiceMerchantsEquivalent 應能識別同連鎖體系並區分百貨異抬頭', () => {
      expect(areInvoiceMerchantsEquivalent('7-11', '統一超商股份有限公司')).toBe(true);
      expect(areInvoiceMerchantsEquivalent('全聯', '全聯福利中心 成功店')).toBe(true);
      expect(areInvoiceMerchantsEquivalent('中華電信', '中華電信股份有限公司台北營運處')).toBe(true);
      expect(areInvoiceMerchantsEquivalent('繼光香香雞', '遠東百貨股份有限公司')).toBe(false);
    });

    it('appendInvoiceItemsToNote 應於異抬頭時附記開立抬頭，同店家不重複附記且防重複', () => {
      expect(
        appendInvoiceItemsToNote(undefined, '炸雞 $310', {
          existingMerchant: '繼光香香雞',
          invoiceSellerName: '遠東百貨股份有限公司',
        })
      ).toEqual({
        nextNote: '炸雞 $310（遠東百貨）',
        changed: true,
      });

      expect(
        appendInvoiceItemsToNote('加辣小份', '炸雞 $310', {
          existingMerchant: '繼光香香雞',
          invoiceSellerName: '遠東百貨股份有限公司',
        })
      ).toEqual({
        nextNote: '加辣小份\n發票明細：炸雞 $310（遠東百貨）',
        changed: true,
      });

      // 無商品明細但異抬頭時，補入發票開立來源
      expect(
        appendInvoiceItemsToNote(undefined, '', {
          existingMerchant: '繼光香香雞',
          invoiceSellerName: '遠東百貨股份有限公司',
        })
      ).toEqual({
        nextNote: '發票開立：遠東百貨',
        changed: true,
      });

      // 同連鎖店家不附記括號
      expect(
        appendInvoiceItemsToNote(undefined, '大杯拿鐵 $45', {
          existingMerchant: '7-11',
          invoiceSellerName: '統一超商股份有限公司',
        })
      ).toEqual({
        nextNote: '大杯拿鐵 $45',
        changed: true,
      });

      // 已有含抬頭明細時再呼叫應防重複略過
      expect(
        appendInvoiceItemsToNote('加辣小份\n發票明細：炸雞 $310（遠東百貨）', '炸雞 $310', {
          existingMerchant: '繼光香香雞',
          invoiceSellerName: '遠東百貨股份有限公司',
        })
      ).toEqual({ changed: false });
    });

    it('雲端發票同步與雲端合併於異抬頭補齊時應同步套用選項 B 附記開立抬頭', () => {
      const manualParkingTx: Transaction = {
        id: 'tx_manual_dept',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_dad',
        payment_method: 'credit_card',
        account_id: 'acc_cc_mom',
        transacted_at: '2026-12-05T18:00:00+08:00',
        merchant: '繼光香香雞',
        note: '晚餐',
        is_settled: false,
        created_at: '2026-12-05',
      };

      const cloudDeptInv: CloudInvoiceItem = {
        invoiceNumber: 'GV-55479076',
        invoiceDate: '2026-12-05',
        sellerName: '遠東百貨股份有限公司',
        amount: 310,
        carrierType: '2G0001',
        carrierNo: '4147-****-****-8829',
        items: [{ name: '炸雞', quantity: 1, unit_price: 310, amount: 310 }],
      };

      const syncRes = processCloudInvoicesSync(
        [cloudDeptInv],
        [manualParkingTx],
        mockAccounts,
        mockMembers,
        'user_dad',
        'ledger_1',
        'cat_dining'
      );

      expect(syncRes.stats.updatedCount).toBe(1);
      expect(syncRes.updatedTransactions[0].updates.merchant).toBeUndefined();
      expect(syncRes.updatedTransactions[0].updates.note).toBe(
        '晚餐\n發票明細：炸雞 $310（遠東百貨）'
      );

      const cloudDupDeptTx: Transaction = {
        id: 'tx_cloud_dept',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_other',
        amount: 310,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-12-05T19:00:00+08:00',
        merchant: '遠東百貨',
        note: '炸雞 $310',
        invoice_number: 'GV-55479076',
        invoice_sync_status: 'cloud_imported',
        cloud_synced_at: '2026-12-06T08:00:00Z',
        cloud_carrier_name: '手機條碼',
        invoice_items: [{ name: '炸雞', quantity: 1, unit_price: 310, amount: 310 }],
        is_settled: false,
        created_at: '2026-12-06',
      };

      const mergeUpdates = buildMergeDuplicateCloudInvoiceUpdates(cloudDupDeptTx, manualParkingTx);
      expect(mergeUpdates.merchant).toBeUndefined();
      expect(mergeUpdates.note).toBe('晚餐\n發票明細：炸雞 $310（遠東百貨）');
    });

    it('findManualBackfillCandidatesForPaperInvoice 應偵測跨成員異店名 ±7 天無發票舊帳並按距離排序', () => {
      const yangyangTx: Transaction = {
        id: 'tx_yangyang_chicken',
        ledger_id: 'ledger_1',
        creator_id: 'user_yang',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_yang',
        payment_method: 'cash',
        transacted_at: '2026-12-05T18:00:00+08:00',
        merchant: '繼光香香雞',
        note: '',
        is_settled: false,
        created_at: '2026-12-05',
      };
      const olderSameAmtTx: Transaction = {
        id: 'tx_older_310',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_dad',
        payment_method: 'cash',
        transacted_at: '2026-12-02T12:00:00+08:00',
        merchant: '麥當勞',
        note: '',
        is_settled: false,
        created_at: '2026-12-02',
      };
      const alreadyHasInvTx: Transaction = {
        id: 'tx_has_inv_310',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-12-05T12:00:00+08:00',
        merchant: '便當店',
        invoice_number: 'AB-12345678',
        is_settled: false,
        created_at: '2026-12-05',
      };
      const tooOldTx: Transaction = {
        id: 'tx_10d_ago',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-11-20T12:00:00+08:00',
        merchant: '麵店',
        is_settled: false,
        created_at: '2026-11-20',
      };

      const candidates = findManualBackfillCandidatesForPaperInvoice(
        {
          amount: 310,
          invoiceDate: '2026-12-05',
          invoiceNumber: 'GV-55479076',
          sellerName: '遠東百貨',
          itemsNote: '炸雞 $310',
          payerId: 'user_dad',
        },
        [olderSameAmtTx, alreadyHasInvTx, tooOldTx, yangyangTx]
      );

      expect(candidates.map(c => c.transaction.id)).toEqual([
        'tx_yangyang_chicken',
        'tx_older_310',
      ]);
      expect(candidates[0].isSameDay).toBe(true);
      expect(candidates[0].diffDays).toBe(0);
    });

    it('buildPaperInvoiceBackfillUpdates 應完整保留原店家與分類並補入號碼、明細與異抬頭', () => {
      const yangyangTx: Transaction = {
        id: 'tx_yangyang_chicken',
        ledger_id: 'ledger_1',
        creator_id: 'user_yang',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_yang',
        payment_method: 'cash',
        transacted_at: '2026-12-05T18:00:00+08:00',
        merchant: '繼光香香雞',
        note: '',
        is_settled: false,
        created_at: '2026-12-05',
      };

      const updates = buildPaperInvoiceBackfillUpdates(
        {
          invoiceNumber: 'GV55479076',
          randomCode: '1234',
          periodKey: '2026-12',
          sellerName: '遠東百貨股份有限公司',
          items: [{ name: '炸雞', quantity: 1, unitPrice: 310, amount: 310 }],
          itemsNote: '炸雞 $310',
        },
        yangyangTx
      );

      expect(updates.invoice_number).toBe('GV-55479076');
      expect(updates.invoice_random_code).toBe('1234');
      expect(updates.invoice_period).toBe('2026-12');
      expect(updates.merchant).toBeUndefined();
      expect(updates.category_id).toBeUndefined();
      expect(updates.paid_by).toBeUndefined();
      expect(updates.note).toBe('炸雞 $310（遠東百貨）');
      expect(updates.invoice_items).toEqual([
        { name: '炸雞', quantity: 1, unit_price: 310, amount: 310 },
      ]);
    });

    it('findPotentialDuplicatePairForTransaction 與 buildMergeDuplicateInvoiceToManualUpdates 應支援雙向偵測與紙本重複合併', () => {
      const manualChickenTx: Transaction = {
        id: 'tx_chicken',
        ledger_id: 'ledger_1',
        creator_id: 'user_yang',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_yang',
        payment_method: 'cash',
        transacted_at: '2026-12-05T18:00:00+08:00',
        merchant: '繼光香香雞',
        note: '',
        is_settled: false,
        created_at: '2026-12-05',
      };

      const paperDeptTx: Transaction = {
        id: 'tx_dept_paper',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_other',
        amount: 310,
        type: 'expense',
        paid_by: 'user_dad',
        payment_method: 'cash',
        transacted_at: '2026-12-05T18:05:00+08:00',
        merchant: '遠東百貨',
        note: '炸雞 $310',
        invoice_number: 'GV-55479076',
        invoice_random_code: '8899',
        invoice_period: '2026-12',
        is_settled: false,
        created_at: '2026-12-05',
      };

      const all = [manualChickenTx, paperDeptTx];

      // 方向 1：打開有發票的遠東百貨 -> 偵測無發票的繼光香香雞
      const fromInv = findPotentialDuplicatePairForTransaction(paperDeptTx, all);
      expect(fromInv?.direction).toBe('current_has_invoice');
      expect(fromInv?.partner.id).toBe('tx_chicken');
      expect(fromInv?.manualTx.id).toBe('tx_chicken');
      expect(fromInv?.invoiceTx.id).toBe('tx_dept_paper');

      // 方向 2：打開無發票的繼光香香雞 -> 偵測有發票的遠東百貨
      const fromManual = findPotentialDuplicatePairForTransaction(manualChickenTx, all);
      expect(fromManual?.direction).toBe('partner_has_invoice');
      expect(fromManual?.partner.id).toBe('tx_dept_paper');
      expect(fromManual?.manualTx.id).toBe('tx_chicken');
      expect(fromManual?.invoiceTx.id).toBe('tx_dept_paper');

      // 合併紙本重複交易至原手動記帳
      const merged = buildMergeDuplicateInvoiceToManualUpdates(paperDeptTx, manualChickenTx);
      expect(merged.invoice_number).toBe('GV-55479076');
      expect(merged.invoice_random_code).toBe('8899');
      expect(merged.invoice_period).toBe('2026-12');
      expect(merged.invoice_sync_status).toBeUndefined();
      expect(merged.merchant).toBeUndefined();
      expect(merged.note).toBe('炸雞 $310（遠東百貨）');
    });

    it('canModifyTransactionInCurrentMode 應於日常模式保護他人帳目，切換管理員模式才允許跨成員合併與補齊', () => {
      const yangyangTx: Transaction = {
        id: 'tx_yangyang_only',
        ledger_id: 'ledger_1',
        creator_id: 'user_yang',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_yang',
        transacted_at: '2026-12-05T18:00:00+08:00',
        merchant: '繼光香香雞',
        is_settled: false,
        created_at: '2026-12-05',
      };

      const ownerDad = { id: 'user_dad', display_name: '智爸', role: 'owner' as const };
      const yangMember = { id: 'user_yang', display_name: '洋洋' };

      // 日常模式（inAdminMode = false）：即使是帳本擁有者，開啟他人記帳也不可修改或合併
      expect(canModifyTransactionInCurrentMode(yangyangTx, ownerDad, false, yangMember)).toBe(false);
      // 切換管理員模式（inAdminMode = true）：可跨成員補齊與合併
      expect(canModifyTransactionInCurrentMode(yangyangTx, ownerDad, true, yangMember)).toBe(true);
      // 本人或代記帳人於日常模式下可正常操作
      expect(canModifyTransactionInCurrentMode(yangyangTx, yangMember, false, yangMember)).toBe(true);
      expect(
        canModifyTransactionInCurrentMode(
          { paid_by: 'user_yang', creator_id: 'user_dad' },
          ownerDad,
          false,
          yangMember
        )
      ).toBe(true);
    });
  });

  describe('集中整理工作台：O(N) 金額分桶 1-to-1 配對引擎與忽略清單', () => {
    it('buildDuplicatePairKey 應產生無方向性的穩定配對鍵值', () => {
      expect(buildDuplicatePairKey('tx_b', 'tx_a')).toBe('tx_a|tx_b');
      expect(buildDuplicatePairKey('tx_a', 'tx_b')).toBe('tx_a|tx_b');
    });

    it('findAllPotentialDuplicateInvoicePairs 應支援多組偵測、1-to-1 最佳配對、60天範圍與 ignoredPairKeys', () => {
      const nowMs = new Date('2026-12-15T12:00:00+08:00').getTime();

      // 同金額 310（兩手動 vs 一發票）：應將同日同店／較高分者做 1-to-1 配對，不重複佔用同一筆發票
      const manChickenToday: Transaction = {
        id: 'tx_310_man_today',
        ledger_id: 'ledger_1',
        creator_id: 'user_yang',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_yang',
        transacted_at: '2026-12-15T12:00:00+08:00',
        merchant: '繼光香香雞',
        is_settled: false,
        created_at: '2026-12-15',
      };
      const manOther310Earlier: Transaction = {
        id: 'tx_310_man_3d',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-12-12T12:00:00+08:00',
        merchant: '其他消費',
        is_settled: false,
        created_at: '2026-12-12',
      };
      const invDept310Today: Transaction = {
        id: 'tx_310_inv_today',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_other',
        amount: 310,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-12-15T12:05:00+08:00',
        merchant: '遠東百貨',
        invoice_number: 'GV-55479076',
        is_settled: false,
        created_at: '2026-12-15',
      };

      // 第二組近 60 天內的重複（全聯 180）
      const manPx180: Transaction = {
        id: 'tx_180_man',
        ledger_id: 'ledger_1',
        creator_id: 'user_mom',
        category_id: 'cat_dining',
        amount: 180,
        type: 'expense',
        paid_by: 'user_mom',
        transacted_at: '2026-11-20T12:00:00+08:00',
        merchant: '全聯',
        is_settled: false,
        created_at: '2026-11-20',
      };
      const invPx180: Transaction = {
        id: 'tx_180_inv',
        ledger_id: 'ledger_1',
        creator_id: 'user_mom',
        category_id: 'cat_dining',
        amount: 180,
        type: 'expense',
        paid_by: 'user_mom',
        transacted_at: '2026-11-21T12:00:00+08:00',
        merchant: '全聯福利中心',
        invoice_number: 'AB-11223344',
        is_settled: false,
        created_at: '2026-11-21',
      };

      // 第三組超過 60 天的歷史重複（90 天前，僅於「全部歷史」出現）
      const manOld500: Transaction = {
        id: 'tx_500_man_old',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 500,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-08-10T12:00:00+08:00',
        merchant: '老店餐廳',
        is_settled: false,
        created_at: '2026-08-10',
      };
      const invOld500: Transaction = {
        id: 'tx_500_inv_old',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 500,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-08-10T12:10:00+08:00',
        merchant: '老店餐廳',
        invoice_number: 'CD-99887766',
        is_settled: false,
        created_at: '2026-08-10',
      };

      const allTxs = [
        manChickenToday,
        manOther310Earlier,
        invDept310Today,
        manPx180,
        invPx180,
        manOld500,
        invOld500,
      ];

      // 1. 預設近 60 天掃描：回傳 2 組，且 310 元發票配對同日的 manChickenToday
      const recentPairs = findAllPotentialDuplicateInvoicePairs(allTxs, {
        withinDays: DUPLICATE_SCAN_DEFAULT_DAYS,
        nowMs,
      });
      expect(recentPairs).toHaveLength(2);
      expect(recentPairs[0].manualTx.id).toBe('tx_310_man_today');
      expect(recentPairs[0].invoiceTx.id).toBe('tx_310_inv_today');
      expect(recentPairs[1].manualTx.id).toBe('tx_180_man');

      // 2. 全部歷史掃描：包含 90 天前的 500 元配對（共 3 組）
      const allHistoryPairs = findAllPotentialDuplicateInvoicePairs(allTxs, { nowMs });
      expect(allHistoryPairs).toHaveLength(3);
      expect(allHistoryPairs[2].manualTx.id).toBe('tx_500_man_old');

      // 3. ignoredPairKeys：略過「繼光香香雞 + 遠東百貨」後，該配對消失（310 元也不應在批次與單筆編輯再跳出）
      const ignored = [buildDuplicatePairKey('tx_310_man_today', 'tx_310_inv_today')];
      const afterIgnore = findAllPotentialDuplicateInvoicePairs(allTxs, {
        withinDays: DUPLICATE_SCAN_DEFAULT_DAYS,
        ignoredPairKeys: ignored,
        nowMs,
      });
      expect(afterIgnore.some(p => p.manualTx.id === 'tx_310_man_today')).toBe(false);

      // 單筆編輯頁也應尊重 ignoredPairKeys
      const singleAfterIgnore = findPotentialDuplicatePairForTransaction(
        manChickenToday,
        [manChickenToday, invDept310Today],
        { ignoredPairKeys: ignored }
      );
      expect(singleAfterIgnore).toBeUndefined();
    });

    it('findAllPotentialDuplicateInvoicePairs 在 5,000 筆交易規模下應於極短時間內完成配對', () => {
      const baseMs = new Date('2026-12-15T12:00:00+08:00').getTime();
      const bulk: Transaction[] = [];
      for (let i = 0; i < 5000; i++) {
        const dayOffset = i % 40;
        const dt = new Date(baseMs - dayOffset * 86400000).toISOString();
        bulk.push({
          id: `tx_bulk_${i}`,
          ledger_id: 'ledger_1',
          creator_id: 'user_dad',
          category_id: 'cat_dining',
          amount: 100 + (i % 200),
          type: 'expense',
          paid_by: 'user_dad',
          transacted_at: dt,
          merchant: `商店_${i % 10}`,
          invoice_number: i % 3 === 0 ? `AB-${String(10000000 + i)}` : undefined,
          is_settled: false,
          created_at: dt,
        });
      }

      const t0 = Date.now();
      const pairs = findAllPotentialDuplicateInvoicePairs(bulk, {
        withinDays: DUPLICATE_SCAN_DEFAULT_DAYS,
        nowMs: baseMs,
      });
      const elapsedMs = Date.now() - t0;

      expect(pairs.length).toBeGreaterThan(0);
      expect(elapsedMs).toBeLessThan(200);
    });

    it('方向 A＋方向 B：雲端隱藏標籤支援多筆累加略過，日常模式僅過濾保留自己可處理之重複組', () => {
      const nowMs = new Date('2026-12-15T12:00:00+08:00').getTime();
      const dadUser = { id: 'user_dad', display_name: '智爸' };
      const yangUser = { id: 'user_yang', display_name: '洋洋' };

      const man50A: Transaction = {
        id: 'tx_50_man_a',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 50,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-12-15T08:00:00+08:00',
        merchant: '早餐店A',
        is_settled: false,
        created_at: '2026-12-15',
      };
      const man50B: Transaction = {
        id: 'tx_50_man_b',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 50,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-12-15T08:05:00+08:00',
        merchant: '早餐店B',
        is_settled: false,
        created_at: '2026-12-15',
      };
      // 同一張 50 元發票先後把 tx_50_man_a 與 tx_50_man_b 都標為「不是同一筆」
      const inv50WithTwoDismissed: Transaction = {
        id: 'tx_50_inv',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 50,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-12-15T09:00:00+08:00',
        merchant: '超商',
        invoice_number: 'EF-12345678',
        note: '豆漿 $50 [🧾 EF-12345678|2026-12||pending|0||||||tx_50_man_a,tx_50_man_b]',
        is_settled: false,
        created_at: '2026-12-15',
      };

      const cloudKeys = extractCloudDismissedDuplicatePairKeys([
        man50A,
        man50B,
        inv50WithTwoDismissed,
      ]);
      expect(cloudKeys).toHaveLength(2);
      expect(cloudKeys).toContain(buildDuplicatePairKey('tx_50_inv', 'tx_50_man_a'));
      expect(cloudKeys).toContain(buildDuplicatePairKey('tx_50_inv', 'tx_50_man_b'));

      const mergedKeys = mergeDismissedDuplicatePairKeys(cloudKeys, ['tx_local_1|tx_local_2']);
      expect(mergedKeys).toHaveLength(3);

      // 兩筆舊帳皆已由發票標籤略過，因此 50 元不再配出任何重複組
      const pairsAfterCloudDismiss = findAllPotentialDuplicateInvoicePairs(
        [man50A, man50B, inv50WithTwoDismissed],
        { ignoredPairKeys: cloudKeys, nowMs }
      );
      expect(pairsAfterCloudDismiss).toHaveLength(0);

      // 方向 B：日常模式下智爸僅看到自己能合併的組，看不到跨成員洋洋／智爸組；管理員模式全數顯示
      const dadPair = {
        manualTx: man50A,
        invoiceTx: inv50WithTwoDismissed,
      };
      const crossMemberPair = {
        manualTx: { ...man50B, paid_by: 'user_yang', creator_id: 'user_yang' },
        invoiceTx: inv50WithTwoDismissed,
      };
      const resolvePayer = (id?: string) => (id === 'user_yang' ? yangUser : dadUser);

      expect(canMergeDuplicatePairInCurrentMode(dadPair, dadUser, false, resolvePayer)).toBe(true);
      expect(canMergeDuplicatePairInCurrentMode(crossMemberPair, dadUser, false, resolvePayer)).toBe(
        false
      );
      expect(canMergeDuplicatePairInCurrentMode(crossMemberPair, dadUser, true, resolvePayer)).toBe(
        true
      );

      // 方案 C：日常模式下顯示「兩筆皆屬本人」＋「跨成員但自己為其中一方」；排除完全與本人無關的他人組別
      const momUser = { id: 'user_mom', display_name: '瑩媽' };
      const allMomPair = {
        manualTx: { ...man50A, paid_by: 'user_mom', creator_id: 'user_mom' },
        invoiceTx: { ...inv50WithTwoDismissed, paid_by: 'user_mom', creator_id: 'user_mom' },
      };
      const yangMomPair = {
        manualTx: { ...man50B, paid_by: 'user_yang', creator_id: 'user_yang' },
        invoiceTx: { ...inv50WithTwoDismissed, paid_by: 'user_mom', creator_id: 'user_mom' },
      };
      const resolveAllPayers = (id?: string) =>
        id === 'user_yang' ? yangUser : id === 'user_mom' ? momUser : dadUser;

      expect(shouldShowDuplicatePairInCurrentMode(dadPair, dadUser, false, resolveAllPayers)).toBe(
        true
      );
      expect(
        shouldShowDuplicatePairInCurrentMode(crossMemberPair, dadUser, false, resolveAllPayers)
      ).toBe(true);
      expect(shouldShowDuplicatePairInCurrentMode(allMomPair, dadUser, false, resolveAllPayers)).toBe(
        false
      );
      expect(
        shouldShowDuplicatePairInCurrentMode(yangMomPair, dadUser, false, resolveAllPayers)
      ).toBe(false);
      expect(shouldShowDuplicatePairInCurrentMode(allMomPair, dadUser, true, resolveAllPayers)).toBe(
        true
      );
      expect(
        shouldShowDuplicatePairInCurrentMode(yangMomPair, dadUser, true, resolveAllPayers)
      ).toBe(true);
    });

    it('matchesDuplicatePairMemberFilter 與 matchesDuplicatePairMonthFilter 可依成員與月份（跨月成對保留）準確過濾重複組', () => {
      const makeTx = (id: string, paidBy: string, transactedAt: string): Transaction => ({
        id,
        ledger_id: 'ledger_1',
        creator_id: paidBy,
        category_id: 'cat_food',
        amount: 120,
        type: 'expense',
        paid_by: paidBy,
        merchant: '全聯福利中心',
        transacted_at: transactedAt,
        is_settled: false,
        created_at: transactedAt,
      });

      const dadPair = {
        manualTx: makeTx('d1', 'user_dad', '2026-12-05T12:00:00+08:00'),
        invoiceTx: makeTx('d2', 'user_dad', '2026-12-06T12:00:00+08:00'),
      };
      const crossPair = {
        manualTx: makeTx('c1', 'user_dad', '2026-11-30T18:00:00+08:00'),
        invoiceTx: makeTx('c2', 'user_mom', '2026-12-01T10:00:00+08:00'),
      };
      const momOnlyPair = {
        manualTx: makeTx('m1', 'user_mom', '2026-11-15T12:00:00+08:00'),
        invoiceTx: makeTx('m2', 'user_mom', '2026-11-16T12:00:00+08:00'),
      };

      const isDad = (tx: Transaction) => tx.paid_by === 'user_dad';
      const isMom = (tx: Transaction) => tx.paid_by === 'user_mom';

      // 成員過濾：同成員命中、跨成員任一方命中皆保留，無關組別排除
      expect(matchesDuplicatePairMemberFilter(dadPair, isDad)).toBe(true);
      expect(matchesDuplicatePairMemberFilter(crossPair, isDad)).toBe(true);
      expect(matchesDuplicatePairMemberFilter(momOnlyPair, isDad)).toBe(false);
      expect(matchesDuplicatePairMemberFilter(dadPair, isMom)).toBe(false);
      expect(matchesDuplicatePairMemberFilter(crossPair, isMom)).toBe(true);
      expect(matchesDuplicatePairMemberFilter(momOnlyPair, isMom)).toBe(true);

      // 月份過濾：all 全過、跨月配對在兩個相關單月皆成對保留、不相關月份排除、全年正確過濾
      expect(matchesDuplicatePairMonthFilter(crossPair, 'all')).toBe(true);
      expect(matchesDuplicatePairMonthFilter(crossPair, '2026-11')).toBe(true);
      expect(matchesDuplicatePairMonthFilter(crossPair, '2026-12')).toBe(true);
      expect(matchesDuplicatePairMonthFilter(crossPair, '2026-10')).toBe(false);
      expect(matchesDuplicatePairMonthFilter(dadPair, '2026-11')).toBe(false);
      expect(matchesDuplicatePairMonthFilter(dadPair, '2026-12')).toBe(true);
      expect(matchesDuplicatePairMonthFilter(momOnlyPair, '2026')).toBe(true);
      expect(matchesDuplicatePairMonthFilter(momOnlyPair, '2025')).toBe(false);
    });

    it('異店收緊為 ±1 天、同店家與未填店家維持 ±7 天（排除隔週不同商店誤判）', () => {
      expect(DUPLICATE_DIFF_MERCHANT_MAX_DAYS).toBe(1);
      const nowMs = new Date('2026-12-15T12:00:00+08:00').getTime();

      // 1. 異店差 7 天（12/03 合作社 $40 vs 12/10 全家 $40）➔ 不得配對
      const manCoop40: Transaction = {
        id: 'tx_40_coop',
        ledger_id: 'ledger_1',
        creator_id: 'user_bean',
        category_id: 'cat_dining',
        amount: 40,
        type: 'expense',
        paid_by: 'user_bean',
        transacted_at: '2026-12-03T10:00:00+08:00',
        merchant: '合作社',
        is_settled: false,
        created_at: '2026-12-03',
      };
      const invFamilyMart40: Transaction = {
        id: 'tx_40_fami',
        ledger_id: 'ledger_1',
        creator_id: 'user_bean',
        category_id: 'cat_dining',
        amount: 40,
        type: 'expense',
        paid_by: 'user_bean',
        transacted_at: '2026-12-10T10:00:00+08:00',
        merchant: '全家',
        invoice_number: 'GP-51633038',
        is_settled: false,
        created_at: '2026-12-10',
      };

      // 2. 異店隔日（12/05 繼光香香雞 $310 vs 12/06 遠東百貨 $310）➔ 仍配對
      const manChickenNextDay: Transaction = {
        id: 'tx_310_chicken_1205',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-12-05T20:00:00+08:00',
        merchant: '繼光香香雞',
        is_settled: false,
        created_at: '2026-12-05',
      };
      const invDeptNextDay: Transaction = {
        id: 'tx_310_dept_1206',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-12-06T00:05:00+08:00',
        merchant: '遠東百貨',
        invoice_number: 'GV-55479076',
        is_settled: false,
        created_at: '2026-12-06',
      };

      // 3. 同店家差 7 天（12/02 龍岡加油站 $84 vs 12/09 龍岡加油站 $84）➔ 仍配對
      const manGas84: Transaction = {
        id: 'tx_84_gas_1209',
        ledger_id: 'ledger_1',
        creator_id: 'user_mom',
        category_id: 'cat_transport',
        amount: 84,
        type: 'expense',
        paid_by: 'user_mom',
        transacted_at: '2026-12-09T09:00:00+08:00',
        merchant: '龍岡加油站',
        is_settled: false,
        created_at: '2026-12-09',
      };
      const invGas84: Transaction = {
        id: 'tx_84_gas_1202',
        ledger_id: 'ledger_1',
        creator_id: 'user_mom',
        category_id: 'cat_transport',
        amount: 84,
        type: 'expense',
        paid_by: 'user_mom',
        transacted_at: '2026-12-02T09:00:00+08:00',
        merchant: '龍岡加油站',
        invoice_number: 'HG-23296242',
        is_settled: false,
        created_at: '2026-12-02',
      };

      // 4. 一方未填店家且差 3 天（快速記帳未填店家 $199）➔ 仍配對
      const manNoMerchant199: Transaction = {
        id: 'tx_199_man_nomerchant',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 199,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-12-08T12:00:00+08:00',
        merchant: '',
        is_settled: false,
        created_at: '2026-12-08',
      };
      const invStore199: Transaction = {
        id: 'tx_199_inv',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 199,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-12-11T12:00:00+08:00',
        merchant: '家樂福',
        invoice_number: 'JK-55667788',
        is_settled: false,
        created_at: '2026-12-11',
      };

      const txs = [
        manCoop40,
        invFamilyMart40,
        manChickenNextDay,
        invDeptNextDay,
        manGas84,
        invGas84,
        manNoMerchant199,
        invStore199,
      ];

      const pairs = findAllPotentialDuplicateInvoicePairs(txs, { nowMs });
      const pairedIds = pairs.map((p) => `${p.manualTx.id}->${p.invoiceTx.id}`);

      expect(pairedIds).not.toContain('tx_40_coop->tx_40_fami');
      expect(pairedIds).toContain('tx_310_chicken_1205->tx_310_dept_1206');
      expect(pairedIds).toContain('tx_84_gas_1209->tx_84_gas_1202');
      expect(pairedIds).toContain('tx_199_man_nomerchant->tx_199_inv');

      // 單筆編輯頁偵測同樣應排除異店差 7 天，但保留異店隔日與同店差 7 天
      expect(findPotentialDuplicatePairForTransaction(manCoop40, txs)).toBeUndefined();
      expect(findPotentialDuplicatePairForTransaction(invFamilyMart40, txs)).toBeUndefined();
      expect(findPotentialDuplicatePairForTransaction(manChickenNextDay, txs)?.partner.id).toBe(
        'tx_310_dept_1206'
      );
      expect(findPotentialDuplicatePairForTransaction(manGas84, txs)?.partner.id).toBe(
        'tx_84_gas_1202'
      );
    });
  });
});

