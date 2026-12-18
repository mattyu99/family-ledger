import { callGeminiVisionJson, isGeminiAIAvailable } from './geminiInvoice';
import {
  NormalizedAiTimetableResult,
  normalizeAiRecognizedTimetable,
} from './timetable';
import { TimetablePreset } from '../types/database';

export { isGeminiAIAvailable };

/**
 * 透過 Google Gemini 多模態視覺模型拍照／相簿辨識台灣學校與補習班課表圖片
 */
export const recognizeTimetableWithGemini = async (
  base64Data: string,
  mimeType = 'image/jpeg',
  presetHint: TimetablePreset = 'junior_high',
  timeoutMs = 15000
): Promise<NormalizedAiTimetableResult | null> => {
  const prompt = `你是一個專業的台灣學校（國小、國中、高中、大學）與補習班課表光學辨識專家。請從這張課表圖片精確辨識星期一到星期日的每節課科目，並只以乾淨的 JSON 格式回傳：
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
注意：節次 key 請使用 "early"（早自習）與 "1" 到 "10" 的純數字字串；空堂或午休請省略不要填入；時間請使用 24 小時制 HH:mm。`;

  return callGeminiVisionJson<NormalizedAiTimetableResult>({
    base64Data,
    mimeType,
    prompt,
    edgeMode: 'timetable',
    timeoutMs,
    transform: (raw) => normalizeAiRecognizedTimetable(raw, presetHint),
  });
};
