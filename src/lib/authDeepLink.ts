export interface ParsedAuthSuccessDeepLink {
  action: 'login' | 'claim' | 'bind_google';
  code: string | null;
  email: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  dedupKey: string;
}

function splitUrlParts(url: string): { pathPart: string; queryPart: string; hashPart: string } {
  let working = url.trim();
  let hashPart = '';
  const hashIdx = working.indexOf('#');
  if (hashIdx !== -1) {
    hashPart = working.substring(hashIdx + 1);
    working = working.substring(0, hashIdx);
  }
  // 排除 Android Intent 結尾（Intent;scheme=...;end）
  if (hashPart.startsWith('Intent;')) {
    hashPart = '';
  }

  let pathPart = working;
  let queryPart = '';
  const queryIdx = working.indexOf('?');
  if (queryIdx !== -1) {
    pathPart = working.substring(0, queryIdx);
    queryPart = working.substring(queryIdx + 1);
  }

  return { pathPart, queryPart, hashPart };
}

export function isCancelledAuthDeepLink(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const { pathPart, queryPart, hashPart } = splitUrlParts(url);
  if (pathPart.toLowerCase().includes('auth-cancelled')) return true;

  const searchParams = new URLSearchParams(queryPart);
  const hashParams = new URLSearchParams(hashPart);

  const errParam = searchParams.get('error') || hashParams.get('error');
  const errDesc = searchParams.get('error_description') || hashParams.get('error_description');
  if (errParam || errDesc) return true;

  if (queryPart.toLowerCase().includes('access_denied') || hashPart.toLowerCase().includes('access_denied')) {
    return true;
  }

  return false;
}

export function parseAuthSuccessDeepLink(url: string): ParsedAuthSuccessDeepLink | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (
    !trimmed.startsWith('familyledger://auth-success') &&
    !trimmed.includes('//auth-success')
  ) {
    return null;
  }
  if (isCancelledAuthDeepLink(trimmed)) {
    return null;
  }

  const { queryPart, hashPart } = splitUrlParts(trimmed);
  const searchParams = new URLSearchParams(queryPart);
  const hashParams = new URLSearchParams(hashPart);

  const rawAction = (searchParams.get('action') || hashParams.get('action') || 'bind_google').trim();
  const action: 'login' | 'claim' | 'bind_google' =
    rawAction === 'login' || rawAction === 'claim' ? rawAction : 'bind_google';

  const code = searchParams.get('code') || hashParams.get('code') || null;
  const rawEmail = searchParams.get('email') || hashParams.get('email') || '';
  const email = rawEmail.trim().toLowerCase() || null;
  const accessToken = searchParams.get('access_token') || hashParams.get('access_token') || null;
  const refreshToken = searchParams.get('refresh_token') || hashParams.get('refresh_token') || null;

  const dedupKey = `${action}|${code || ''}|${email || ''}|${accessToken ? accessToken.slice(-16) : ''}`;

  return {
    action,
    code,
    email,
    accessToken,
    refreshToken,
    dedupKey,
  };
}
