export const DEFAULT_MAX_OFFLINE_RETRIES = 5;

export type OfflineMutationOutcome =
  | { action: 'synced' }
  | { action: 'drop_obsolete'; reason: string }
  | { action: 'drop_permanent'; reason: string }
  | { action: 'retry'; error: Error };

function extractErrorMessage(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message || '';
  if (typeof err === 'object') {
    const e = err as { message?: unknown; error?: unknown };
    return String(e.message ?? e.error ?? '');
  }
  return String(err);
}

export function isBusinessRejectionRpcResponse(rpcRes: unknown): boolean {
  if (!rpcRes || typeof rpcRes !== 'object') return false;
  return (rpcRes as { success?: unknown }).success === false;
}

export function isPermanentOfflineSyncError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; status?: unknown; statusCode?: unknown; message?: unknown; error?: unknown };
  const code = String(e.code ?? '').toUpperCase();
  if (code === '42501' || code === '22P02' || code === '23503' || code === '23514') {
    return true;
  }

  const rawStatus = Number(e.status ?? e.statusCode);
  if (Number.isFinite(rawStatus) && (rawStatus === 400 || rawStatus === 401 || rawStatus === 403 || rawStatus === 422)) {
    return true;
  }

  const msg = extractErrorMessage(err).toLowerCase();
  const permanentKeywords = [
    'unauthorized',
    'permission denied',
    'demo_ledger_read_only',
    'forbidden',
    'invalid input syntax',
    'violates row-level security',
  ];
  return permanentKeywords.some((kw) => msg.includes(kw));
}

export function resolveOfflineMutationOutcome(params: {
  succeeded: boolean;
  rowsAffected: number;
  error: unknown;
  businessRejected?: boolean;
  retryCount?: number;
  maxRetries?: number;
}): OfflineMutationOutcome {
  if (params.succeeded) {
    return { action: 'synced' };
  }

  const errMsg = extractErrorMessage(params.error);
  if (params.businessRejected) {
    return {
      action: 'drop_permanent',
      reason: errMsg || '雲端規則拒絕此異動',
    };
  }

  if (!params.error && params.rowsAffected === 0) {
    return {
      action: 'drop_obsolete',
      reason: '雲端已無此筆交易，安全出列',
    };
  }

  if (isPermanentOfflineSyncError(params.error)) {
    return {
      action: 'drop_permanent',
      reason: errMsg || '永久性權限或資料錯誤',
    };
  }

  const retryCount = params.retryCount ?? 0;
  const maxRetries = params.maxRetries ?? DEFAULT_MAX_OFFLINE_RETRIES;
  if (retryCount >= maxRetries) {
    return {
      action: 'drop_permanent',
      reason: `超過最大重試次數 (${maxRetries})：${errMsg || '未知錯誤'}`,
    };
  }

  return {
    action: 'retry',
    error: params.error instanceof Error ? params.error : new Error(errMsg || '雲端同步失敗'),
  };
}
