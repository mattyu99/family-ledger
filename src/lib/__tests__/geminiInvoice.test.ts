import {
  transformGeminiResultToInvoice,
  isGeminiAIAvailable,
  classifyGeminiError,
  GEMINI_VISION_CANDIDATE_MODELS,
} from '../geminiInvoice';

describe('geminiInvoice', () => {
  it('correctly transforms AI response for traditional cash register receipt', () => {
    const aiResult = {
      invoiceNumber: 'EE21608064',
      invoiceDate: '2026-10-14',
      totalAmount: 440,
      merchantName: '桃園市中壢區實踐路225之1號',
      itemsSummary: null,
    };

    const transformed = transformGeminiResultToInvoice(aiResult);
    expect(transformed).not.toBeNull();
    expect(transformed?.invoiceNumber).toBe('EE-21608064');
    expect(transformed?.rawInvoiceNumber).toBe('EE21608064');
    expect(transformed?.totalAmount).toBe(440);
    expect(transformed?.invoiceDate).toBe('2026-10-14');
    expect(transformed?.merchantName).toBe('桃園市中壢區實踐路225之1號');
    expect(transformed?.periodKey).toBe('2026-10');
    expect(transformed?.periodLabel).toBe('115年 09-10月期');
  });

  it('handles formatted invoice number and string amount', () => {
    const aiResult = {
      invoiceNumber: 'EE-21608064',
      invoiceDate: '2026-10-14',
      totalAmount: '$440',
      merchantName: '美味小吃店',
      itemsSummary: '排骨飯 $120、紅茶 $30',
    };

    const transformed = transformGeminiResultToInvoice(aiResult);
    expect(transformed).not.toBeNull();
    expect(transformed?.invoiceNumber).toBe('EE-21608064');
    expect(transformed?.totalAmount).toBe(440);
    expect(transformed?.merchantName).toBe('美味小吃店');
    expect(transformed?.itemsNote).toBe('排骨飯 $120、紅茶 $30');
  });

  it('returns null if neither invoice number nor valid amount exists', () => {
    const emptyResult = {
      invoiceNumber: null,
      invoiceDate: null,
      totalAmount: null,
      merchantName: null,
      itemsSummary: null,
    };

    const transformed = transformGeminiResultToInvoice(emptyResult);
    expect(transformed).toBeNull();
  });

  it('confirms AI availability based on environment', () => {
    expect(typeof isGeminiAIAvailable()).toBe('boolean');
  });

  it('infers defaultCategoryName from itemsSummary even when merchantName is generic or missing', () => {
    const aiResult = {
      invoiceNumber: 'AA-12345678',
      invoiceDate: '2026-11-29',
      totalAmount: 180,
      merchantName: '桃園市中壢區巷口小店',
      itemsSummary: '排骨便當 $120、紅茶 $60',
    };

    const transformed = transformGeminiResultToInvoice(aiResult);
    expect(transformed?.defaultCategoryName).toBe('餐飲伙食');

    const noMerchantResult = transformGeminiResultToInvoice({
      invoiceNumber: 'BB-12345678',
      invoiceDate: '2026-11-29',
      totalAmount: 550,
      merchantName: null,
      itemsSummary: '95無鉛汽油 $550',
    });
    expect(noMerchantResult?.defaultCategoryName).toBe('交通出行');
  });

  it('classifies Gemini error codes accurately for user-facing alerts', () => {
    expect(classifyGeminiError(401, 'The bound service account is deleted or disabled')).toBe('auth_invalid');
    expect(classifyGeminiError(undefined, 'ACCOUNT_STATE_INVALID')).toBe('auth_invalid');
    expect(classifyGeminiError(429, 'RESOURCE_EXHAUSTED')).toBe('quota_exceeded');
    expect(classifyGeminiError(undefined, 'AbortError: 請求逾時')).toBe('timeout');
    expect(classifyGeminiError(undefined, 'TypeError: Failed to fetch')).toBe('network');
    expect(classifyGeminiError(500, 'Unexpected failure')).toBe('unknown');
  });

  it('does not embed any hardcoded legacy API key and lists stable candidate models', () => {
    expect(GEMINI_VISION_CANDIDATE_MODELS).toContain('gemini-2.5-flash');
    expect(GEMINI_VISION_CANDIDATE_MODELS).toContain('gemini-2.5-flash-lite');

    const prevEnvKey = process.env.EXPO_PUBLIC_GEMINI_API_KEY;
    delete process.env.EXPO_PUBLIC_GEMINI_API_KEY;
    try {
      let availableWithoutEnvOrCloud = true;
      jest.isolateModules(() => {
        jest.doMock('../supabase', () => ({
          supabase: {},
          officialSupabase: {},
          DEFAULT_IS_CONFIGURED: false,
          isSupabaseConfigured: () => false,
          isCustomSupabaseBackend: () => false,
        }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const isolated = require('../geminiInvoice');
        availableWithoutEnvOrCloud = isolated.isGeminiAIAvailable();
      });
      expect(availableWithoutEnvOrCloud).toBe(false);
    } finally {
      if (prevEnvKey !== undefined) {
        process.env.EXPO_PUBLIC_GEMINI_API_KEY = prevEnvKey;
      }
    }
  });
});
