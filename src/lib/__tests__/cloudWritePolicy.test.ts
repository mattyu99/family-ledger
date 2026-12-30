import {
  executeCloudWrite,
  isMissingCloudRpcError,
  isTransientCloudWriteError,
  shouldPreserveCloudMembershipOnLeave,
} from '../cloudWritePolicy';

describe('cloudWritePolicy 雲端寫入分流與退出帳本防呆', () => {
  describe('isMissingCloudRpcError / isTransientCloudWriteError', () => {
    it('準確辨識缺少 RPC 與暫時性網路錯誤', () => {
      expect(isMissingCloudRpcError({ code: 'PGRST202' })).toBe(true);
      expect(isMissingCloudRpcError({ code: '42883' })).toBe(true);
      expect(isMissingCloudRpcError({ message: 'Could not find the function foo' })).toBe(true);
      expect(isMissingCloudRpcError({ message: 'permission denied' })).toBe(false);

      expect(isTransientCloudWriteError({ status: 503 })).toBe(true);
      expect(isTransientCloudWriteError({ message: 'Failed to fetch' })).toBe(true);
      expect(isTransientCloudWriteError({ status: 403, message: 'Forbidden' })).toBe(false);
    });
  });

  describe('executeCloudWrite', () => {
    it('RPC 一次成功不重試不走備援', async () => {
      const callRpc = jest.fn().mockResolvedValue({ data: { success: true, id: '1' }, error: null });
      const runFallback = jest.fn().mockResolvedValue({ ok: true });

      const res = await executeCloudWrite({ callRpc, runFallback, retryDelayMs: 0 });
      expect(res).toEqual({ ok: true, usedFallback: false, attempts: 1, data: { success: true, id: '1' } });
      expect(callRpc).toHaveBeenCalledTimes(1);
      expect(runFallback).not.toHaveBeenCalled();
    });

    it('業務拒絕時立即中止，不重試也不走備援', async () => {
      const callRpc = jest.fn().mockResolvedValue({
        data: { success: false, error: 'unauthorized', message: '只有管理員可操作' },
        error: null,
      });
      const runFallback = jest.fn().mockResolvedValue({ ok: true });

      const res = await executeCloudWrite({ callRpc, runFallback, retryDelayMs: 0 });
      expect(res).toEqual({
        ok: false,
        usedFallback: false,
        attempts: 1,
        reason: 'business_rejected',
        errorCode: 'unauthorized',
        message: '只有管理員可操作',
      });
      expect(callRpc).toHaveBeenCalledTimes(1);
      expect(runFallback).not.toHaveBeenCalled();
    });

    it('暫時性網路錯誤會重試，成功即回傳 ok；耗盡則回傳 rpc_error 且不走備援', async () => {
      const retryOk = jest
        .fn()
        .mockRejectedValueOnce(new Error('Failed to fetch'))
        .mockResolvedValueOnce({ data: { success: true }, error: null });
      const runFallback = jest.fn().mockResolvedValue({ ok: true });

      const okRes = await executeCloudWrite({ callRpc: retryOk, runFallback, maxRpcAttempts: 2, retryDelayMs: 0 });
      expect(okRes.ok).toBe(true);
      expect(okRes.attempts).toBe(2);
      expect(runFallback).not.toHaveBeenCalled();

      const retryFail = jest.fn().mockRejectedValue(new Error('Request timed out'));
      const failRes = await executeCloudWrite({ callRpc: retryFail, runFallback, maxRpcAttempts: 2, retryDelayMs: 0 });
      expect(failRes.ok).toBe(false);
      expect(failRes.reason).toBe('rpc_error');
      expect(failRes.attempts).toBe(2);
      expect(runFallback).not.toHaveBeenCalled();
    });

    it('缺少 RPC 時不重試直接走備援並如實反映結果', async () => {
      const missingRpc = jest.fn().mockResolvedValue({
        data: null,
        error: { code: 'PGRST202', message: 'function not found' },
      });
      const fbOk = jest.fn().mockResolvedValue({ ok: true });
      const okRes = await executeCloudWrite({ callRpc: missingRpc, runFallback: fbOk, retryDelayMs: 0 });
      expect(okRes).toEqual({ ok: true, usedFallback: true, attempts: 1, data: undefined });
      expect(missingRpc).toHaveBeenCalledTimes(1);

      const fbFail = jest.fn().mockResolvedValue({ ok: false, error: '備援寫入失敗' });
      const failRes = await executeCloudWrite({ callRpc: missingRpc, runFallback: fbFail, retryDelayMs: 0 });
      expect(failRes).toEqual({
        ok: false,
        usedFallback: true,
        attempts: 1,
        reason: 'fallback_failed',
        message: '備援寫入失敗',
      });
    });
  });

  describe('shouldPreserveCloudMembershipOnLeave', () => {
    it('帳本原始建立者退出時保留雲端成員列', () => {
      expect(
        shouldPreserveCloudMembershipOnLeave({
          ledgerCreatedBy: 'u-dad',
          userIdsToRemove: ['u-dad'],
          members: [
            { id: 'u-dad', role: 'owner' },
            { id: 'u-mom', role: 'owner' },
          ],
        })
      ).toEqual({ preserveCloudMembership: true, reason: 'creator' });
    });

    it('最後一位管理員退出時保留雲端成員列', () => {
      expect(
        shouldPreserveCloudMembershipOnLeave({
          ledgerCreatedBy: 'u-other',
          userIdsToRemove: ['u-mom'],
          members: [
            { id: 'u-mom', role: 'admin' },
            { id: 'u-kid', role: 'member' },
          ],
        })
      ).toEqual({ preserveCloudMembership: true, reason: 'last_admin' });
    });

    it('一般成員或尚有其他管理員時允許刪除雲端成員列', () => {
      expect(
        shouldPreserveCloudMembershipOnLeave({
          ledgerCreatedBy: 'u-dad',
          userIdsToRemove: ['u-kid'],
          members: [
            { id: 'u-dad', role: 'owner' },
            { id: 'u-kid', role: 'member' },
          ],
        })
      ).toEqual({ preserveCloudMembership: false });

      expect(
        shouldPreserveCloudMembershipOnLeave({
          ledgerCreatedBy: 'u-creator',
          userIdsToRemove: ['u-mom'],
          members: [
            { id: 'u-creator', role: 'owner' },
            { id: 'u-mom', role: 'admin' },
          ],
        })
      ).toEqual({ preserveCloudMembership: false });
    });
  });
});
