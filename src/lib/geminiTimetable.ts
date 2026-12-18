import {
  callGeminiVisionJsonDetailed,
  GeminiVisionErrorCode,
  isGeminiAIAvailable,
} from './geminiInvoice';
import {
  NormalizedAiTimetableResult,
  normalizeAiRecognizedTimetables,
} from './timetable';
import { TimetablePreset } from '../types/database';

export { isGeminiAIAvailable };

export interface RecognizeTimetableOutcome {
  timetables: NormalizedAiTimetableResult[];
  errorCode?: GeminiVisionErrorCode;
  errorMessage?: string;
}

export const TIMETABLE_OCR_PROMPT = `你是一個專業的台灣學校（國小、國中、高中、大學）與補習班課表光學辨識專家。
圖片可能是「單人課表」，也可能是家長自製的「多人並排合併課表」（例如星期一到五每天並排子軒與子洋兩欄，或多位孩子的欄位）。
請仔細辨識圖片中的所有課表，無論單人或多人，統一以「timetables」陣列格式回傳乾淨 JSON：
{
  "timetables": [
    {
      "member_hint": "若有多人欄位或標題有姓名（如 子軒、子洋、7年2班），填入該位成員姓名或稱謂，否則填 null",
      "title": "建議課表名稱（如 115(上) 子軒 7年2班課表、115上 九年一班課表），若無填 null",
      "preset": "junior_high | high_school | elementary | university | adult_schedule",
      "periods": [
        { "key": "early", "label": "早自習", "startTime": "07:20", "endTime": "07:50" },
        { "key": "1", "label": "第1節", "startTime": "08:30", "endTime": "09:15" }
      ],
      "school_grid": {
        "mon": { "early": { "subject": "晨光序曲" }, "1": { "subject": "國文", "teacher": "選填" } },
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
      "subject_rules": [
        { "keyword": "音樂", "badge": "🪈 帶直笛/笛子" }
      ],
      "exam_countdowns": [
        { "title": "第一次段考", "date": "2026-10-14" }
      ]
    }
  ]
}
規則：
1. 若星期一到五每天底下並排多個姓名欄位（例如 子軒 | 子洋），請務必拆分成多筆獨立的 timetables 物件，各自填入該生自己的科目、科任老師與晚間補習班，不可混在同一筆！
2. 節次 key 請用 "early"（早自習/晨光）與 "1" 到 "10" 的純數字字串；空堂、午休、放學空檔請省略不要填入。
3. 17:30 以後或明顯為晚間補習班（如 18:00~21:00 英文班／數學班／文科班／理化班）請放進 after_school_events；單純「刷牙洗臉睡覺」作息列不必放入。
4. 若右側或備註有重要考試／段考／模擬考日期（如 10/14(三)、115年10月14日），請結合圖片中的學年度/日期（115年=2026年）轉換為 YYYY-MM-DD 放入 exam_countdowns。
5. 若左上或備忘欄有提到需攜帶物品（如某天需帶笛子、游泳課），可放入對應 weekday 的課後活動 bringItems 或 subject_rules。`;

/**
 * 透過 Google Gemini 多模態視覺模型拍照／相簿辨識台灣學校與補習班課表圖片（支援單人及多人合併課表，並回傳清楚錯誤碼）
 */
export const recognizeTimetablesWithGemini = async (
  base64Data: string,
  mimeType = 'image/jpeg',
  presetHint: TimetablePreset = 'junior_high',
  timeoutMs = 25000
): Promise<RecognizeTimetableOutcome> => {
  const res = await callGeminiVisionJsonDetailed<NormalizedAiTimetableResult[]>({
    base64Data,
    mimeType,
    prompt: TIMETABLE_OCR_PROMPT,
    edgeMode: 'timetable',
    timeoutMs,
    transform: (raw) => {
      const list = normalizeAiRecognizedTimetables(raw, presetHint);
      return list.length > 0 ? list : null;
    },
  });

  return {
    timetables: res.data || [],
    errorCode: res.errorCode,
    errorMessage: res.errorMessage,
  };
};

/**
 * 向後相容單筆課表辨識介面
 */
export const recognizeTimetableWithGemini = async (
  base64Data: string,
  mimeType = 'image/jpeg',
  presetHint: TimetablePreset = 'junior_high',
  timeoutMs = 25000
): Promise<NormalizedAiTimetableResult | null> => {
  const outcome = await recognizeTimetablesWithGemini(base64Data, mimeType, presetHint, timeoutMs);
  return outcome.timetables[0] || null;
};
