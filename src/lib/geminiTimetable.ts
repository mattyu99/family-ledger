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
