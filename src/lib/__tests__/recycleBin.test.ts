/* eslint-disable @typescript-eslint/no-require-imports */
import {
  RECYCLE_BIN_RETENTION_DAYS,
  canViewDeletedTransactionRecord,
  computeRemainingRetentionDays,
  computeRestoreBalanceDeltas,
  formatDeletedSnapshotSummary,
  getDeleteSourceLabel,
  isWithinRecycleBinWindow,
} from '../recycleBin';
import { DeletedTransactionRecord, PaymentAccount } from '../../types/database';

const fs = require('fs') as any;
const path = require('path') as any;
declare const __dirname: string;

const makeAccount = (overrides: Partial<PaymentAccount>): PaymentAccount => ({
  id: 'acc-1',
  ledger_id: 'ledger-1',
  name: '悠遊卡',
  type: 'stored_value',
  balance: 500,
  sort_order: 0,
  created_at: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('recycleBin 交易回收桶核心純邏輯與 SQL 完整性測試', () => {
  describe('1. 保留天數計算 (預設 30 天)', () => {
    const fixedNow = new Date('2026-12-20T12:00:00.000Z').getTime();

    it('剛刪除與 5 天前刪除應正確回傳剩餘天數與在保留期內', () => {
      const justNow = new Date(fixedNow).toISOString();
      const fiveDaysAgo = new Date(fixedNow - 5 * 24 * 60 * 60 * 1000).toISOString();

      expect(RECYCLE_BIN_RETENTION_DAYS).toBe(30);
      expect(computeRemainingRetentionDays(justNow, 30, fixedNow)).toBe(30);
      expect(computeRemainingRetentionDays(fiveDaysAgo, 30, fixedNow)).toBe(25);
      expect(isWithinRecycleBinWindow(fiveDaysAgo, 30, fixedNow)).toBe(true);
    });

    it('超過 30 天或無效日期應回傳 0 天與不在保留期內', () => {
      const expired = new Date(fixedNow - 31 * 24 * 60 * 60 * 1000).toISOString();
      expect(computeRemainingRetentionDays(expired, 30, fixedNow)).toBe(0);
      expect(isWithinRecycleBinWindow(expired, 30, fixedNow)).toBe(false);
      expect(computeRemainingRetentionDays('invalid-date', 30, fixedNow)).toBe(0);
      expect(isWithinRecycleBinWindow('', 30, fixedNow)).toBe(false);
    });
  });

  describe('2. canViewDeletedTransactionRecord 個人私密記事隔離', () => {
    const basePersonalMemo: DeletedTransactionRecord = {
      id: 'tx-memo-1',
      ledger_id: 'ledger-1',
      deleted_at: '2026-12-20T00:00:00.000Z',
      snapshot: {
        type: 'memo',
        paid_by: 'user-mom',
        creator_id: 'user-mom',
        reminder_target: 'personal',
        merchant: 'memo|tgt:personal',
        note: '買生日禮物驚喜',
      },
    };

    it('個人記事僅本人（paid_by / creator_id）可見，其他成員與未登入者不可見', () => {
      expect(canViewDeletedTransactionRecord(basePersonalMemo, 'user-mom')).toBe(true);
      expect(canViewDeletedTransactionRecord(basePersonalMemo, 'user-dad')).toBe(false);
      expect(canViewDeletedTransactionRecord(basePersonalMemo, null)).toBe(false);
    });

    it('僅透過 merchant 標籤編碼 tgt:personal 的舊式記事也應隔離保護', () => {
      const encodedOnly: DeletedTransactionRecord = {
        id: 'tx-memo-2',
        ledger_id: 'ledger-1',
        deleted_at: '2026-12-20T00:00:00.000Z',
        snapshot: {
          type: 'expense',
          paid_by: 'user-dad',
          creator_id: 'user-dad',
          merchant: 'remind:2026-12-25|tgt:personal',
          note: '秘密備忘',
        },
      };
      expect(canViewDeletedTransactionRecord(encodedOnly, 'user-dad')).toBe(true);
      expect(canViewDeletedTransactionRecord(encodedOnly, 'user-mom')).toBe(false);
    });

    it('全家記事、一般收支與無快照舊紀錄應對全體成員可見', () => {
      const familyMemo: DeletedTransactionRecord = {
        id: 'tx-memo-3',
        ledger_id: 'ledger-1',
        deleted_at: '2026-12-20T00:00:00.000Z',
        snapshot: { type: 'memo', paid_by: 'user-mom', reminder_target: 'family', note: '記得倒垃圾' },
      };
      const legacyNoSnap: DeletedTransactionRecord = {
        id: 'tx-old',
        ledger_id: 'ledger-1',
        deleted_at: '2026-12-20T00:00:00.000Z',
        snapshot: null,
      };
      expect(canViewDeletedTransactionRecord(familyMemo, 'user-dad')).toBe(true);
      expect(canViewDeletedTransactionRecord(legacyNoSnap, 'user-dad')).toBe(true);
    });
  });

  describe('3. getDeleteSourceLabel 來源標籤轉換', () => {
    it('可正確區分手動刪除、發票重複合併與離線同步刪除', () => {
      expect(getDeleteSourceLabel('manual').label).toBe('手動刪除');
      expect(getDeleteSourceLabel('duplicate_merge').label).toBe('發票重複合併');
      expect(getDeleteSourceLabel('duplicate_merge').tone).toBe('merge');
      expect(getDeleteSourceLabel('offline_sync').label).toBe('離線同步刪除');
      expect(getDeleteSourceLabel(undefined).label).toBe('手動刪除');
    });
  });

  describe('4. computeRestoreBalanceDeltas 還原餘額反向計算', () => {
    const easyCard = makeAccount({ id: 'acc-card', name: '爸爸悠遊卡', type: 'stored_value', balance: 500 });
    const bankAcc = makeAccount({ id: 'acc-bank', name: '國泰活存', type: 'bank', balance: 10000 });
    const creditCard = makeAccount({ id: 'acc-cc', name: '國泰 CUBE 卡', type: 'credit_card', balance: 0 });
    const accounts = [easyCard, bankAcc, creditCard];

    it('儲值卡支出還原應扣回金額；儲值卡收入還原應補回金額', () => {
      const expDeltas = computeRestoreBalanceDeltas(
        { type: 'expense', payment_method: 'stored_value', account_id: 'acc-card', amount: 120 },
        accounts
      );
      expect(expDeltas.get('acc-card')).toBe(-120);

      const incDeltas = computeRestoreBalanceDeltas(
        { type: 'income', payment_method: 'stored_value', account_id: 'acc-card', amount: 80 },
        accounts
      );
      expect(incDeltas.get('acc-card')).toBe(80);
    });

    it('銀行轉帳還原（含手續費）應扣回轉出金額加手續費，並補回轉入帳戶', () => {
      const txDeltas = computeRestoreBalanceDeltas(
        {
          type: 'transfer',
          payment_method: 'transfer',
          account_id: 'acc-bank',
          linked_transaction_id: 'acc-card',
          amount: 1000,
          note: '【🏦 手續費 $15】自動加值',
        },
        accounts
      );
      expect(txDeltas.get('acc-bank')).toBe(-1015);
      expect(txDeltas.get('acc-card')).toBe(1000);
    });

    it('信用卡一般消費還原不得變動任何帳戶餘額', () => {
      const ccDeltas = computeRestoreBalanceDeltas(
        { type: 'expense', payment_method: 'credit_card', account_id: 'acc-cc', amount: 880 },
        accounts
      );
      expect(ccDeltas.size).toBe(0);
    });
  });

  describe('5. formatDeletedSnapshotSummary 摘要清理與防標籤外洩', () => {
    it('支出交易應剝離備註內的發票中繼標籤並單獨取出發票號碼', () => {
      const record: DeletedTransactionRecord = {
        id: 'tx-exp-1',
        ledger_id: 'ledger-1',
        deleted_at: '2026-12-20T01:00:00.000Z',
        snapshot: {
          type: 'expense',
          merchant: '御冠園湯包',
          amount: 595,
          note: '鮮肉湯包三籠 [🧾 GX-67922326|2026-12|4784|pending|0|]',
        },
      };
      const summary = formatDeletedSnapshotSummary(record);
      expect(summary.title).toBe('御冠園湯包');
      expect(summary.amount).toBe(595);
      expect(summary.invoiceNumber).toBe('GX-67922326');
      expect(summary.subtitleNote).toBe('鮮肉湯包三籠');
      expect(summary.subtitleNote).not.toContain('[🧾');
    });

    it('生活記事應剝離 memo / remind 系統中繼標籤，不外洩原始內部字串', () => {
      const record: DeletedTransactionRecord = {
        id: 'tx-memo-clean',
        ledger_id: 'ledger-1',
        deleted_at: '2026-12-20T01:00:00.000Z',
        snapshot: {
          type: 'memo',
          amount: 0,
          merchant: 'remind:2026-12-25|tgt:family',
          note: '[memo|done:abc] [🎒 學校親子]\n帶自然課本',
        },
      };
      const summary = formatDeletedSnapshotSummary(record);
      expect(summary.txType).toBe('memo');
      expect(summary.title).not.toContain('remind:');
      expect(summary.title).not.toContain('memo|');
      expect(summary.subtitleNote).not.toContain('[memo|');
      expect(summary.subtitleNote).toContain('帶自然課本');
    });

    it('無快照舊紀錄應顯示清楚的升級前說明', () => {
      const summary = formatDeletedSnapshotSummary({
        id: 'tx-legacy',
        ledger_id: 'ledger-1',
        deleted_at: '2026-12-19T15:53:10.000Z',
        snapshot: null,
      });
      expect(summary.title).toBe('系統升級前刪除紀錄');
      expect(summary.amount).toBe(0);
    });
  });

  describe('6. Migration SQL 完整性與權限安全檢查', () => {
    const sqlPath = path.resolve(__dirname, '../../../supabase/migrations/20261220_transaction_recycle_bin.sql');
    const sql: string = fs.readFileSync(sqlPath, 'utf-8');

    it('應包含全部必要欄位、觸發器、RPC 函式與嚴格授權設定', () => {
      expect(sql).toContain('ADD COLUMN IF NOT EXISTS snapshot JSONB');
      expect(sql).toContain('ADD COLUMN IF NOT EXISTS splits_snapshot JSONB');
      expect(sql).toContain('ADD COLUMN IF NOT EXISTS deleted_by UUID');
      expect(sql).toContain('ADD COLUMN IF NOT EXISTS deleted_by_name TEXT');
      expect(sql).toContain('ADD COLUMN IF NOT EXISTS delete_source TEXT');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.log_transaction_deletion()');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.secure_delete_transaction(');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.secure_restore_deleted_transaction(');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.secure_purge_deleted_snapshot(');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.secure_purge_expired_deleted_snapshots(');
      expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.secure_purge_expired_deleted_snapshots(INT) TO service_role');
      expect(sql).toContain('20261220_transaction_recycle_bin');
    });
  });
});
