import {
  isValidInvoiceNumber,
  formatInvoiceNumber,
  getInvoicePeriodKey,
  getLatestDrawnPeriodKey,
  lookupMerchantByTaxId,
  encodeInvoiceTag,
  decodeInvoiceTag,
  stripInvoiceTag,
  cleanInvoiceItemName,
  parseTaiwanInvoiceLeftQRCodeItems,
  parseTaiwanInvoiceRightQRCode,
  mergeParsedInvoiceData,
  applyInvoiceDatePreservingTime,
  resolveUpdatedTransactionInvoiceState,
  buildInvoicePurchaseSummary,
  ParsedInvoiceData,
} from '../invoice';
import { hydrateTransactionWithInvoice } from '../ledgerUtils';
import { processCloudInvoicesSync } from '../cloudInvoiceSync';
import type { Transaction } from '../../types/database';

describe('台灣統一發票與條碼解析核心模組測試 (invoice.ts)', () => {
  describe('發票號碼驗證與格式化', () => {
    it('合法 2 碼英文字軌 + 8 碼數字判定為 true', () => {
      expect(isValidInvoiceNumber('AB-12345678')).toBe(true);
      expect(isValidInvoiceNumber('ab12345678')).toBe(true);
      expect(isValidInvoiceNumber('XY-00000001')).toBe(true);
    });

    it('非法格式（少於 8 碼、含特殊符號、純數字）應判定為 false', () => {
      expect(isValidInvoiceNumber('12345678')).toBe(false);
      expect(isValidInvoiceNumber('A-12345678')).toBe(false);
      expect(isValidInvoiceNumber('ABC-1234567')).toBe(false);
      expect(isValidInvoiceNumber('AB-1234567')).toBe(false);
      expect(isValidInvoiceNumber('')).toBe(false);
    });

    it('自動格式化為標準 "AB-12345678"', () => {
      expect(formatInvoiceNumber('ab12345678')).toBe('AB-12345678');
      expect(formatInvoiceNumber('AB-12345678')).toBe('AB-12345678');
      expect(formatInvoiceNumber('xy-99887766123')).toBe('XY-99887766'); // 超過長度截斷
    });
  });

  describe('開獎雙月期別推算 (getInvoicePeriodKey)', () => {
    it('單數月份 (例如 9 月) 應歸屬於該期雙數月 (2026-10 期)', () => {
      const res = getInvoicePeriodKey('2026-09-15');
      expect(res.periodKey).toBe('2026-10');
      expect(res.periodLabel).toBe('115年 09-10月期');
    });

    it('雙數月份 (例如 10 月) 亦歸屬於 2026-10 期', () => {
      const res = getInvoicePeriodKey('2026-10-31');
      expect(res.periodKey).toBe('2026-10');
      expect(res.periodLabel).toBe('115年 09-10月期');
    });

    it('年末 11~12 月應正確換算民國年與期別', () => {
      const res = getInvoicePeriodKey('2026-12-01');
      expect(res.periodKey).toBe('2026-12');
      expect(res.periodLabel).toBe('115年 11-12月期');
    });

    it('年初 1~2 月應正確歸為 01-02月期', () => {
      const res = getInvoicePeriodKey('2027-01-05');
      expect(res.periodKey).toBe('2027-02');
      expect(res.periodLabel).toBe('116年 01-02月期');
    });
  });

  describe('常見連鎖通路統編即時對照庫 (lookupMerchantByTaxId)', () => {
    it('全聯福利中心統編 16740494 應精準對應生鮮超市', () => {
      const seller = lookupMerchantByTaxId('16740494');
      expect(seller).toBeDefined();
      expect(seller?.name).toBe('全聯');
      expect(seller?.defaultCategoryName).toBe('生鮮超市');
    });

    it('7-ELEVEN 統編 22555003 應對應餐飲伙食', () => {
      const seller = lookupMerchantByTaxId('22555003');
      expect(seller).toBeDefined();
      expect(seller?.name).toBe('7-ELEVEN');
      expect(seller?.defaultCategoryName).toBe('餐飲伙食');
    });

    it('台灣高鐵統編 16446274 應對應交通出行', () => {
      const seller = lookupMerchantByTaxId('16446274');
      expect(seller).toBeDefined();
      expect(seller?.name).toBe('台灣高鐵');
      expect(seller?.defaultCategoryName).toBe('交通出行');
    });

    it('未知統編應安全回傳 null', () => {
      expect(lookupMerchantByTaxId('99999999')).toBeNull();
    });
  });

  describe('備註發票標籤編解碼 (encodeInvoiceTag, decodeInvoiceTag, stripInvoiceTag)', () => {
    it('編碼後應符合結構化格式', () => {
      const tag = encodeInvoiceTag({
        invoiceNumber: 'ab12345678',
        periodKey: '2026-10',
        randomCode: '1234',
        status: 'won',
        prizeAmount: 200,
        prizeName: '六獎',
      });
      expect(tag).toBe('[🧾 AB-12345678|2026-10|1234|won|200|六獎]');
    });

    it('解碼應能完整還原各項發票欄位', () => {
      const note = '在全聯買鮮奶與土司 [🧾 AB-12345678|2026-10|1234|won|200|六獎] 記得對帳';
      const decoded = decodeInvoiceTag(note);
      expect(decoded).not.toBeNull();
      expect(decoded?.invoiceNumber).toBe('AB-12345678');
      expect(decoded?.periodKey).toBe('2026-10');
      expect(decoded?.randomCode).toBe('1234');
      expect(decoded?.status).toBe('won');
      expect(decoded?.prizeAmount).toBe(200);
      expect(decoded?.prizeName).toBe('六獎');
    });

    it('stripInvoiceTag 應純淨移除發票標籤，保留使用者文字', () => {
      const note = '在全聯買鮮奶 [🧾 AB-12345678|2026-10|1234|won|200|六獎] 記得對帳';
      expect(stripInvoiceTag(note)).toBe('在全聯買鮮奶  記得對帳');
    });

    it('支援 9 欄擴充雲端同步資訊編解碼並清理特殊符號，且完全相容 stripInvoiceTag', () => {
      const tag = encodeInvoiceTag({
        invoiceNumber: 'FB47844491',
        periodKey: '2026-10',
        randomCode: '',
        status: 'missed',
        prizeAmount: 0,
        prizeName: '',
        syncStatus: 'matched_cloud',
        syncedAt: '2026-11-26T10:00:00.000Z',
        carrierName: 'LINE Pay|7909[卡]',
      });
      expect(tag).toBe('[🧾 FB-47844491|2026-10||missed|0||matched_cloud|2026-11-26T10:00:00.000Z|LINE Pay 7909 卡]');

      const decoded = decodeInvoiceTag(`7-11 買咖啡 ${tag}`);
      expect(decoded?.invoiceNumber).toBe('FB-47844491');
      expect(decoded?.status).toBe('missed');
      expect(decoded?.syncStatus).toBe('matched_cloud');
      expect(decoded?.syncedAt).toBe('2026-11-26T10:00:00.000Z');
      expect(decoded?.carrierName).toBe('LINE Pay 7909 卡');
      expect(stripInvoiceTag(`7-11 買咖啡 ${tag}`)).toBe('7-11 買咖啡');
    });

    it('hydrateTransactionWithInvoice 應自動從備註標籤還原雲端同步狀態、時間與載具名稱', () => {
      const hydrated = hydrateTransactionWithInvoice({
        id: 'tx_1',
        ledger_id: 'ledger_1',
        amount: 333,
        type: 'expense',
        transacted_at: '2026-10-27T11:20:48.736Z',
        merchant: '7-11',
        invoice_number: 'FB-47844491',
        note: '[🧾 FB-47844491|2026-10||missed|0||matched_cloud|2026-11-26T10:00:00.000Z|手機條碼載具]',
      });
      expect(hydrated.invoice_sync_status).toBe('matched_cloud');
      expect(hydrated.cloud_synced_at).toBe('2026-11-26T10:00:00.000Z');
      expect(hydrated.cloud_carrier_name).toBe('手機條碼載具');
    });
  });

  describe('商品品項名稱清洗 (cleanInvoiceItemName)', () => {
    it('自動將全形英數轉為半形', () => {
      expect(cleanInvoiceItemName('ＴＰ３７便當')).toBe('TP37便當');
    });

    it('去除序號前綴 (如 1.、(1)、01 等)', () => {
      expect(cleanInvoiceItemName('(1)全脂鮮乳')).toBe('全脂鮮乳');
      expect(cleanInvoiceItemName('1.高麗菜')).toBe('高麗菜');
      expect(cleanInvoiceItemName('01奇異果')).toBe('奇異果');
    });

    it('超商微波食品前置分類代碼清除', () => {
      expect(cleanInvoiceItemName('1白酒清炒義大利麵')).toBe('白酒清炒義大利麵');
    });

    it('保留品名真實數字與量詞，絕不誤刪 (如 1號餐、3杯雞、100%果汁)', () => {
      expect(cleanInvoiceItemName('1號餐')).toBe('1號餐');
      expect(cleanInvoiceItemName('3杯雞便當')).toBe('3杯雞便當');
      expect(cleanInvoiceItemName('2入裝毛巾')).toBe('2入裝毛巾');
      expect(cleanInvoiceItemName('77乳加巧克力')).toBe('77乳加巧克力');
    });

    it('自動閉合未封口括號', () => {
      expect(cleanInvoiceItemName('綜合維他命組(100')).toBe('綜合維他命組(100)');
    });

    it('條碼編碼破損亂碼應自動過濾為空字串，絕不污染備註', () => {
      expect(cleanInvoiceItemName('????¡±???¡M?????????')).toBe('');
      expect(cleanInvoiceItemName('?????')).toBe('');
      expect(cleanInvoiceItemName('商品\uFFFD')).toBe('');
    });

    it('stripInvoiceTag 應支援 🧾 與 📄 等多種發票中繼標籤格式', () => {
      const note1 = 'CoCo 飲料 [🧾 HV-79049445|2026-12|2903|pending|0|]';
      const note2 = 'CoCo 飲料 [📄 HV-79049445|2026-12|2903|pending|0|]';
      expect(stripInvoiceTag(note1)).toBe('CoCo 飲料');
      expect(stripInvoiceTag(note2)).toBe('CoCo 飲料');
    });

    it('stripInvoiceTag 絕不可誤刪含有 Emoji 之生活記事主題標籤 (UTF-16 Surrogate Pair 防護)', () => {
      const groceryMemo = `[🛒 採買清單]\n賣場：全聯（可直接修改賣場）\n大家直接點右上方「＋我要買」追加補貨！\n- [ ] 鮮奶 / 燕麥奶`;
      expect(stripInvoiceTag(groceryMemo)).toBe(groceryMemo);

      const parcelMemo = `[📦 網購湊單]\n平台：酷澎 / 超商取貨`;
      expect(stripInvoiceTag(parcelMemo)).toBe(parcelMemo);

      const todoMemo = `[📌 待辦清單] 記得繳水電費`;
      expect(stripInvoiceTag(todoMemo)).toBe(todoMemo);
    });
  });

  describe('QR Code 品項解析與溢位合併', () => {
    it('左側 QR Code 品項解析 (parseTaiwanInvoiceLeftQRCodeItems)', () => {
      // 財政部標準電子發票左條碼需有 77 碼固定表頭，尾端接 :記載筆數:總筆數:編碼:品名:數量:單價
      const dummyHeader = 'A'.repeat(77);
      const leftTail = `${dummyHeader}:2:2:0:全脂鮮奶:1:89:白吐司:2:40`;
      const res = parseTaiwanInvoiceLeftQRCodeItems(leftTail);
      expect(res.items.length).toBe(2);
      expect(res.items[0]).toEqual({ name: '全脂鮮奶', quantity: 1, unitPrice: 89, amount: 89 });
      expect(res.items[1]).toEqual({ name: '白吐司', quantity: 2, unitPrice: 40, amount: 80 });
    });

    it('右側 QR Code 溢位品項解析 (parseTaiwanInvoiceRightQRCode)', () => {
      const rightQr = '**草莓果醬:1:65:抽取式衛生紙:3:120';
      const items = parseTaiwanInvoiceRightQRCode(rightQr);
      expect(items.length).toBe(2);
      expect(items[0].name).toBe('草莓果醬');
      expect(items[0].amount).toBe(65);
      expect(items[1].name).toBe('抽取式衛生紙');
      expect(items[1].amount).toBe(360);
    });

    it('左右雙條碼合併 (mergeParsedInvoiceData)', () => {
      const leftData: ParsedInvoiceData = {
        invoiceNumber: 'AB-12345678',
        rawInvoiceNumber: 'AB12345678',
        invoiceDate: '2026-10-20',
        periodKey: '2026-10',
        periodLabel: '115年 09-10月期',
        isQRCode: true,
        items: [{ name: '鮮奶', quantity: 1, unitPrice: 90, amount: 90 }],
      };

      const rightData: ParsedInvoiceData = {
        invoiceNumber: '',
        rawInvoiceNumber: '',
        invoiceDate: '',
        periodKey: '',
        periodLabel: '',
        isQRCode: true,
        isRightQRCode: true,
        items: [{ name: '麥片', quantity: 1, unitPrice: 150, amount: 150 }],
      };

      const merged = mergeParsedInvoiceData(leftData, rightData);
      expect(merged.invoiceNumber).toBe('AB-12345678');
      expect(merged.items?.length).toBe(2);
      expect(merged.itemsNote).toBe('鮮奶 $90、麥片 $150');
    });
  });

  describe('發票對獎中心視角篩選邏輯 (全部 vs 我的)', () => {
    const mockCurrentUser = { id: 'user-dad-uuid', display_name: '智爸' };
    const memberAliasMap: Record<string, any> = {
      'user-dad-alias': mockCurrentUser,
    };
    const getMemberById = (id?: string) => {
      if (!id) return undefined;
      if (id === mockCurrentUser.id) return mockCurrentUser;
      if (memberAliasMap[id]) return memberAliasMap[id];
      if (id === 'user-mom-uuid') return { id: 'user-mom-uuid', display_name: '瑩媽' };
      return undefined;
    };

    const isMine = (tx: { paid_by?: string; creator_id?: string }) => {
      if (!mockCurrentUser.id) return false;
      if (tx.paid_by === mockCurrentUser.id) return true;
      if (tx.creator_id && tx.creator_id === mockCurrentUser.id) return true;
      const payer = getMemberById(tx.paid_by);
      const me = getMemberById(mockCurrentUser.id);
      if (payer && me && payer.id === me.id) return true;
      if (payer && payer.id === mockCurrentUser.id) return true;
      return false;
    };

    const mockInvoices = [
      { id: 'tx-1', invoice_number: 'AB-12345678', paid_by: 'user-dad-uuid', amount: 150 },
      { id: 'tx-2', invoice_number: 'CD-87654321', paid_by: 'user-mom-uuid', amount: 300 },
      { id: 'tx-3', invoice_number: 'EF-11223344', paid_by: 'user-dad-alias', amount: 500 },
      { id: 'tx-4', invoice_number: 'GH-99887766', creator_id: 'user-dad-uuid', amount: 80 },
    ];

    it('scope="all" 時應保留所有家人的發票', () => {
      const filtered = mockInvoices.filter(t => !!t.invoice_number);
      expect(filtered.length).toBe(4);
    });

    it('scope="mine" 時應僅保留屬於我的發票 (包含直接 ID、別名映射與建立者)', () => {
      const filtered = mockInvoices.filter(t => !!t.invoice_number && isMine(t));
      expect(filtered.length).toBe(3);
      expect(filtered.map(t => t.id)).toEqual(['tx-1', 'tx-3', 'tx-4']);
      expect(filtered.some(t => t.id === 'tx-2')).toBe(false); // 媽媽的發票在 "我的" 模式下被隱藏
    });
  });

  describe('最新已開獎期別推算 (getLatestDrawnPeriodKey)', () => {
    it('11月4日尚未開獎時，最新已開獎應為 7-8月期 (2026-08)', () => {
      const res = getLatestDrawnPeriodKey('2026-11-04');
      expect(res.periodKey).toBe('2026-08');
      expect(res.periodLabel).toBe('115年 07-08月期');
    });

    it('11月26日已開獎時，最新已開獎應前進為 9-10月期 (2026-10)', () => {
      const res = getLatestDrawnPeriodKey('2026-11-26');
      expect(res.periodKey).toBe('2026-10');
      expect(res.periodLabel).toBe('115年 09-10月期');
    });

    it('12月10日（雙數月）最新已開獎應為 9-10月期 (2026-10)', () => {
      const res = getLatestDrawnPeriodKey('2026-12-10');
      expect(res.periodKey).toBe('2026-10');
      expect(res.periodLabel).toBe('115年 09-10月期');
    });

    it('隔年1月10日尚未開獎時，最新已開獎應為前一年 9-10月期 (2026-10)', () => {
      const res = getLatestDrawnPeriodKey('2027-01-10');
      expect(res.periodKey).toBe('2026-10');
    });

    it('隔年1月26日已開獎時，最新已開獎應為前一年 11-12月期 (2026-12)', () => {
      const res = getLatestDrawnPeriodKey('2027-01-26');
      expect(res.periodKey).toBe('2026-12');
      expect(res.periodLabel).toBe('115年 11-12月期');
    });
  });

  describe('發票對獎裝飾函式中獎狀態保留 (hydrateTransactionWithInvoice)', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { hydrateTransactionWithInvoice } = require('../ledgerUtils');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { getSweethomeInitialTransactions } = require('../../constants/sweethomeDemo');

    it('SWEETHOME 官方體驗帳本第一筆 7-11 咖啡發票應動態落於已開獎期別並命中六獎 200 元', () => {
      const txs = getSweethomeInitialTransactions();
      const firstTx = txs[0];
      const hydrated = hydrateTransactionWithInvoice(firstTx);

      expect(hydrated.invoice_status).toBe('won');
      expect(hydrated.invoice_prize_amount).toBe(200);
      expect(hydrated.invoice_prize_name).toBe('六獎');
    });

    it('SWEETHOME 當期日常發票（如 Costco）應如實呈現待開獎 (pending)', () => {
      const txs = getSweethomeInitialTransactions();
      const costcoTx = txs[1];
      const hydrated = hydrateTransactionWithInvoice(costcoTx);

      expect(hydrated.invoice_status).toBe('pending');
      expect(hydrated.invoice_prize_amount).toBe(0);
    });

    it('SWEETHOME 示範帳本應包含 4 位家庭成員（智爸、瑩媽、洋洋、豆豆）之完整收支與生活資料', () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { SWEETHOME_MEMBERS, SWEETHOME_ACCOUNTS } = require('../../constants/sweethomeDemo');
      const txs = getSweethomeInitialTransactions();

      expect(txs.length).toBe(41);

      // 4 位成員皆有交易紀錄
      SWEETHOME_MEMBERS.forEach((m: any) => {
        const memberTxs = txs.filter((t: any) => t.paid_by === m.id);
        expect(memberTxs.length).toBeGreaterThan(0);
      });

      // 豆豆專屬帳戶與生活交易檢驗
      const doudouAccount = SWEETHOME_ACCOUNTS.find((a: any) => a.user_id === SWEETHOME_MEMBERS[3].id);
      expect(doudouAccount).toBeDefined();
      expect(doudouAccount.name).toBe('豆豆存錢筒');

      const doudouTxs = txs.filter((t: any) => t.paid_by === SWEETHOME_MEMBERS[3].id);
      expect(doudouTxs.length).toBe(3); // 文具王國粉蠟筆、阿公獎勵金、小美冰淇淋
      expect(doudouTxs.some((t: any) => t.type === 'income')).toBe(true);
      expect(doudouTxs.some((t: any) => t.type === 'expense')).toBe(true);
    });
  });

  describe('補登發票保留消費時間 (applyInvoiceDatePreservingTime)', () => {
    it('傳入 YYYY-MM-DD 並搭配既有交易時間時，應維持原本地時分秒而非 UTC 00:00', () => {
      const baseDate = new Date(2026, 11, 6, 19, 47, 32, 332);
      const result = applyInvoiceDatePreservingTime('2026-12-06', baseDate.toISOString());

      expect(result).not.toBeNull();
      expect(result!.getFullYear()).toBe(2026);
      expect(result!.getMonth()).toBe(11);
      expect(result!.getDate()).toBe(6);
      expect(result!.getHours()).toBe(19);
      expect(result!.getMinutes()).toBe(47);
      expect(result!.getSeconds()).toBe(32);
      expect(result!.getMilliseconds()).toBe(332);
    });

    it('傳入 YYYY/MM/DD 變更為不同日期時，應更新年月日並保留原本地時分秒', () => {
      const baseDate = new Date(2026, 11, 9, 21, 15, 8, 0);
      const result = applyInvoiceDatePreservingTime('2026/12/05', baseDate);

      expect(result).not.toBeNull();
      expect(result!.getFullYear()).toBe(2026);
      expect(result!.getMonth()).toBe(11);
      expect(result!.getDate()).toBe(5);
      expect(result!.getHours()).toBe(21);
      expect(result!.getMinutes()).toBe(15);
      expect(result!.getSeconds()).toBe(8);
    });

    it('遇到非法日曆日期或空字串時，應安全回傳 null', () => {
      expect(applyInvoiceDatePreservingTime('')).toBeNull();
      expect(applyInvoiceDatePreservingTime('2026-02-31')).toBeNull();
      expect(applyInvoiceDatePreservingTime('not-a-date')).toBeNull();
    });
  });

  describe('交易發票清除與更新狀態解析 (resolveUpdatedTransactionInvoiceState)', () => {
    const burgerMisMatchedTx: Transaction = {
      id: 'tx_burger',
      ledger_id: 'ledger_1',
      creator_id: 'user_mom',
      category_id: 'cat_dining',
      amount: 125,
      type: 'expense',
      paid_by: 'user_mom',
      transacted_at: '2026-11-21T09:09:37.87+00:00',
      merchant: '鮮堡漢堡',
      payment_method: 'cash',
      note: '早餐漢堡\n發票明細：停車費 $125 [🧾 HR-47670660|2026-12||pending|0||matched_cloud|2026-12-10T04:00:00.000Z|手機條碼載具]',
      invoice_number: 'HR-47670660',
      invoice_period: '2026-12',
      invoice_random_code: '1234',
      invoice_status: 'pending',
      invoice_prize_amount: 0,
      invoice_sync_status: 'matched_cloud',
      cloud_synced_at: '2026-12-10T04:00:00.000Z',
      cloud_carrier_name: '手機條碼載具',
      invoice_items: [{ name: '停車費', quantity: 1, unit_price: 125, amount: 125 }],
      is_settled: false,
      created_at: '2026-11-21T09:09:38.252Z',
    };

    it('傳入空字串 invoice_number 清除發票時，應徹底清除所有發票與雲端同步欄位及備註隱藏標籤', () => {
      const resolved = resolveUpdatedTransactionInvoiceState({
        data: {
          invoice_number: '',
          invoice_random_code: '',
          note: '早餐漢堡',
        },
        existing: burgerMisMatchedTx,
      });

      expect(resolved.isClearingInvoice).toBe(true);
      expect(resolved.invoice_number).toBeUndefined();
      expect(resolved.invoice_period).toBeUndefined();
      expect(resolved.invoice_random_code).toBeUndefined();
      expect(resolved.invoice_status).toBeUndefined();
      expect(resolved.invoice_prize_amount).toBeUndefined();
      expect(resolved.invoice_prize_name).toBeUndefined();
      expect(resolved.invoice_sync_status).toBeUndefined();
      expect(resolved.cloud_synced_at).toBeUndefined();
      expect(resolved.cloud_carrier_name).toBeUndefined();
      expect(resolved.invoice_items).toBeUndefined();
      expect(resolved.effectiveNote).toBe('早餐漢堡');
    });

    it('僅傳入空字串 invoice_number 而未傳 note 時，亦應從原備註剝除發票隱藏標籤並保留手寫文字', () => {
      const resolved = resolveUpdatedTransactionInvoiceState({
        data: { invoice_number: '' },
        existing: burgerMisMatchedTx,
      });

      expect(resolved.isClearingInvoice).toBe(true);
      expect(resolved.effectiveNote).toBe('早餐漢堡\n發票明細：停車費 $125');
    });

    it('未傳入 invoice_number（undefined）只修改備註時，應完整保留既有發票與雲端同步資訊', () => {
      const resolved = resolveUpdatedTransactionInvoiceState({
        data: { note: '早餐漢堡加蛋' },
        existing: burgerMisMatchedTx,
      });

      expect(resolved.isClearingInvoice).toBe(false);
      expect(resolved.invoice_number).toBe('HR-47670660');
      expect(resolved.invoice_sync_status).toBe('matched_cloud');
      expect(resolved.cloud_synced_at).toBe('2026-12-10T04:00:00.000Z');
      expect(resolved.cloud_carrier_name).toBe('手機條碼載具');
      expect(resolved.invoice_items).toEqual([{ name: '停車費', quantity: 1, unit_price: 125, amount: 125 }]);
      expect(resolved.effectiveNote).toContain('早餐漢堡加蛋 [🧾 HR-47670660|');
    });

    it('清除鮮堡漢堡發票後再重新匯入日月亭停車費 CSV，鮮堡漢堡不再被補齊且停車費會獨立新增', () => {
      const resolved = resolveUpdatedTransactionInvoiceState({
        data: { invoice_number: '', invoice_random_code: '', note: '' },
        existing: burgerMisMatchedTx,
      });

      const clearedBurgerTx: Transaction = {
        ...burgerMisMatchedTx,
        note: resolved.effectiveNote,
        invoice_number: resolved.invoice_number,
        invoice_period: resolved.invoice_period,
        invoice_random_code: resolved.invoice_random_code,
        invoice_status: resolved.invoice_status,
        invoice_prize_amount: resolved.invoice_prize_amount,
        invoice_prize_name: resolved.invoice_prize_name,
        invoice_sync_status: resolved.invoice_sync_status,
        cloud_synced_at: resolved.cloud_synced_at,
        cloud_carrier_name: resolved.cloud_carrier_name,
        invoice_items: resolved.invoice_items,
      };

      const syncResult = processCloudInvoicesSync(
        [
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
        ],
        [clearedBurgerTx],
        [],
        [{ id: 'user_mom', display_name: '瑩媽' }],
        'user_dad',
        'ledger_1',
        'cat_general'
      );

      expect(syncResult.stats.updatedCount).toBe(0);
      expect(syncResult.stats.newCount).toBe(1);
      expect(syncResult.newTransactions[0].data.invoice_number).toBe('HR-47670660');
      expect(syncResult.newTransactions[0].data.merchant).toBe('日月亭');
      expect(syncResult.newTransactions[0].data.note).toBe('停車費 $125');
    });
  });

  describe('雲端發票已核對標籤 (reviewedAt / cloud_reviewed_at) 編解碼與狀態解析', () => {
    it('encodeInvoiceTag 傳入 reviewedAt 時應輸出第 10 欄且 decodeInvoiceTag 可正確還原，未傳則保持 9 欄', () => {
      const reviewedIso = '2026-12-10T05:30:00.000Z';
      const tag10 = encodeInvoiceTag({
        invoiceNumber: 'HN-19506627',
        periodKey: '2026-12',
        status: 'pending',
        prizeAmount: 0,
        syncStatus: 'matched_cloud',
        syncedAt: '2026-12-09T08:00:00.000Z',
        carrierName: '手機條碼載具',
        reviewedAt: reviewedIso,
      });

      expect(tag10).toBe(
        `[🧾 HN-19506627|2026-12||pending|0||matched_cloud|2026-12-09T08:00:00.000Z|手機條碼載具|${reviewedIso}]`
      );
      const decoded10 = decodeInvoiceTag(tag10);
      expect(decoded10?.reviewedAt).toBe(reviewedIso);
      expect(decoded10?.carrierName).toBe('手機條碼載具');

      const tag9 = encodeInvoiceTag({
        invoiceNumber: 'HN-19506627',
        periodKey: '2026-12',
        status: 'pending',
        prizeAmount: 0,
        syncStatus: 'matched_cloud',
        syncedAt: '2026-12-09T08:00:00.000Z',
        carrierName: '手機條碼載具',
      });
      expect(tag9).toBe(
        '[🧾 HN-19506627|2026-12||pending|0||matched_cloud|2026-12-09T08:00:00.000Z|手機條碼載具]'
      );
      expect(decodeInvoiceTag(tag9)?.reviewedAt).toBeUndefined();
    });

    it('hydrateTransactionWithInvoice 應從 note 第 10 欄還原 cloud_reviewed_at', () => {
      const reviewedIso = '2026-12-10T06:00:00.000Z';
      const hydrated = hydrateTransactionWithInvoice({
        id: 'tx_rev_1',
        ledger_id: 'ledger_1',
        amount: 1382,
        type: 'expense',
        transacted_at: '2026-11-28T00:32:00+08:00',
        merchant: '台灣電力公司',
        invoice_number: 'HN-19506627',
        note: `電費 [🧾 HN-19506627|2026-12||pending|0||matched_cloud|2026-12-09T08:00:00.000Z|手機條碼載具|${reviewedIso}]`,
      });
      expect(hydrated.cloud_reviewed_at).toBe(reviewedIso);
      expect(hydrated.invoice_sync_status).toBe('matched_cloud');
    });

    it('resolveUpdatedTransactionInvoiceState 應支援靜默寫入 cloud_reviewed_at、保留既有核對紀錄與清除發票時清空', () => {
      const syncedTx: Transaction = {
        id: 'tx_sync_1',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_utility',
        amount: 1382,
        type: 'expense',
        paid_by: 'user_mom',
        transacted_at: '2026-11-28T00:32:00+08:00',
        merchant: '台灣電力公司',
        note: '電費 [🧾 HN-19506627|2026-12||pending|0||matched_cloud|2026-12-09T08:00:00.000Z|手機條碼載具]',
        invoice_number: 'HN-19506627',
        invoice_period: '2026-12',
        invoice_status: 'pending',
        invoice_prize_amount: 0,
        invoice_sync_status: 'matched_cloud',
        cloud_synced_at: '2026-12-09T08:00:00.000Z',
        cloud_carrier_name: '手機條碼載具',
        is_settled: false,
        created_at: '2026-11-28T00:32:00+08:00',
      };

      const reviewedAt = '2026-12-10T06:15:00.000Z';
      const marked = resolveUpdatedTransactionInvoiceState({
        data: { cloud_reviewed_at: reviewedAt },
        existing: syncedTx,
      });
      expect(marked.cloud_reviewed_at).toBe(reviewedAt);
      expect(decodeInvoiceTag(marked.effectiveNote)?.reviewedAt).toBe(reviewedAt);

      const preserved = resolveUpdatedTransactionInvoiceState({
        data: { note: '電費已確認' },
        existing: { ...syncedTx, cloud_reviewed_at: reviewedAt, note: marked.effectiveNote },
      });
      expect(preserved.cloud_reviewed_at).toBe(reviewedAt);

      const cleared = resolveUpdatedTransactionInvoiceState({
        data: { invoice_number: '', note: '電費已確認' },
        existing: { ...syncedTx, cloud_reviewed_at: reviewedAt, note: marked.effectiveNote },
      });
      expect(cleared.isClearingInvoice).toBe(true);
      expect(cleared.cloud_reviewed_at).toBeUndefined();
      expect(cleared.effectiveNote).toBe('電費已確認');
    });
  });

  describe('發票對獎中心購買品項與備註摘要 (buildInvoicePurchaseSummary)', () => {
    it('僅有手動備註且含發票標籤、折抵標記、換行與發票明細前綴時，應輸出乾淨單行摘要', () => {
      const summary = buildInvoicePurchaseSummary({
        merchant: '全聯',
        note: '【🎁 點數 折抵 $50】 發票明細：鮮乳 $98\n土司 x2 $70\n[🧾 AB-12345678|2026-12|1234|pending|0]',
      });
      expect(summary).toBe('鮮乳 $98 · 土司 x2 $70');
    });

    it('僅有 invoice_items 時應輸出格式化之品項清單', () => {
      const summary = buildInvoicePurchaseSummary({
        merchant: '富秀coco',
        invoice_items: [
          { name: '珍珠奶茶', quantity: 2, unit_price: 50, amount: 100 },
          { name: '購物袋', quantity: 1, unit_price: 2, amount: 2 },
        ],
      });
      expect(summary).toBe('珍珠奶茶 x2 $100、購物袋 $2');
    });

    it('同時有備註與 invoice_items 時，備註已包含明細則不重複，否則以 · 合併顯示', () => {
      const deduplicated = buildInvoicePurchaseSummary({
        merchant: '鞋全家福',
        note: '發票明細：運動襪 $190、鞋墊 $120 [🧾 GX-67922076|2026-12||pending|0]',
        invoice_items: [
          { name: '運動襪', quantity: 1, unit_price: 190, amount: 190 },
          { name: '鞋墊', quantity: 1, unit_price: 120, amount: 120 },
        ],
      });
      expect(deduplicated).toBe('運動襪 $190、鞋墊 $120');

      const merged = buildInvoicePurchaseSummary({
        merchant: '鞋全家福',
        note: '幫爸爸買工作鞋 [🧾 GX-67922076|2026-12||pending|0]',
        invoice_items: [
          { name: '男款防水工作鞋', quantity: 1, unit_price: 654, amount: 654 },
        ],
      });
      expect(merged).toBe('幫爸爸買工作鞋 · 男款防水工作鞋 $654');

      const dedupWithX1 = buildInvoicePurchaseSummary({
        merchant: '富秀coco',
        note: '百香雙響炮 x1 $55、珍珠鮮奶茶 x1 $53 [🧾 HV-79054331|2026-12||pending|0]',
        invoice_items: [
          { name: '百香雙響炮', quantity: 1, unit_price: 55, amount: 55 },
          { name: '珍珠鮮奶茶', quantity: 1, unit_price: 53, amount: 53 },
        ],
      });
      expect(dedupWithX1).toBe('百香雙響炮 $55、珍珠鮮奶茶 $53');
    });

    it('備註內容與商家名稱完全相同時應回傳空字串', () => {
      const summary = buildInvoicePurchaseSummary({
        merchant: '富秀coco',
        note: '富秀coco [🧾 HV-79054331|2026-12||pending|0]',
      });
      expect(summary).toBe('');
    });

    it('沒有備註與品項明細時應回傳空字串', () => {
      expect(buildInvoicePurchaseSummary({ merchant: '鞋全家福' })).toBe('');
      expect(buildInvoicePurchaseSummary({})).toBe('');
    });
  });

  describe('發票隱藏標籤第 11 欄 (dismissedDupIds) 跨裝置同步編解碼與保留', () => {
    it('encodeInvoiceTag 傳入多筆 dismissedDupIds 時應輸出第 11 欄並正確還原，未傳不影響既有格式', () => {
      const tag11 = encodeInvoiceTag({
        invoiceNumber: 'GV-55479076',
        periodKey: '2026-12',
        status: 'pending',
        prizeAmount: 0,
        dismissedDupIds: ['tx_old_1', 'tx_old_2', 'tx_old_1'],
      });
      expect(tag11).toBe('[🧾 GV-55479076|2026-12||pending|0||||||tx_old_1,tx_old_2]');
      const decoded11 = decodeInvoiceTag(tag11);
      expect(decoded11?.dismissedDupIds).toEqual(['tx_old_1', 'tx_old_2']);
      expect(stripInvoiceTag(`炸雞 $310 ${tag11}`)).toBe('炸雞 $310');

      const tag6 = encodeInvoiceTag({
        invoiceNumber: 'GV-55479076',
        periodKey: '2026-12',
        status: 'pending',
        prizeAmount: 0,
      });
      expect(tag6).toBe('[🧾 GV-55479076|2026-12||pending|0|]');
      expect(decodeInvoiceTag(tag6)?.dismissedDupIds).toBeUndefined();
    });

    it('resolveUpdatedTransactionInvoiceState 修改備註時應自動保留既有 dismissedDupIds，清除發票時同步清空', () => {
      const baseTx: Transaction = {
        id: 'tx_inv_dup_keep',
        ledger_id: 'ledger_1',
        creator_id: 'user_dad',
        category_id: 'cat_dining',
        amount: 310,
        type: 'expense',
        paid_by: 'user_dad',
        transacted_at: '2026-12-15T12:00:00+08:00',
        merchant: '遠東百貨',
        note: '炸雞 $310 [🧾 GV-55479076|2026-12||pending|0||||||tx_manual_a,tx_manual_b]',
        invoice_number: 'GV-55479076',
        invoice_period: '2026-12',
        invoice_status: 'pending',
        invoice_dismissed_dup_ids: ['tx_manual_a', 'tx_manual_b'],
        is_settled: false,
        created_at: '2026-12-15',
      };

      const noteEdited = resolveUpdatedTransactionInvoiceState({
        data: { note: '炸雞加辣 $310' },
        existing: baseTx,
      });
      expect(noteEdited.invoice_dismissed_dup_ids).toEqual(['tx_manual_a', 'tx_manual_b']);
      expect(decodeInvoiceTag(noteEdited.effectiveNote)?.dismissedDupIds).toEqual([
        'tx_manual_a',
        'tx_manual_b',
      ]);

      const restoredAll = resolveUpdatedTransactionInvoiceState({
        data: { invoice_dismissed_dup_ids: [] },
        existing: baseTx,
      });
      expect(restoredAll.invoice_dismissed_dup_ids).toBeUndefined();
      expect(decodeInvoiceTag(restoredAll.effectiveNote)?.dismissedDupIds).toBeUndefined();

      const clearedInv = resolveUpdatedTransactionInvoiceState({
        data: { invoice_number: '' },
        existing: baseTx,
      });
      expect(clearedInv.invoice_dismissed_dup_ids).toBeUndefined();
      expect(clearedInv.effectiveNote).toBe('炸雞 $310');
    });
  });
});
