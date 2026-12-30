import { isCancelledAuthDeepLink, parseAuthSuccessDeepLink } from '../authDeepLink';

describe('authDeepLink 解析與防重複工具', () => {
  it('正確解析含 query tokens 的 login deep link', () => {
    const url =
      'familyledger://auth-success?action=login&code=123456&email=Test%40Gmail.com&access_token=at_abc1234567890&refresh_token=rt_xyz';
    const parsed = parseAuthSuccessDeepLink(url);
    expect(parsed).toEqual({
      action: 'login',
      code: '123456',
      email: 'test@gmail.com',
      accessToken: 'at_abc1234567890',
      refreshToken: 'rt_xyz',
      dedupKey: 'login|123456|test@gmail.com|at_abc1234567890',
    });
  });

  it('正確解析含 Android Intent 結尾與 fragment tokens 的網址', () => {
    const intentUrl =
      'intent://auth-success?action=login&code=654321&email=dad%40gmail.com&access_token=tok_end_1234567890&refresh_token=ref_1#Intent;scheme=familyledger;package=com.mattyu.familyledger;end';
    const parsedIntent = parseAuthSuccessDeepLink(intentUrl);
    expect(parsedIntent?.action).toBe('login');
    expect(parsedIntent?.code).toBe('654321');
    expect(parsedIntent?.email).toBe('dad@gmail.com');
    expect(parsedIntent?.accessToken).toBe('tok_end_1234567890');
    expect(parsedIntent?.refreshToken).toBe('ref_1');

    const fragUrl =
      'familyledger://auth-success?action=claim&code=111222&email=mom%40gmail.com#access_token=frag_at_9876543210&refresh_token=frag_rt_1';
    const parsedFrag = parseAuthSuccessDeepLink(fragUrl);
    expect(parsedFrag?.action).toBe('claim');
    expect(parsedFrag?.accessToken).toBe('frag_at_9876543210');
    expect(parsedFrag?.refreshToken).toBe('frag_rt_1');
  });

  it('正確辨識取消或錯誤連結，但 token 含 error 字串時不誤判', () => {
    expect(isCancelledAuthDeepLink('familyledger://auth-success?error=access_denied')).toBe(true);
    expect(parseAuthSuccessDeepLink('familyledger://auth-success?error=access_denied')).toBeNull();
    expect(isCancelledAuthDeepLink('familyledger://auth-cancelled')).toBe(true);
    expect(parseAuthSuccessDeepLink('familyledger://auth-cancelled')).toBeNull();
    expect(isCancelledAuthDeepLink('familyledger://other?foo=bar')).toBe(false);
    expect(parseAuthSuccessDeepLink('familyledger://other?foo=bar')).toBeNull();

    const safeTokenUrl =
      'familyledger://auth-success?action=login&email=user%40gmail.com&access_token=eyJhbGciOi_error_payload_12345&refresh_token=rt_ok';
    expect(isCancelledAuthDeepLink(safeTokenUrl)).toBe(false);
    expect(parseAuthSuccessDeepLink(safeTokenUrl)?.accessToken).toBe('eyJhbGciOi_error_payload_12345');
  });

  it('相同回呼產生相同 dedupKey，不同 code 或 token 產生不同 dedupKey', () => {
    const a1 = parseAuthSuccessDeepLink(
      'familyledger://auth-success?action=login&code=123456&email=a%40b.com&access_token=prefix_1_0123456789abcdef&refresh_token=r1'
    );
    const a2 = parseAuthSuccessDeepLink(
      'intent://auth-success?action=login&code=123456&email=a%40b.com&access_token=prefix_1_0123456789abcdef&refresh_token=r1#Intent;scheme=familyledger;end'
    );
    const b = parseAuthSuccessDeepLink(
      'familyledger://auth-success?action=login&code=654321&email=a%40b.com&access_token=prefix_2_fedcba9876543210&refresh_token=r2'
    );
    expect(a1?.dedupKey).toBe(a2?.dedupKey);
    expect(a1?.dedupKey).not.toBe(b?.dedupKey);
  });
});
