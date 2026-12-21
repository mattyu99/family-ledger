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
      return new Response(
        JSON.stringify({
          error: "Server GEMINI_API_KEY secret not configured",
          errorCode: "auth_invalid",
          statusCode: 500,
        }),
        {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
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

    const timetablePrompt = `你是一個專業的台灣學校（國小、國中、高中、大學）與補習班課表光學辨識專家。
請先判斷圖片屬於【情況 A：標準單人課表】還是【情況 B：多人並排合併課表】，再依對應規則精確輸出「timetables」陣列 JSON：
{
  "timetables": [
    {
      "member_hint": "若圖片有姓名/班級（如 子軒、子洋、7年2班、9年15班）請填入，否則填 null",
      "title": "建議課表名稱（如 115(上) 子軒 7年2班課表、九年級課表），若無填 null",
      "preset": "junior_high | high_school | elementary | university | adult_schedule",
      "periods": [
        { "key": "early", "label": "早自習", "startTime": "07:55", "endTime": "08:20" },
        { "key": "1", "label": "第1節", "startTime": "08:30", "endTime": "09:15" }
      ],
      "school_grid": {
        "mon": { "early": { "subject": "朝會" }, "1": { "subject": "國文", "teacher": "項永慧", "room": "生科3" } },
        "tue": {},
        "wed": {},
        "thu": {},
        "fri": {},
        "sat": {},
        "sun": {}
      },
      "after_school_events": [
        { "day": "mon", "title": "補習班或課後活動名稱", "startTime": "18:00", "endTime": "21:00", "location": "選填", "bringItems": ["選填攜帶物，如笛子"] }
      ],
      "subject_rules": [],
      "exam_countdowns": [
        { "title": "第一次段考", "date": "2026-10-14" }
      ]
    }
  ]
}
雙情境辨識規則：
【情況 A：標準單人課表（星期一～五每天底下只有 1 條直欄，最常見）】
1. timetables 陣列只回傳 1 筆，直欄依序對應 mon, tue, wed, thu, fri（若有週六日再加 sat, sun）。
2. 若最上方有早自習／朝會／英聽列（如 07:55~08:20），請將時間放入 periods 的 "early"，並把該列內容（如 朝會、英聽）填入對應星期的 "early"。
3. 若格子內同時有科目、老師姓名、專科教室代碼（如 孫于傑生科3、楊欣恩 音教2、資訊 資2 沈俊良），請分別拆進 subject、teacher、room；沒有的欄位省略。
4. 若同一格有單雙週輪流課（如 天地張順隆(雙) 仁人林俊吉(單)、智行顏培文(單) 世界周欣穎(雙)），請合併寫在 subject（如 "天地(雙)/仁人(單)"）與 teacher（如 "張順隆/林俊吉"）。
5. 表格最底部若附有「科任教師辦公室／教室位置表」（如 國文：專二、理化：北實驗室），這是備註對照表而非上課節次，請忽略不要當成第 8～11 節！
6. subject_rules 預設填 []；僅當圖片上明確寫有「特殊服裝或額外必帶物品規定」（非一般常識如體育穿運動服、音樂帶直笛、美勞帶用具、自然帶實驗本）時才輸出 { "keyword": "關鍵字", "badge": "emoji 提醒" }。

【情況 B：多人並排合併課表（僅當星期一～五每一天大欄底下明確再細分 2 個以上姓名子欄，例如每天底下並排 子軒 | 子洋 共 10 欄）】
1. 務必依雙層表頭建立嚴格欄位對應：第1、2欄同屬 mon（col1=成員1的mon、col2=成員2的mon）、第3、4欄同屬 tue（col3=成員1的tue、col4=成員2的tue）…第9、10欄同屬 fri。
2. 嚴禁把隔壁成員的星期一課程錯移成自己的星期二課程！輸出前請逐人確認每天僅取自己直欄。
3. 左側早自習／晨光／朝會（如 07:20~07:50 或 07:55~08:20）請填入 periods 的 "early"，第 1～8 節按左側實際時間填入 periods；午休／放學空檔與睡覺列省略。
4. 晚間補習班（17:30~21:30）請按各自直欄放入對應成員的 after_school_events；右側段考日期（115年=2026年）轉成 YYYY-MM-DD 放入 exam_countdowns。`;

    const prompt = mode === "timetable" ? timetablePrompt : invoicePrompt;

    // 使用 Google 支援穩定的視覺模型依序嘗試，遇認證失敗即提早中止避免無效重試
    const candidateModels = [
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
      "gemini-2.0-flash",
      "gemini-3.1-flash-lite-preview",
    ];
    let lastError: string | null = null;
    let lastErrorCode: string = "unknown";
    let lastStatusCode = 502;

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
          const lower = errText.toLowerCase();
          console.warn(`[gemini-ocr] 模型 ${model} 請求失敗 (${response.status}): ${errText}`);
          lastError = errText;
          lastStatusCode = response.status;
          if (
            response.status === 401 ||
            response.status === 403 ||
            lower.includes("account_state_invalid") ||
            lower.includes("unauthenticated") ||
            lower.includes("api_key_invalid")
          ) {
            lastErrorCode = "auth_invalid";
            break;
          }
          if (response.status === 429 || lower.includes("resource_exhausted") || lower.includes("quota")) {
            lastErrorCode = "quota_exceeded";
          }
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
      error: `Gemini OCR 辨識失敗: ${lastError || "模型無法解析圖片"}`,
      errorCode: lastErrorCode,
      statusCode: lastStatusCode,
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

