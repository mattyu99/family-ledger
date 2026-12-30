import {
  DEFAULT_MAX_OFFLINE_RETRIES,
  isBusinessRejectionRpcResponse,
  isPermanentOfflineSyncError,
  resolveOfflineMutationOutcome,
} from '../offlineSyncPolicy';

describe('offlineSyncPolicy 離線補同步分流與防死鎖政策', () => {
  describe('isPermanentOfflineSyncError', () => {
    it('辨識權限拒絕、格式錯誤與唯讀保護為永久性錯誤', () => {
      expect(isPermanentOfflineSyncError({ code: '42501', message: 'permission denied' })).toBe(true);
      expect(isPermanentOfflineSyncError({ code: '22P02', message: 'invalid input syntax' })).toBe(true);
      expect(isPermanentOfflineSyncError({ code: '23503', message: 'foreign key violation' })).toBe(true);
      expect(isPermanentOfflineSyncError({ code: '23514', message: 'check constraint' })).toBe(true);
      expect(isPermanentOfflineSyncError({ status: 403, message: 'Forbidden' })).toBe(true);
      expect(isPermanentOfflineSyncError({ statusCode: 401, message: 'Unauthorized' })).toBe(true);
      expect(isPermanentOfflineSyncError(new Error('demo_ledger_read_only'))).toBe(true);
    });

    it('不將網路瞬斷、逾時與 5xx 誤判為永久性錯誤', () => {
      expect(isPermanentOfflineSyncError(new Error('Failed to fetch'))).toBe(false);
      expect(isPermanentOfflineSyncError({ status: 503, message: 'Service unavailable' })).toBe(false);
      expect(isPermanentOfflineSyncError({ message: 'Request timeout' })).toBe(false);
      expect(isPermanentOfflineSyncError(null)).toBe(false);
    });
  });

  describe('isBusinessRejectionRpcResponse', () => {
    it('正確辨識 RPC success === false', () => {
      expect(isBusinessRejectionRpcResponse({ success: false, error: 'unauthorized' })).toBe(true);
      expect(isBusinessRejectionRpcResponse({ success: true })).toBe(false);
      expect(isBusinessRejectionRpcResponse({})).toBe(false);
      expect(isBusinessRejectionRpcResponse(null)).toBe(false);
    });
  });

  describe('resolveOfflineMutationOutcome', () => {
    it('雲端成功時回傳 synced', () => {
      expect(
        resolveOfflineMutationOutcome({ succeeded: true, rowsAffected: 1, error: null })
      ).toEqual({ action: 'synced' });
    });

    it('RPC 業務拒絕時立即 drop_permanent', () => {
      const outcome = resolveOfflineMutationOutcome({
        succeeded: false,
        rowsAffected: 0,
        error: new Error('無法修改示範帳本'),
        businessRejected: true,
        retryCount: 0,
      });
      expect(outcome).toEqual({ action: 'drop_permanent', reason: '無法修改示範帳本' });
    });

    it('無錯誤且影響 0 筆時回傳 drop_obsolete', () => {
      expect(
        resolveOfflineMutationOutcome({ succeeded: false, rowsAffected: 0, error: null })
      ).toEqual({ action: 'drop_obsolete', reason: '雲端已無此筆交易，安全出列' });
    });

    it('網路錯誤且未達重試上限時回傳 retry', () => {
      const netErr = new Error('Failed to fetch');
      const outcome = resolveOfflineMutationOutcome({
        succeeded: false,
        rowsAffected: 0,
        error: netErr,
        retryCount: 1,
        maxRetries: DEFAULT_MAX_OFFLINE_RETRIES,
      });
      expect(outcome.action).toBe('retry');
      if (outcome.action === 'retry') {
        expect(outcome.error).toBe(netErr);
      }
    });

    it('網路錯誤超過最大重試次數時回傳 drop_permanent 防死鎖', () => {
      const outcome = resolveOfflineMutationOutcome({
        succeeded: false,
        rowsAffected: 0,
        error: new Error('Network error'),
        retryCount: DEFAULT_MAX_OFFLINE_RETRIES,
      });
      expect(outcome.action).toBe('drop_permanent');
      if (outcome.action === 'drop_permanent') {
        expect(outcome.reason).toContain(`超過最大重試次數 (${DEFAULT_MAX_OFFLINE_RETRIES})`);
      }
    });

    it('永久性權限錯誤即使 retryCount=0 也立即 drop_permanent', () => {
      const outcome = resolveOfflineMutationOutcome({
        succeeded: false,
        rowsAffected: 0,
        error: { code: '42501', message: 'permission denied for table transactions' },
        retryCount: 0,
      });
      expect(outcome.action).toBe('drop_permanent');
    });
  });
});
