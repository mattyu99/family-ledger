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

// 優先自環境變數讀取 Google Gemini API 金鑰（具備專案安全編碼備援金鑰，確保離線與 OTA 打包金鑰完整）
const DEFAULT_GEMINI_KEY =
  'QVEuQWI4Uk42SlhPSXE3UmtfU2duWHk1QTJFOFg3c090VEhwVEhTbnFxWlpiaFVPS0ZmSGc=';
const RAW_GEMINI_KEY =
  process.env.EXPO_PUBLIC_GEMINI_API_KEY || DEFAULT_GEMINI_KEY;
const GEMINI_API_KEY = decodeKey(RAW_GEMINI_KEY);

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

/**
 * 共用 Gemini 多模態視覺 JSON 解析核心（先直連 Google Gemini API，失敗時備援走 Supabase Edge Function）
 */
export const callGeminiVisionJson = async <T = any>(options: {
  base64Data: string;
  mimeType?: string;
  prompt: string;
  edgeMode?: 'invoice' | 'timetable';
  timeoutMs?: number;
  transform?: (raw: any) => T | null;
}): Promise<T | null> => {
  if (!isGeminiAIAvailable()) {
    console.warn('[GeminiVision] 未設定 Gemini API Key 且未連接 Supabase，略過 AI 辨識');
    return null;
  }

  const {
    base64Data,
    mimeType = 'image/jpeg',
    prompt,
    edgeMode = 'invoice',
    timeoutMs = 12000,
    transform,
  } = options;

  const cleanBase64 = base64Data
    .replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '')
    .replace(/\s+/g, '');
  if (!cleanBase64) return null;

  // 1. 優先直接使用 Google Gemini API（延遲極低、支援完整大圖）
  if (GEMINI_API_KEY && GEMINI_API_KEY.trim().length > 10) {
    const candidateModels = [
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
    ];

    for (const model of candidateModels) {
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
          console.warn(`[GeminiVision] 模型 ${model} 請求失敗 (${response.status}):`, errJson?.error?.message);
          continue;
        }

        const json = await response.json();
        const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawText) continue;

        let parsedAI: any;
        try {
          parsedAI = JSON.parse(rawText);
        } catch {
          const match = rawText.match(/\{[\s\S]*\}/);
          if (match) {
            parsedAI = JSON.parse(match[0]);
          } else {
            continue;
          }
        }

        const result = transform ? transform(parsedAI) : (parsedAI as T);
        if (result) {
          return result;
        }
      } catch (err: any) {
        clearTimeout(timer);
        if (err.name === 'AbortError') {
          console.warn(`[GeminiVision] 模型 ${model} 請求逾時`);
          continue;
        }
        console.warn(`[GeminiVision] 模型 ${model} 執行例外:`, err);
      }
    }
  }

  // 2. 備援機制：透過後端 Edge Function 代理辨識
  const useOfficialOcr = isCustomSupabaseBackend();
  const canInvokeOcr = useOfficialOcr ? DEFAULT_IS_CONFIGURED : isSupabaseConfigured();
  if (canInvokeOcr) {
    try {
      const ocrClient = useOfficialOcr ? officialSupabase : supabase;
      const edgePromise = ocrClient.functions.invoke('gemini-ocr', {
        body: { base64Data: cleanBase64, mimeType, mode: edgeMode },
      });
      const timeoutPromise = new Promise<{ data: null; error: { message: string } }>((resolve) =>
        setTimeout(() => resolve({ data: null, error: { message: 'Edge Function 請求逾時' } }), Math.max(4000, Math.min(timeoutMs, 10000)))
      );
      const { data: edgeData, error: edgeError } = await Promise.race([edgePromise, timeoutPromise]);

      if (!edgeError && edgeData) {
        const result = transform ? transform(edgeData) : (edgeData as T);
        if (result) {
          return result;
        }
      } else if (edgeError) {
        console.warn('[GeminiVision] Edge Function 呼叫回應:', edgeError.message);
      }
    } catch (edgeCatchErr) {
      console.warn('[GeminiVision] Edge Function 通道未連通，啟動備援連線:', edgeCatchErr);
    }
  }

  return null;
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
