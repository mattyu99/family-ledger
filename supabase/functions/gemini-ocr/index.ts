import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function decodeKey(raw: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (trimmed.startsWith("QVEu") || (trimmed.length > 50 && !trimmed.startsWith("AQ."))) {
    try {
      return atob(trimmed);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { base64Data, mimeType = "image/jpeg", mode = "invoice" } = await req.json();
    if (!base64Data) {
      return new Response(JSON.stringify({ error: "Missing base64Data" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 🔒 自雲端環境變數讀取 Google Gemini API Key（徹底不對 App 客戶端暴露，支援明文與 Base64）
    const rawKey = Deno.env.get("GEMINI_API_KEY") || Deno.env.get("EXPO_PUBLIC_GEMINI_API_KEY") || "";
    const GEMINI_API_KEY = decodeKey(rawKey);
    if (!GEMINI_API_KEY) {
      return new Response(JSON.stringify({ error: "Server GEMINI_API_KEY secret not configured" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const cleanBase64 = base64Data.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "").trim();

    const invoicePrompt = `你是一個專業的台灣統一發票、傳統二聯式收銀機發票與收據光學辨識專家。請從這張發票或收據圖片中精確提取以下資訊，並只以乾淨的 JSON 格式回傳：
{
  "invoiceNumber": "發票號碼，必須為 2 碼大寫英文字軌 + 8 碼數字，例如 EF21608064，若發票上無字軌號碼則填 null",
  "invoiceDate": "開立日期，格式為 YYYY-MM-DD，若發票上標示為民國年（例如 115年10月14日）請自動轉換為西元年（如 2026-10-14），若完全無法辨識日期則填 null",
  "totalAmount": "總計、合計、應收金額、實收金額或現盈，純整數數字，例如 440，若無則填 null",
  "merchantName": "店家名稱、商號、品牌招牌或營業人名稱（例如 米老鼠牛排館、國際企業有限公司，優先提取最上方最顯眼的店名）；若無明確店名但有地址（如 桃園市中壢區實踐路227號1樓），可填入該地址，若皆無則填 null",
  "itemsSummary": "購買的商品品名、數量與單價/小計簡述，多項以頓號分隔，若無品項明細則填 null"
}`;

    const timetablePrompt = `你是一個專業的台灣學校（國小、國中、高中、大學）與補習班課表光學辨識專家。請從這張課表圖片精確辨識各星期與節次的科目，並只以乾淨的 JSON 格式回傳：
{
  "title": "若圖片上方有標題（如 115上 九年一班課表）請擷取，否則填 null",
  "preset": "判斷學制：junior_high | high_school | elementary | university | adult_schedule",
  "school_grid": {
    "mon": { "early": { "subject": "早自習/班會等，若無勿填" }, "1": { "subject": "國文", "teacher": "選填" } },
    "tue": {},
    "wed": {},
    "thu": {},
    "fri": {},
    "sat": {},
    "sun": {}
  },
  "after_school_events": [
    { "day": "mon", "title": "補習或課後活動名稱", "startTime": "18:30", "endTime": "21:00", "location": "選填" }
  ]
}
注意：節次 key 請使用 "early"（早自習）與 "1" 到 "10" 的純數字字串；空堂或午休請省略不要填入。`;

    const prompt = mode === "timetable" ? timetablePrompt : invoicePrompt;

    // 優先使用 Google 最新支援的輕量視覺模型 gemini-3.1-flash-lite / gemini-3.5-flash-lite，遇例外自動依序回退備援
    const candidateModels = [
      "gemini-3.1-flash-lite",
      "gemini-3.5-flash-lite",
      "gemini-3.5-flash",
      "gemini-3.8-flash",
    ];
    let lastError = null;

    for (const model of candidateModels) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY.trim()}`;
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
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
              responseMimeType: "application/json",
              temperature: 0.1,
            },
          }),
        });

        if (!response.ok) {
          const errText = await response.text();
          console.warn(`[gemini-ocr] 模型 ${model} 請求失敗 (${response.status}): ${errText}`);
          lastError = errText;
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

        // 成功辨識，回傳乾淨結構化資料
        return new Response(JSON.stringify({
          success: true,
          model,
          source: "edge-function-proxy",
          ...parsedAI,
        }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      } catch (err: any) {
        lastError = err?.message;
      }
    }

    return new Response(JSON.stringify({
      error: `Gemini OCR 辨識失敗: ${lastError || "模型無法解析圖片"}`
    }), {
      status: 502,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message || "伺服器內部異常" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

