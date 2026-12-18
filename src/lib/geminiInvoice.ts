import {
  ParsedInvoiceData,
  formatInvoiceNumber,
  getInvoicePeriodKey,
  cleanBusinessName,
  inferCategoryFromIndustry,
} from './invoice';
import {
  supabase,
  officialSupabase,
  DEFAULT_IS_CONFIGURED,
  isSupabaseConfigured,
  isCustomSupabaseBackend,
} from './supabase';

const decodeKey = (raw: string): string => {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (trimmed.startsWith('QVEu') || (trimmed.length > 50 && !trimmed.startsWith('AQ.'))) {
    try {
      if (typeof atob === 'function') {
        return atob(trimmed);
      }
      if (typeof (globalThis as any).Buffer !== 'undefined') {
        return (globalThis as any).Buffer.from(trimmed, 'base64').toString('utf-8');
      }
    } catch {
      return trimmed;
    }
  }
  return trimmed;
};

// 優先自環境變數讀取 Google Gemini API 金鑰（安全架構下應將金鑰配置於雲端 Edge Function Secrets，前端預設不硬編碼任何金鑰）
const RAW_GEMINI_KEY = process.env.EXPO_PUBLIC_GEMINI_API_KEY || '';
const GEMINI_API_KEY = decodeKey(RAW_GEMINI_KEY);

export const GEMINI_VISION_CANDIDATE_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-3.1-flash-lite-preview',
] as const;

export type GeminiVisionErrorCode =
  | 'not_configured'
  | 'auth_invalid'
  | 'quota_exceeded'
  | 'timeout'
  | 'network'
  | 'edge_outdated'
  | 'parse_empty'
  | 'unknown';

export interface GeminiVisionDetailedResult<T> {
  data: T | null;
  errorCode?: GeminiVisionErrorCode;
  errorMessage?: string;
  rawStatus?: number;
}

/**
 * 依據 HTTP 狀態碼與錯誤訊息歸類 Gemini 視覺辨識錯誤原因
 */
export const classifyGeminiError = (
  status?: number,
  rawMessage?: string
): GeminiVisionErrorCode => {
  const msg = String(rawMessage || '').toLowerCase();
  if (
    status === 401 ||
    status === 403 ||
    msg.includes('account_state_invalid') ||
    msg.includes('unauthenticated') ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied') ||
    msg.includes('secret not configured') ||
    msg.includes('service account')
  ) {
    return 'auth_invalid';
  }
  if (
    status === 429 ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
  ) {
    return 'quota_exceeded';
  }
  if (msg.includes('逾時') || msg.includes('timeout') || msg.includes('aborterror')) {
    return 'timeout';
  }
  if (
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('err_network') ||
    msg.includes('fetch failed')
  ) {
    return 'network';
  }
  return 'unknown';
};

/**
 * 檢查目前是否具備 Google AI 發票辨識能力
 * 只要本機具備有效金鑰或已連接 Supabase 雲端 (可透過 Edge Function 代理) 即為可用
 */
export const isGeminiAIAvailable = (): boolean => {
  return Boolean(GEMINI_API_KEY && GEMINI_API_KEY.trim().length > 10) || isSupabaseConfigured() || DEFAULT_IS_CONFIGURED;
};

export interface GeminiInvoiceResult {
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  totalAmount?: number | string | null;
  merchantName?: string | null;
  itemsSummary?: string | null;
  source?: string;
}

/**
 * 將 Gemini 辨識出的結構化 JSON 物件轉換為標準發票資料型別 (ParsedInvoiceData)
 */
export const transformGeminiResultToInvoice = (
  parsedAI: GeminiInvoiceResult
): ParsedInvoiceData | null => {
  if (!parsedAI) return null;

  const rawNum = (parsedAI.invoiceNumber || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const totalAmountNum =
    parsedAI.totalAmount !== null && parsedAI.totalAmount !== undefined
      ? parseInt(String(parsedAI.totalAmount).replace(/[^0-9]/g, ''), 10)
      : undefined;

  // 若未辨識出任何關鍵資訊 (號碼與金額皆為空)，視為無效結果
  if (!rawNum && (totalAmountNum === undefined || isNaN(totalAmountNum))) {
    return null;
  }

  // 日期處理與雙月期別歸類
  let invoiceDate = new Date().toISOString().split('T')[0];
  if (parsedAI.invoiceDate && /^\d{4}-\d{2}-\d{2}$/.test(parsedAI.invoiceDate)) {
    invoiceDate = parsedAI.invoiceDate;
  }
  const { periodKey, periodLabel } = getInvoicePeriodKey(invoiceDate);

  // 店家名稱清理與分類推導（同時結合品項摘要關鍵字）
  let merchantName: string | undefined = undefined;
  if (parsedAI.merchantName) {
    merchantName = cleanBusinessName(parsedAI.merchantName);
  }
  const defaultCategoryName = inferCategoryFromIndustry(
    undefined,
    merchantName,
    parsedAI.itemsSummary || undefined
  );

  const result: ParsedInvoiceData = {
    invoiceNumber: rawNum.length === 10 ? formatInvoiceNumber(rawNum) : rawNum,
    rawInvoiceNumber: rawNum,
    invoiceDate,
    periodKey,
    periodLabel,
    totalAmount: isNaN(totalAmountNum ?? NaN) ? undefined : totalAmountNum,
    merchantName,
    defaultCategoryName,
    itemsNote: parsedAI.itemsSummary || undefined,
    isQRCode: false,
    is1DBarcode: false,
  };

  return result;
};

const parseJsonFromGeminiText = (rawText: string): any | null => {
  try {
    return JSON.parse(rawText);
  } catch {
    const match = rawText.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
};

const isBetterErrorPriority = (
  next: GeminiVisionErrorCode,
  current?: GeminiVisionErrorCode
): boolean => {
  if (!current) return true;
  const rank: Record<GeminiVisionErrorCode, number> = {
    auth_invalid: 6,
    edge_outdated: 5,
    quota_exceeded: 4,
    timeout: 3,
    network: 2,
    parse_empty: 1,
    unknown: 0,
    not_configured: 0,
  };
  return rank[next] > rank[current];
};

/**
 * 共用 Gemini 多模態視覺 JSON 解析核心（優先走安全的雲端 Edge Function 代理，失敗時再以本機設定金鑰備援），並回傳明確錯誤分類
 */
export const callGeminiVisionJsonDetailed = async <T = any>(options: {
  base64Data: string;
  mimeType?: string;
  prompt: string;
  edgeMode?: 'invoice' | 'timetable';
  timeoutMs?: number;
  transform?: (raw: any) => T | null;
}): Promise<GeminiVisionDetailedResult<T>> => {
  if (!isGeminiAIAvailable()) {
    console.warn('[GeminiVision] 未設定 Gemini API Key 且未連接 Supabase，略過 AI 辨識');
    return {
      data: null,
      errorCode: 'not_configured',
      errorMessage: '未設定雲端代理或本機 Gemini 金鑰',
    };
  }

  const {
    base64Data,
    mimeType = 'image/jpeg',
    prompt,
    edgeMode = 'invoice',
    timeoutMs = 15000,
    transform,
  } = options;

  const cleanBase64 = base64Data
    .replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '')
    .replace(/\s+/g, '');
  if (!cleanBase64) {
    return {
      data: null,
      errorCode: 'parse_empty',
      errorMessage: '圖片內容為空',
    };
  }

  let bestErrorCode: GeminiVisionErrorCode | undefined;
  let bestErrorMessage: string | undefined;
  let bestRawStatus: number | undefined;

  const recordError = (
    code: GeminiVisionErrorCode,
    message?: string,
    status?: number
  ) => {
    if (isBetterErrorPriority(code, bestErrorCode)) {
      bestErrorCode = code;
      bestErrorMessage = message;
      bestRawStatus = status;
    }
  };

  // 1. 優先透過後端 Supabase Edge Function 代理辨識（不對前端暴露 API 金鑰）
  const useOfficialOcr = isCustomSupabaseBackend();
  const canInvokeOcr = useOfficialOcr ? DEFAULT_IS_CONFIGURED : isSupabaseConfigured();
  if (canInvokeOcr) {
    try {
      const ocrClient = useOfficialOcr ? officialSupabase : supabase;
      const edgeTimeoutMs = Math.max(8000, Math.min(timeoutMs, 30000));
      const edgePromise = ocrClient.functions.invoke('gemini-ocr', {
        body: { base64Data: cleanBase64, mimeType, mode: edgeMode },
      });
      const timeoutPromise = new Promise<{ data: null; error: { message: string } }>((resolve) =>
        setTimeout(() => resolve({ data: null, error: { message: 'Edge Function 請求逾時' } }), edgeTimeoutMs)
      );
      const { data: edgeData, error: edgeError } = await Promise.race([edgePromise, timeoutPromise]);

      if (!edgeError && edgeData && !edgeData.error) {
        if (
          edgeMode === 'timetable' &&
          (edgeData.invoiceNumber !== undefined ||
            edgeData.totalAmount !== undefined ||
            edgeData.merchantName !== undefined) &&
          !edgeData.school_grid &&
          !Array.isArray(edgeData.timetables) &&
          !Array.isArray(edgeData.after_school_events)
        ) {
          recordError('edge_outdated', '雲端 gemini-ocr 尚未更新課表辨識版本');
        } else {
          const result = transform ? transform(edgeData) : (edgeData as T);
          if (result) {
            return { data: result };
          }
          recordError('parse_empty', '雲端模型未解析出有效欄位');
        }
      } else {
        let serverBody: any = edgeData && typeof edgeData === 'object' ? edgeData : null;
        if (!serverBody && (edgeError as any)?.context) {
          const ctx = (edgeError as any).context;
          try {
            if (typeof ctx.clone === 'function') {
              serverBody = await ctx.clone().json();
            } else if (typeof ctx.json === 'function') {
              serverBody = await ctx.json();
            }
          } catch {
            serverBody = null;
          }
        }
        const statusNum =
          Number(serverBody?.statusCode) ||
          Number((edgeError as any)?.context?.status) ||
          undefined;
        const rawErrMsg =
          serverBody?.error ||
          (edgeError as any)?.message ||
          '雲端辨識服務回傳異常';
        const mappedCode: GeminiVisionErrorCode =
          serverBody?.errorCode &&
          ['auth_invalid', 'quota_exceeded', 'timeout', 'network', 'edge_outdated'].includes(
            serverBody.errorCode
          )
            ? serverBody.errorCode
            : classifyGeminiError(statusNum, rawErrMsg);
        console.warn('[GeminiVision] Edge Function 呼叫回應:', rawErrMsg);
        recordError(mappedCode, rawErrMsg, statusNum);
      }
    } catch (edgeCatchErr: any) {
      const msg = edgeCatchErr?.message || 'Edge Function 通道未連通';
      console.warn('[GeminiVision] Edge Function 通道未連通:', edgeCatchErr);
      recordError(classifyGeminiError(undefined, msg), msg);
    }
  }

  // 2. 備援機制：僅當開發/私有環境有明確配置 EXPO_PUBLIC_GEMINI_API_KEY 時才直連 Google Gemini API
  if (GEMINI_API_KEY && GEMINI_API_KEY.trim().length > 10) {
    for (const model of GEMINI_VISION_CANDIDATE_MODELS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY.trim()}`;
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  {
                    inlineData: {
                      mimeType,
                      data: cleanBase64,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              responseMimeType: 'application/json',
              temperature: 0.1,
            },
          }),
        });

        clearTimeout(timer);

        if (!response.ok) {
          const errJson = await response.json().catch(() => null);
          const errMsg = errJson?.error?.message || `HTTP ${response.status}`;
          console.warn(`[GeminiVision] 模型 ${model} 請求失敗 (${response.status}):`, errMsg);
          const code = classifyGeminiError(response.status, errMsg);
          recordError(code, errMsg, response.status);
          if (code === 'auth_invalid') {
            break;
          }
          continue;
        }

        const json = await response.json();
        const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawText) {
          recordError('parse_empty', 'AI 未回傳文字內容');
          continue;
        }

        const parsedAI = parseJsonFromGeminiText(rawText);
        if (!parsedAI) {
          recordError('parse_empty', 'AI 回傳格式無法解析為 JSON');
          continue;
        }

        const result = transform ? transform(parsedAI) : (parsedAI as T);
        if (result) {
          return { data: result };
        }
        recordError('parse_empty', '圖片內找不到有效結構資料');
      } catch (err: any) {
        clearTimeout(timer);
        if (err?.name === 'AbortError') {
          console.warn(`[GeminiVision] 模型 ${model} 請求逾時`);
          recordError('timeout', '請求逾時');
          continue;
        }
        const errMsg = err?.message || '直連請求異常';
        console.warn(`[GeminiVision] 模型 ${model} 執行例外:`, err);
        recordError(classifyGeminiError(undefined, errMsg), errMsg);
      }
    }
  }

  return {
    data: null,
    errorCode: bestErrorCode || 'unknown',
    errorMessage: bestErrorMessage,
    rawStatus: bestRawStatus,
  };
};

/**
 * 共用 Gemini 多模態視覺 JSON 解析核心（向後相容介面，僅回傳解析結果或 null）
 */
export const callGeminiVisionJson = async <T = any>(options: {
  base64Data: string;
  mimeType?: string;
  prompt: string;
  edgeMode?: 'invoice' | 'timetable';
  timeoutMs?: number;
  transform?: (raw: any) => T | null;
}): Promise<T | null> => {
  const res = await callGeminiVisionJsonDetailed<T>(options);
  return res.data;
};

/**
 * 透過 Google Gemini 視覺模型
 * 進行傳統長條發票、收據與手開發票之高精度光學文字與結構化欄位辨識
 */
export const recognizeInvoiceWithGemini = async (
  base64Data: string,
  mimeType = 'image/jpeg',
  timeoutMs = 12000
): Promise<ParsedInvoiceData | null> => {
  const prompt = `你是一個專業的台灣統一發票、傳統二聯式收銀機發票與收據光學辨識專家。請從這張發票或收據圖片中精確提取以下資訊，並只以乾淨的 JSON 格式回傳：
{
  "invoiceNumber": "發票號碼，必須為 2 碼大寫英文字軌 + 8 碼數字，例如 EF21608064，若發票上無字軌號碼則填 null",
  "invoiceDate": "開立日期，格式為 YYYY-MM-DD，若發票上標示為民國年（例如 115年10月14日）請自動轉換為西元年（如 2026-10-14），若完全無法辨識日期則填 null",
  "totalAmount": "總計、合計、應收金額、實收金額或現盈，純整數數字，例如 440，若無則填 null",
  "merchantName": "店家名稱、商號、品牌招牌或營業人名稱（例如 米老鼠牛排館、國際企業有限公司，優先提取最上方最顯眼的店名）；若無明確店名但有地址（如 桃園市中壢區實踐路227號1樓），可填入該地址，若皆無則填 null",
  "itemsSummary": "購買的商品品名、數量與單價/小計簡述，多項以頓號分隔，若無品項明細則填 null"
}`;

  return callGeminiVisionJson<ParsedInvoiceData>({
    base64Data,
    mimeType,
    prompt,
    edgeMode: 'invoice',
    timeoutMs,
    transform: transformGeminiResultToInvoice,
  });
};
