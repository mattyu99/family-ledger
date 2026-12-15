/**
 * 台灣統一發票與電子發票解析核心模組
 */
import type { Transaction } from '../types/database';
import { checkInvoiceWinning } from './lottery';
import { parseExpenseDiscount, parseTransferFee } from './payment';

export interface InvoiceItem {
  name: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export interface ParsedInvoiceData {
  invoiceNumber: string;       // 標準格式 "AB-12345678"
  rawInvoiceNumber: string;    // 原始10碼 "AB12345678"
  invoiceDate: string;         // 西元日期 "YYYY-MM-DD"
  periodKey: string;           // 所屬開獎期別 "YYYY-MM" (如 "2026-10")
  periodLabel: string;         // 易讀中文期別 (如 "115年 09-10月期")
  randomCode?: string;         // 4碼隨機碼
  totalAmount?: number;        // 含稅總額 (十進位)
  salesAmount?: number;        // 未稅銷售額 (十進位)
  buyerTaxId?: string;         // 買方統編 (8碼)
  sellerTaxId?: string;        // 賣方統編 (8碼)
  merchantName?: string;       // 自動辨識之店家名稱 (例如 "全聯福利中心", "好市多")
  defaultCategoryName?: string;// 建議之記帳分類 (例如 "生鮮超市", "餐飲伙食")
  items?: InvoiceItem[];       // 右方 QR Code 或商品品項明細
  itemsNote?: string;          // 品項明細排版文字 (例如 "全脂鮮奶 x1 $89、草莓土司 x1 $40")
  totalItemsCount?: number;    // 該張發票實際品目總筆數 (十進位)
  recordedItemsCount?: number; // 條碼記載品目筆數 (十進位)
  isRightQRCode?: boolean;     // 是否為右側溢位明細條碼
  isQRCode: boolean;           // 是否從 QR Code 解析
  is1DBarcode?: boolean;       // 是否為傳統長條發票一維條碼 (Code 39/128/93等)
}

/**
 * 台灣常見連鎖通路統一編號對照庫 (自動帶入店家與對應分類)
 * 統編全面校正為真實登記統編，名稱採用簡明單一識別品牌，供離線即時秒速比對
 */
export const COMMON_TAIWAN_SELLERS: Record<string, { name: string; defaultCategoryName: string }> = {
  // 生鮮量販與超市
  '16740494': { name: '全聯', defaultCategoryName: '生鮮超市' },
  '96972798': { name: '好市多', defaultCategoryName: '生鮮超市' },
  '22662550': { name: '家樂福', defaultCategoryName: '生鮮超市' },
  '54164937': { name: '美廉社', defaultCategoryName: '生鮮超市' },
  '97165560': { name: '大潤發', defaultCategoryName: '生鮮超市' },

  // 超商便利商店
  '22555003': { name: '7-ELEVEN', defaultCategoryName: '餐飲伙食' },
  '23060248': { name: '全家', defaultCategoryName: '餐飲伙食' },
  '23285582': { name: '萊爾富', defaultCategoryName: '餐飲伙食' },
  '22853565': { name: 'OK超商', defaultCategoryName: '餐飲伙食' },

  // 連鎖餐飲與速食
  '12411160': { name: '麥當勞', defaultCategoryName: '餐飲伙食' },
  '97161500': { name: '肯德基/必勝客', defaultCategoryName: '餐飲伙食' },
  '23928945': { name: '摩斯漢堡', defaultCategoryName: '餐飲伙食' },
  '16097091': { name: '星巴克', defaultCategoryName: '餐飲伙食' },
  '70472679': { name: '八方雲集', defaultCategoryName: '餐飲伙食' },
  '54857699': { name: '路易莎', defaultCategoryName: '餐飲伙食' },
  '84630426': { name: '王品', defaultCategoryName: '餐飲伙食' },
  '97286918': { name: '爭鮮', defaultCategoryName: '餐飲伙食' },
  '70843031': { name: '瓦城', defaultCategoryName: '餐飲伙食' },
  '22721208': { name: '鬍鬚張', defaultCategoryName: '餐飲伙食' },

  // 藥局美妝與日用
  '23224657': { name: '屈臣氏', defaultCategoryName: '醫療保健' },
  '89589328': { name: '康是美', defaultCategoryName: '醫療保健' },
  '97151664': { name: '寶雅', defaultCategoryName: '生鮮超市' },
  '12803476': { name: '大樹藥局', defaultCategoryName: '醫療保健' },
  '86649006': { name: '杏一醫療', defaultCategoryName: '醫療保健' },
  '16115725': { name: '丁丁藥局', defaultCategoryName: '醫療保健' },

  // 交通加油與通勤
  '03707901': { name: '台灣中油', defaultCategoryName: '交通出行' },
  '22958907': { name: '全國加油站', defaultCategoryName: '交通出行' },
  '16446274': { name: '台灣高鐵', defaultCategoryName: '交通出行' },
  '07524729': { name: '台鐵', defaultCategoryName: '交通出行' },
  '27767961': { name: '台灣大車隊', defaultCategoryName: '交通出行' },
  '70765909': { name: '悠遊卡', defaultCategoryName: '交通出行' },

  // 居家水電寬頻電信
  '03795904': { name: '台電', defaultCategoryName: '居家水電' },
  '52242444': { name: '台水', defaultCategoryName: '居家水電' },
  '03774909': { name: '北水處', defaultCategoryName: '居家水電' },
  '96979933': { name: '中華電信', defaultCategoryName: '居家水電' },
  '97176270': { name: '台灣大哥大', defaultCategoryName: '居家水電' },
  '97179430': { name: '遠傳電信', defaultCategoryName: '居家水電' },

  // 電商與外送
  '27365925': { name: 'momo購物', defaultCategoryName: '生鮮超市' },
  '16606102': { name: 'PChome', defaultCategoryName: '休閒娛樂' },
  '24941832': { name: '蝦皮購物', defaultCategoryName: '休閒娛樂' },
  '91002999': { name: '酷澎', defaultCategoryName: '生鮮超市' },

  // 百貨居家休閒
  '84309586': { name: 'IKEA', defaultCategoryName: '居家水電' },
  '89390488': { name: '特力屋', defaultCategoryName: '居家水電' },
  '97268593': { name: '小北百貨', defaultCategoryName: '居家水電' },
  '12811308': { name: '大創百貨', defaultCategoryName: '居家水電' },
  '80518858': { name: '無印良品', defaultCategoryName: '休閒娛樂' },
  '16086448': { name: '威秀影城', defaultCategoryName: '休閒娛樂' },
};

export interface OnlineMerchantInfo {
  name: string;
  defaultCategoryName?: string;
  industryName?: string;
  source: 'fia' | 'g0v' | 'local';
}

// 記憶體快取，避免同一 Session 內重複查詢已解析過的統編
const onlineMerchantCache = new Map<string, OnlineMerchantInfo>();

/**
 * 智慧清理營業人名稱：
 * 1. 簡短且高辨識度：知名企業取單一識別名稱（例如「7-ELEVEN」、「全家」、「麥當勞」），不重複中英文。
 * 2. 徹底去除後方分公司與營業所字樣（例如「台北市第八四一分公司」）。
 */
export const cleanBusinessName = (rawName: string, hqBan?: string): string => {
  if (!rawName) return '';
  const name = rawName.trim();

  // 1. 常見大型連鎖企業辨識（取簡短、單一、易識別品牌名，完全去掉分公司後綴）
  if (
    hqBan === '22555003' ||
    name.includes('統一超商') ||
    name.includes('7-ELEVEN') ||
    name.includes('7-11')
  ) {
    return '7-ELEVEN';
  }
  if (
    hqBan === '23060248' ||
    name.includes('全家便利') ||
    name.includes('全家超商')
  ) {
    return '全家';
  }
  if (
    hqBan === '16740494' ||
    name.includes('全聯實業') ||
    name.includes('全聯福利')
  ) {
    return '全聯';
  }
  if (
    hqBan === '22662550' ||
    name.includes('家福股份') ||
    name.includes('康達盛通') ||
    name.includes('家樂福')
  ) {
    return '家樂福';
  }
  if (hqBan === '12411160' || name.includes('和德昌') || name.includes('麥當勞')) {
    return '麥當勞';
  }
  if (hqBan === '23928945' || name.includes('安心食品') || name.includes('摩斯漢堡')) {
    return '摩斯漢堡';
  }
  if (
    hqBan === '97161500' ||
    name.includes('富利餐飲') ||
    name.includes('肯德基') ||
    name.includes('必勝客')
  ) {
    if (name.includes('肯德基')) return '肯德基';
    if (name.includes('必勝客')) return '必勝客';
    return '肯德基/必勝客';
  }
  if (hqBan === '16097091' || name.includes('悠旅生活') || name.includes('星巴克')) {
    return '星巴克';
  }
  if (hqBan === '89589328' || name.includes('統一生活') || name.includes('康是美')) {
    return '康是美';
  }
  if (hqBan === '23224657' || name.includes('屈臣氏')) {
    return '屈臣氏';
  }
  if (hqBan === '54164937' || name.includes('三商家購') || name.includes('美廉社')) {
    return '美廉社';
  }
  if (hqBan === '23285582' || name.includes('萊爾富')) {
    return '萊爾富';
  }
  if (
    hqBan === '22853565' ||
    name.includes('來來超商') ||
    name.includes('富達零售') ||
    name.includes('OK便利') ||
    name.includes('OK超商')
  ) {
    return 'OK超商';
  }
  if (hqBan === '97151664' || name.includes('寶雅')) {
    return '寶雅';
  }
  if (hqBan === '96972798' || name.includes('好市多')) {
    return '好市多';
  }
  if (hqBan === '97165560' || name.includes('大潤發')) {
    return '大潤發';
  }
  if (
    hqBan === '12803476' ||
    name.includes('大樹醫藥') ||
    name.includes('大樹藥局')
  ) {
    return '大樹藥局';
  }
  if (hqBan === '86649006' || name.includes('杏一')) {
    return '杏一醫療';
  }
  if (
    hqBan === '16115725' ||
    name.includes('諾貝兒') ||
    name.includes('丁丁藥局') ||
    name.includes('丁丁連鎖')
  ) {
    return '丁丁藥局';
  }
  if (hqBan === '03707901' || name.includes('台灣中油') || name.includes('中油')) {
    return '台灣中油';
  }
  if (hqBan === '22958907' || name.includes('全國加油站')) {
    return '全國加油站';
  }
  if (
    hqBan === '16446274' ||
    name.includes('台灣高速鐵路') ||
    name.includes('台灣高鐵')
  ) {
    return '台灣高鐵';
  }
  if (
    hqBan === '07524729' ||
    name.includes('臺灣鐵路') ||
    name.includes('台灣鐵路') ||
    name.includes('臺鐵') ||
    name.includes('台鐵')
  ) {
    return '台鐵';
  }
  if (hqBan === '27767961' || name.includes('台灣大車隊')) {
    return '台灣大車隊';
  }
  if (hqBan === '70765909' || name.includes('悠遊卡')) {
    return '悠遊卡';
  }
  if (hqBan === '03795904' || name.includes('台灣電力') || name.includes('臺灣電力') || name.includes('台電') || name.includes('臺電')) {
    return '台電';
  }
  if (hqBan === '52242444' || name.includes('台灣自來水') || name.includes('臺灣自來水') || name.includes('台水') || name.includes('臺水')) {
    return '台水';
  }
  if (
    hqBan === '03774909' ||
    name.includes('臺北自來水') ||
    name.includes('台北自來水') ||
    name.includes('北水處')
  ) {
    return '北水處';
  }
  if (hqBan === '96979933' || name.includes('中華電信')) {
    return '中華電信';
  }
  if (hqBan === '97176270' || name.includes('台灣大哥大')) {
    return '台灣大哥大';
  }
  if (hqBan === '97179430' || name.includes('遠傳電信')) {
    return '遠傳電信';
  }
  if (hqBan === '27365925' || name.includes('富邦媒體') || name.includes('momo')) {
    return 'momo購物';
  }
  if (hqBan === '16606102' || name.includes('網路家庭') || name.includes('PChome')) {
    return 'PChome';
  }
  if (hqBan === '24941832' || name.includes('樂購蝦皮') || name.includes('蝦皮')) {
    return '蝦皮購物';
  }
  if (hqBan === '91002999' || name.includes('酷澎') || name.includes('Coupang')) {
    return '酷澎';
  }
  if (hqBan === '84309586' || name.includes('宜家家居') || name.includes('IKEA')) {
    return 'IKEA';
  }
  if (hqBan === '89390488' || name.includes('特力屋')) {
    return '特力屋';
  }
  if (hqBan === '97268593' || name.includes('小北百貨')) {
    return '小北百貨';
  }
  if (hqBan === '12811308' || name.includes('大創')) {
    return '大創百貨';
  }
  if (hqBan === '80518858' || name.includes('無印良品')) {
    return '無印良品';
  }
  if (hqBan === '16086448' || name.includes('威秀影城')) {
    return '威秀影城';
  }
  if (hqBan === '70472679' || name.includes('八方雲集')) {
    return '八方雲集';
  }
  if (hqBan === '54857699' || name.includes('路易莎')) {
    return '路易莎';
  }
  if (hqBan === '84630426' || name.includes('王品')) {
    return '王品';
  }
  if (hqBan === '97286918' || name.includes('爭鮮')) {
    return '爭鮮';
  }
  if (hqBan === '70843031' || name.includes('瓦城')) {
    return '瓦城';
  }
  if (hqBan === '22721208' || name.includes('鬍鬚張')) {
    return '鬍鬚張';
  }

  // 2. 一般商號與公司名稱清理：去除括號分公司、去除分公司/營業所/門市以及組織型態贅字
  let cleaned = name
    .replace(/\s*[\(（][^\)）]*(?:分公司|營業所|門市|分行|分處|營運處|辦事處)[^\)）]*[\)）]/g, '')
    .replace(/(?:股份有限公司|有限公司|合夥|獨資).*$/g, '')
    .replace(/(?:分公司|營業所|門市|分行|分部|分處|服務處).*$/g, '')
    .replace(/股份有限公司/g, '')
    .replace(/有限公司/g, '')
    .replace(/企業社$/g, '')
    .replace(/實業社$/g, '')
    .replace(/工作室$/g, '')
    .replace(/商行$/g, '')
    .trim();

  return cleaned.length >= 2 ? cleaned : name;
};

/**
 * 依據關鍵字文本推導最合適的 9 大預設支出分類名稱
 */
const matchCategoryKeywords = (text: string): string | undefined => {
  if (!text || !text.trim()) return undefined;
  const normalized = toHalfWidth(text);

  if (
    /超級市場|量販|好市多|全聯|家樂福|大潤發|美廉社|生鮮|蔬果|肉品|水產|鮮乳|鮮奶|洗選蛋|雞蛋|高麗菜|雞腿|豬肉|衛生紙|洗衣精|洗碗精|清潔劑/.test(
      normalized
    )
  ) {
    return '生鮮超市';
  }
  if (
    /速食|餐館|餐廳|便當|咖啡|拿鐵|飲料|茶飲|手搖|早餐|小吃|麵包|烘焙|便利商店|超商|7-ELEVEN|7-11|全家|萊爾富|OK|麥當勞|肯德基|必勝客|摩斯|漢堡|壽司|爭鮮|八方雲集|鍋貼|水餃|拉麵|牛肉麵|星巴克|路易莎|飯糰|茶葉蛋|奶茶|炸雞|火鍋|燒肉/.test(
      normalized
    )
  ) {
    return '餐飲伙食';
  }
  if (
    /汽油|無鉛|柴油|加油站|中油|台塑|鐵路|高鐵|臺鐵|台鐵|捷運|計程車|大車隊|Uber|客運|運輸|停車場|停車費|悠遊卡|一卡通|車票|公車|過路費|ETC|洗車|機車行|輪胎/i.test(
      normalized
    )
  ) {
    return '交通出行';
  }
  if (
    /西藥|藥局|藥品|醫療|診所|醫院|牙醫|中醫|眼科|屈臣氏|康是美|大樹|杏一|丁丁|健保|掛號|口罩|維他命|葉黃素|益生菌|保健|眼藥水|止痛|感冒/.test(
      normalized
    )
  ) {
    return '醫療保健';
  }
  if (
    /電力|台電|自來水|台水|北水處|用水|電信|通信|中華電信|台灣大哥大|遠傳|瓦斯|天然氣|網路費|寬頻|水電|特力屋|小北百貨|IKEA|宜家家居|五金|燈泡|延長線|衛浴|收納|修繕/i.test(
      normalized
    )
  ) {
    return '居家水電';
  }
  if (
    /幼教|幼兒園|托嬰|安親|補習|補教|文具|書局|光南|九乘九|尿布|紙尿褲|奶粉|童裝|玩具|母嬰|學費|課輔|教材|參考書|奶瓶|奶嘴|濕紙巾/.test(
      normalized
    )
  ) {
    return '育兒教育';
  }
  if (
    /服飾|衣著|鞋|皮鞋|球鞋|UNIQLO|優衣庫|GU|ZARA|NET|H&M|迪卡儂|理髮|美髮|剪髮|沙龍|美容|美甲|化妝品|保養品|護膚|洗髮精|沐浴乳|面膜|防曬/i.test(
      normalized
    )
  ) {
    return '衣飾美容';
  }
  if (
    /3C|電腦|筆電|手機|通訊行|蘋果|Apple|App Store|Google Play|燦坤|順發|全國電子|原價屋|三井|充電線|充電器|行動電源|滑鼠|鍵盤|耳機|保護貼|保護殼|記憶卡|隨身碟|硬碟|網通|路由器|OpenAI|Claude|軟體|雲端空間/i.test(
      normalized
    )
  ) {
    return '數位３Ｃ';
  }
  if (
    /電影|影城|威秀|秀泰|國賓|KTV|娛樂|遊樂|運動|健身|書店|誠品|博客來|文教|觀光|旅宿|飯店|民宿|門票|遊樂園|PSN|Sony Interactive|Nintendo|Steam|Netflix|Spotify|YouTube|Disney/i.test(
      normalized
    )
  ) {
    return '休閒娛樂';
  }
  return undefined;
};

/**
 * 依據經濟部/財政部行業名稱、營業人名稱與商品明細推導最合適的支出分類
 */
export const inferCategoryFromIndustry = (
  industryNm?: string,
  businessNm?: string,
  itemsText?: string
): string | undefined => {
  const merchantText = `${industryNm || ''} ${businessNm || ''}`.trim();
  const matchedByMerchant = matchCategoryKeywords(merchantText);
  if (matchedByMerchant) return matchedByMerchant;

  if (itemsText && itemsText.trim()) {
    return matchCategoryKeywords(itemsText);
  }
  return undefined;
};

/**
 * 透過財政部稅籍登記 Open API 即時線上查詢 8 碼賣方統一編號所屬店家
 * 具備快速超時、回退備用端點、快取記憶與智慧名稱美化機制
 */
export const fetchMerchantOnlineByTaxId = async (
  taxId: string | undefined,
  timeoutMs = 2500
): Promise<OnlineMerchantInfo | null> => {
  if (!taxId) return null;
  const cleanId = taxId.trim();
  if (!/^\d{8}$/.test(cleanId) || cleanId === '00000000') return null;

  // 1. 優先查記憶體快取
  if (onlineMerchantCache.has(cleanId)) {
    return onlineMerchantCache.get(cleanId)!;
  }

  // 2. 查本機靜態連鎖通訊庫
  if (COMMON_TAIWAN_SELLERS[cleanId]) {
    const item = COMMON_TAIWAN_SELLERS[cleanId];
    const res: OnlineMerchantInfo = {
      name: item.name,
      defaultCategoryName: item.defaultCategoryName,
      source: 'local',
    };
    onlineMerchantCache.set(cleanId, res);
    return res;
  }

  // 3. 查詢財政部官方稅籍登記 Open API
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const fiaUrl = `https://eip.fia.gov.tw/OAI/api/businessRegistration/${cleanId}`;
    const response = await fetch(fiaUrl, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);

    if (response.ok) {
      const data = await response.json();
      if (data && data.businessNm) {
        const cleanedName = cleanBusinessName(data.businessNm, data.headquartersBan);
        const inferredCategory = inferCategoryFromIndustry(data.industryNm, data.businessNm);
        const result: OnlineMerchantInfo = {
          name: cleanedName,
          defaultCategoryName: inferredCategory,
          industryName: data.industryNm,
          source: 'fia',
        };
        onlineMerchantCache.set(cleanId, result);
        return result;
      }
    }
  } catch {
    // 網路逾時或中斷，平滑降級至備用端點
  }

  // 4. 備用端點：g0v 台灣公司資料 API
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const g0vUrl = `https://company.g0v.ronny.tw/api/show/${cleanId}`;
    const response = await fetch(g0vUrl, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);

    if (response.ok) {
      const json = await response.json();
      const rawName =
        json.data?.['公司名稱'] ||
        json.data?.['商業名稱'] ||
        json.data?.['分公司名稱'] ||
        json.data?.['財政部']?.['營業人名稱'];

      if (rawName && typeof rawName === 'string') {
        const cleanedName = cleanBusinessName(rawName);
        const inferredCategory = inferCategoryFromIndustry(undefined, rawName);
        const result: OnlineMerchantInfo = {
          name: cleanedName,
          defaultCategoryName: inferredCategory,
          source: 'g0v',
        };
        onlineMerchantCache.set(cleanId, result);
        return result;
      }
    }
  } catch {
    // 兩大端點皆無法連線時容錯退出
  }

  return null;
};

/**
 * 依據 8 碼賣方統一編號查詢店家名稱與預設分類
 */
export const lookupMerchantByTaxId = (
  taxId: string | undefined,
  customMapping?: Record<string, string>
): { name: string; defaultCategoryName?: string } | null => {
  if (!taxId) return null;
  const clean = taxId.trim();
  if (customMapping && customMapping[clean]) {
    return { name: cleanBusinessName(customMapping[clean]) };
  }
  if (onlineMerchantCache.has(clean)) {
    const cached = onlineMerchantCache.get(clean)!;
    return { name: cleanBusinessName(cached.name), defaultCategoryName: cached.defaultCategoryName };
  }
  if (COMMON_TAIWAN_SELLERS[clean]) {
    return COMMON_TAIWAN_SELLERS[clean];
  }
  return null;
};

/**
 * 將全形英數字與全形符號轉為標準半形，提升易讀性 (例如：ＴＰ３７ -> TP37, ５００ｍｌ -> 500ml)
 */
export const toHalfWidth = (str: string): string => {
  return str
    .replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ');
};

/**
 * 智慧還原加油站/舊式 POS 機 Big5 (CP950) 編碼亂碼
 * 常見於中油、台塑、各加盟加油站（如 ¤EαµL¹] -> 95無鉛汽油）
 */
export const decodeFuelMojibake = (name: string, unitPrice?: number): string => {
  if (!name) return '';
  // 檢查是否含有常見 Big5 mojibake 特徵字元
  // ¤E -> 九 (A4 45)
  // µL -> 無 (B5 4C)
  // ¹] -> 鉛 (B9 5D)
  // ±õ -> 柴 (B1 F5)
  // ªo -> 油 (AA 6F)
  if (/¤E|µL|¹\]|±õ|ªo|[¤µ¹]/.test(name)) {
    // 優先以單價辨識
    if (unitPrice !== undefined && unitPrice > 0) {
      if (unitPrice >= 27.5 && unitPrice <= 30.5) return '95無鉛汽油';
      if (unitPrice >= 25.0 && unitPrice < 27.5) return '92無鉛汽油';
      if (unitPrice > 30.5 && unitPrice <= 35.0) return '98無鉛汽油';
      if (unitPrice >= 23.0 && unitPrice < 25.0) return '超級柴油';
    }
    // 特徵字比對
    if (/¤E[αa]|\b95\b/.test(name) || /¤E.*µL/.test(name)) return '95無鉛汽油';
    if (/¤EG|\b92\b/.test(name)) return '92無鉛汽油';
    if (/¤EK|\b98\b/.test(name)) return '98無鉛汽油';
    if (/±õ|柴油/.test(name)) return '超級柴油';
    return '95無鉛汽油';
  }
  return name;
};

/**
 * 自動修補因發票二維條碼字元上限截斷的未閉合括號 (例如 愛斯飛特糖衣錠組(180 -> 愛斯飛特糖衣錠組(180))
 */
export const closeUnmatchedParentheses = (str: string): string => {
  if (!str) return '';
  let res = str;
  const openHalf = (res.match(/\(/g) || []).length;
  const closeHalf = (res.match(/\)/g) || []).length;
  if (openHalf > closeHalf) {
    res += ')'.repeat(openHalf - closeHalf);
  }
  const openFull = (res.match(/（/g) || []).length;
  const closeFull = (res.match(/）/g) || []).length;
  if (openFull > closeFull) {
    res += '）'.repeat(openFull - closeFull);
  }
  const openSquare = (res.match(/\[/g) || []).length;
  const closeSquare = (res.match(/\]/g) || []).length;
  if (openSquare > closeSquare) {
    res += ']'.repeat(openSquare - closeSquare);
  }
  return res;
};

/**
 * 智慧清理商品品名：
 * 1. 轉為標準半形字元（解決超商常見全形英文與數字問題，如 ＴＰ３７ -> TP37）。
 * 2. 去除超商 POS 機在品名前方加入的溫層/分類前置代碼（如「1白酒清炒鮮蛤義大」->「白酒清炒鮮蛤義大」）。
 * 3. 去除常見序號前綴（如「1.」、「(1)」、「01」等）。
 * 4. 嚴密保護真實品名（如「1號餐」、「2入裝」、「3杯雞」、「3M膠帶」、「77乳加」、「100%柳橙汁」等絕不誤刪）。
 * 5. 智慧還原加油站 Big5 亂碼燃料名稱（如 ¤EαµL¹] -> 95無鉛汽油）。
 * 6. 自動修補未閉合括號（如 愛斯飛特糖衣錠組(180 -> 愛斯飛特糖衣錠組(180)）。
 */
export const cleanInvoiceItemName = (rawName: string, unitPrice?: number): string => {
  if (!rawName) return '';
  let name = toHalfWidth(rawName.trim());

  // 去除頭尾特殊裝飾符號（如 * #）
  name = name.replace(/^[\*\#\s]+/, '').replace(/[\*\#\s]+$/, '');

  // 1. 去除括號序號前綴，例如 (1)商品、[01]商品、【1】商品
  name = name.replace(/^[（\(【\[]\d{1,2}[）\)】\]]\s*/, '');

  // 2. 去除序號點或符號前綴，例如 1.商品、01.商品、1-商品、1、商品、1:商品
  name = name.replace(/^\d{1,2}[\.\-、:\s]+(?=[\u4e00-\u9fa5])/, '');

  // 3. 去除二位數以 0 開頭的序號代碼，例如 01商品 -> 商品
  name = name.replace(/^0\d(?=[\u4e00-\u9fa5])/, '');

  // 4. 超商鮮食/商品常見之單一前置分類碼（全家、7-11 常在微波或鮮食前置 1，如 1白酒清炒鮮蛤義大）
  // 排除單位、量詞、號次、餐點等真實品名
  const preservedUnits = '[號号入份組件個串顆袋盒罐碗杯條包支本張台臺雙瓶粒隻桶箱把束塊打度次色味]';
  const prefixRegex = new RegExp(`^[0-9](?=[\\u4e00-\\u9fa5])(?!${preservedUnits})`);
  name = name.replace(prefixRegex, '');

  // 5. 智慧還原 Big5 Mojibake 或加油站燃料名稱
  name = decodeFuelMojibake(name, unitPrice);

  // 6. 自動閉合截斷括號
  name = closeUnmatchedParentheses(name);

  const trimmed = name.trim();
  // 若清理後為純數字、純星號或條碼解碼破損之亂碼 (如 "???¡±???")，視為無效品名返回空字串
  if (/^\*+$/.test(trimmed) || /^\d+(\.\d+)?$/.test(trimmed) || isCorruptedInvoiceItemName(trimmed)) {
    return '';
  }

  return trimmed;
};

/**
 * 判斷發票商品品名是否為破損亂碼 (例如 Big5 轉 UTF-8 失敗產生的連續問號與破損字元)
 */
export const isCorruptedInvoiceItemName = (name: string): boolean => {
  if (!name) return true;
  const trimmed = name.trim();
  // 1. 包含替代字元 (Unicode Replacement Character)
  if (trimmed.includes('\uFFFD')) return true;

  // 2. 問號過多 (例如 "???", "????¡±???¡M?????????")
  const questionCount = (trimmed.match(/\?/g) || []).length;
  if (questionCount >= 3 && questionCount / trimmed.length >= 0.3) {
    return true;
  }
  if (/\?{3,}/.test(trimmed)) {
    return true;
  }

  // 3. 包含常見 Mojibake / Latin-1 破損符號且不含正常中文字
  if (/[¡±¿§¤\^~]/.test(trimmed) && !/[\u4e00-\u9fa5]/.test(trimmed) && trimmed.includes('?')) {
    return true;
  }

  return false;
};

/**
 * 通用切割發票尾端 token 序列，相容純冒號分隔、相黏之左右雙碼 (**)、換行分隔與前置星號
 */
export const splitInvoiceTailTokens = (tail: string): string[] => {
  if (!tail) return [];
  let s = tail.replace(/[\r\n\t]+/g, ':');
  s = s.replace(/^[:*]+/, '').replace(/[:*]+$/, '');
  s = s.replace(/[:*]*\*\*+[:*]*/g, ':');
  return s.split(':').map(t => t.trim()).filter(Boolean);
};

/**
 * 從冒號分隔的 token 陣列中解析商品品項明細
 * 財政部規範每品項為 3 欄位：[品名, 數量, 單價]
 * 部分 POS 機或廠商延伸格式容錯支援 4 欄位：[品名, 數量, 單價, 總額]
 */
export const parseInvoiceItemsFromTokens = (tokens: string[]): InvoiceItem[] => {
  const items: InvoiceItem[] = [];
  let i = 0;
  while (i < tokens.length) {
    const rawName = tokens[i]?.trim();
    // 嚴格忽略空字串、純星號、純數值 (徹底排除表頭筆數與編碼被誤判為品名)
    if (!rawName || /^\*+$/.test(rawName) || /^\d+(\.\d+)?$/.test(rawName)) {
      i++;
      continue;
    }
    // 檢查次一 token 是否為數量 (有效正數)
    const nextToken = tokens[i + 1]?.trim();
    const qty = parseFloat(nextToken);
    if (isNaN(qty) || qty <= 0) {
      i++;
      continue;
    }
    // 檢查次次一 token 是否為單價 (非負數)
    const priceToken = tokens[i + 2]?.trim();
    const unitPrice = parseFloat(priceToken);
    if (isNaN(unitPrice) || unitPrice < 0) {
      i += 2;
      continue;
    }

    const cleanName = cleanInvoiceItemName(rawName, unitPrice);
    if (!cleanName || /^\*+$/.test(cleanName) || /^\d+(\.\d+)?$/.test(cleanName)) {
      i++;
      continue;
    }

    // 檢查是否有第 4 個 token 為商品小計金額 (部分非標準 POS 機)
    const fourthToken = tokens[i + 3]?.trim();
    const maybeTotal = parseFloat(fourthToken);
    let amount = Math.round(qty * unitPrice);
    if (!isNaN(maybeTotal) && (maybeTotal === amount || maybeTotal === Math.round(amount))) {
      amount = maybeTotal;
      items.push({ name: cleanName, quantity: qty, unitPrice, amount });
      i += 4;
    } else {
      items.push({ name: cleanName, quantity: qty, unitPrice, amount });
      i += 3;
    }
  }
  return items;
};

export interface LeftQRCodeTailParseResult {
  items: InvoiceItem[];
  recordedItemsCount?: number;
  totalItemsCount?: number;
}

/**
 * 解析電子發票左側 QR Code 尾端 (77 碼固定表頭之後) 攜帶之商品品項清單與筆數資訊
 * 財政部標準延伸表頭：:營業人自用區(0~10碼):二維條碼記載完整品目筆數:該張發票交易品目總筆數:中文編碼參數:品名1:數量1:單價1...
 */
export const parseTaiwanInvoiceLeftQRCodeItems = (qrText: string): LeftQRCodeTailParseResult => {
  if (!qrText || qrText.length <= 77) return { items: [] };
  const tail = qrText.slice(77);
  const tokens = splitInvoiceTailTokens(tail);

  let recordedItemsCount: number | undefined = undefined;
  let totalItemsCount: number | undefined = undefined;
  let itemTokens: string[] = [];

  // 1. 標準 4 欄式表頭：[自用區(<=10碼), 記載筆數, 總筆數, 編碼(0|1|2)]
  if (
    tokens.length >= 4 &&
    tokens[0].length <= 10 &&
    /^\d+$/.test(tokens[1]) &&
    /^\d+$/.test(tokens[2]) &&
    /^[012]$/.test(tokens[3])
  ) {
    recordedItemsCount = parseInt(tokens[1], 10);
    totalItemsCount = parseInt(tokens[2], 10);
    itemTokens = tokens.slice(4);
  }
  // 2. 常見 3 欄式表頭（大量 POS 機省略自用區）：[記載筆數, 總筆數, 編碼(0|1|2)]
  else if (
    tokens.length >= 3 &&
    /^\d+$/.test(tokens[0]) &&
    /^\d+$/.test(tokens[1]) &&
    /^[012]$/.test(tokens[2])
  ) {
    recordedItemsCount = parseInt(tokens[0], 10);
    totalItemsCount = parseInt(tokens[1], 10);
    itemTokens = tokens.slice(3);
  }
  // 3. 極簡 2 欄式表頭（無品項或僅有筆數）：[記載筆數, 總筆數]
  else if (
    tokens.length === 2 &&
    /^\d+$/.test(tokens[0]) &&
    /^\d+$/.test(tokens[1])
  ) {
    recordedItemsCount = parseInt(tokens[0], 10);
    totalItemsCount = parseInt(tokens[1], 10);
    itemTokens = [];
  }
  // 4. 動態尋找第一個真實品項起始索引
  else {
    let firstItemIdx = -1;
    for (let i = 0; i < tokens.length; i++) {
      const candidate = tokens[i];
      if (candidate && !/^\*+$/.test(candidate) && !/^\d+(\.\d+)?$/.test(candidate)) {
        const q = parseFloat(tokens[i + 1]);
        const p = parseFloat(tokens[i + 2]);
        if (!isNaN(q) && q > 0 && !isNaN(p) && p >= 0) {
          firstItemIdx = i;
          break;
        }
      }
    }
    if (firstItemIdx !== -1) {
      const header = tokens.slice(0, firstItemIdx);
      if (header.length >= 2 && /^\d+$/.test(header[0]) && /^\d+$/.test(header[1])) {
        recordedItemsCount = parseInt(header[0], 10);
        totalItemsCount = parseInt(header[1], 10);
      }
      itemTokens = tokens.slice(firstItemIdx);
    } else {
      // 找不到任何符合品項規格的 token（如停車場 :1:1:2）
      if (tokens.length >= 2 && /^\d+$/.test(tokens[0]) && /^\d+$/.test(tokens[1])) {
        recordedItemsCount = parseInt(tokens[0], 10);
        totalItemsCount = parseInt(tokens[1], 10);
      }
      itemTokens = [];
    }
  }

  const items = parseInvoiceItemsFromTokens(itemTokens);
  return { items, recordedItemsCount, totalItemsCount };
};

/**
 * 解析電子發票右側 QR Code 所攜帶之商品品項清單
 * 規範格式：**品名:數量:單價:品名:數量:單價...
 */
export const parseTaiwanInvoiceRightQRCode = (qrText: string): InvoiceItem[] => {
  if (!qrText || typeof qrText !== 'string') return [];
  const tokens = splitInvoiceTailTokens(qrText);
  return parseInvoiceItemsFromTokens(tokens);
};

/**
 * 合併左側發票核心資料與右側溢位品項資料
 */
export const mergeParsedInvoiceData = (
  left: ParsedInvoiceData,
  right: ParsedInvoiceData
): ParsedInvoiceData => {
  const base = left.invoiceNumber ? left : right;
  const other = left.invoiceNumber ? right : left;

  const leftItems = (base.items || []).map(it => ({
    ...it,
    name: cleanInvoiceItemName(it.name, it.unitPrice),
  }));
  const rightItems = (other.items || []).map(it => ({
    ...it,
    name: cleanInvoiceItemName(it.name, it.unitPrice),
  }));
  const combinedItems: InvoiceItem[] = [...leftItems, ...rightItems];

  const itemsNote = formatInvoiceItemsToNote(combinedItems);
  return {
    ...base,
    items: combinedItems,
    itemsNote,
  };
};

/**
 * 將發票品項明細格式化為排版整潔的備註文字
 */
export const formatInvoiceItemsToNote = (items: InvoiceItem[]): string => {
  if (!items || items.length === 0) return '';
  return items
    .map(it => ({
      ...it,
      name: cleanInvoiceItemName(it.name, it.unitPrice),
    }))
    .filter(it => it.name && !/^\*+$/.test(it.name) && !/^\d+(\.\d+)?$/.test(it.name))
    .map(it => `${it.name}${it.quantity > 1 ? ` x${it.quantity}` : ''} $${it.amount}`)
    .join('、');
};

/**
 * 檢查字串是否為合法的台灣發票號碼格式 (2碼英文字軌 + 8碼數字，允許含或不含連字號)
 */
export const isValidInvoiceNumber = (invoiceNumber: string): boolean => {
  if (!invoiceNumber) return false;
  const cleaned = invoiceNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return /^[A-Z]{2}\d{8}$/.test(cleaned);
};

/**
 * 格式化發票號碼為標準 "AB-12345678" 形式
 */
export const formatInvoiceNumber = (raw: string): string => {
  if (!raw) return '';
  const cleaned = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (cleaned.length <= 2) return cleaned;
  if (cleaned.length <= 10) {
    return `${cleaned.slice(0, 2)}-${cleaned.slice(2)}`;
  }
  return `${cleaned.slice(0, 2)}-${cleaned.slice(2, 10)}`;
};

/**
 * 根據日期取得統一發票雙月期別代碼 (例如：2026-09-15 屬於 2026-10 期)
 */
export const getInvoicePeriodKey = (dateInput: Date | string): { periodKey: string; periodLabel: string } => {
  let year: number;
  let month: number;

  if (typeof dateInput === 'string') {
    // 優先以正規表達式直接擷取 YYYY 与 MM，免疫於任何時區偏差與 ISO 8601 "T/Z" 格式異常
    const match = dateInput.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (match) {
      year = parseInt(match[1], 10);
      month = parseInt(match[2], 10);
    } else {
      const d = new Date(dateInput);
      const valid = !isNaN(d.getTime());
      year = valid ? d.getFullYear() : new Date().getFullYear();
      month = valid ? d.getMonth() + 1 : new Date().getMonth() + 1;
    }
  } else if (dateInput instanceof Date && !isNaN(dateInput.getTime())) {
    year = dateInput.getFullYear();
    month = dateInput.getMonth() + 1;
  } else {
    const now = new Date();
    year = now.getFullYear();
    month = now.getMonth() + 1;
  }

  const rocYear = year - 1911;

  // 雙月期別歸類：1~2月歸 02, 3~4月歸 04, 5~6月歸 06, 7~8月歸 08, 9~10月歸 10, 11~12月歸 12
  const periodEndMonth = Math.ceil(month / 2) * 2;
  const periodStartMonth = periodEndMonth - 1;

  const mm = String(periodEndMonth).padStart(2, '0');
  const periodKey = `${year}-${mm}`;
  const periodLabel = `${rocYear}年 ${String(periodStartMonth).padStart(2, '0')}-${mm}月期`;

  return { periodKey, periodLabel };
};

/**
 * 取得指定日期當下已開獎的最新一期期別代碼 (例如：2026-11-04 應回傳 "2026-08")
 * 依據台灣統一發票每逢單數月 25 日下午開獎規則精確計算
 */
export const getLatestDrawnPeriodKey = (dateInput: Date | string = new Date()): { periodKey: string; periodLabel: string } => {
  let d: Date;
  if (typeof dateInput === 'string') {
    const match = dateInput.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (match) {
      d = new Date(parseInt(match[1], 10), parseInt(match[2], 10) - 1, parseInt(match[3], 10));
    } else {
      d = new Date(dateInput);
    }
  } else {
    d = dateInput;
  }

  if (isNaN(d.getTime())) d = new Date();

  const year = d.getFullYear();
  const month = d.getMonth() + 1; // 1~12
  const day = d.getDate();

  // 每逢單數月份 25 日開獎（開出前兩個月份之雙月期別）
  const isAfterDrawDay = day >= 25;

  let drawnYear = year;
  let drawnEndMonth: number;

  if (month % 2 === 1) {
    // 單數月份 (1, 3, 5, 7, 9, 11)
    if (isAfterDrawDay) {
      // 例如 11/25 開出 9-10 月期 (10)
      drawnEndMonth = month - 1;
    } else {
      // 例如 11/4 尚未開獎，最新為 7-8 月期 (8)
      drawnEndMonth = month - 3;
    }
  } else {
    // 雙數月份 (2, 4, 6, 8, 10, 12)
    // 雙數月份無開獎，最新開獎為上個月（單數月）25 日開出之期別
    // 例如 12 月份，最新已開獎為 11/25 開出的 9-10 月期 (10)
    drawnEndMonth = month - 2;
  }

  // 若計算跨越至前一年期別（例如 1 月開獎或未開獎時）
  if (drawnEndMonth <= 0) {
    drawnEndMonth += 12;
    drawnYear -= 1;
  }

  const rocYear = drawnYear - 1911;
  const mm = String(drawnEndMonth).padStart(2, '0');
  const periodStartMonth = String(drawnEndMonth - 1).padStart(2, '0');
  const periodKey = `${drawnYear}-${mm}`;
  const periodLabel = `${rocYear}年 ${periodStartMonth}-${mm}月期`;

  return { periodKey, periodLabel };
};

/**
 * 解析台灣電子發票左側 QR Code 規範字串 (長度至少 77 碼)
 *
 * 欄位結構 (長度固定)：
 * [0:10]  : 發票號碼 10 碼 (例如 AB12345678)
 * [10:17] : 開立日期 7 碼民國年月日 (例如 1151023 代表民國115年10月23日)
 * [17:21] : 隨機碼 4 碼 (例如 8888)
 * [21:29] : 銷售額 8 碼十六進位
 * [29:37] : 總額 8 碼十六進位
 * [37:45] : 買方統編 8 碼 (無統編為 00000000)
 * [45:53] : 賣方統編 8 碼
 * [53:77] : 加密驗證資訊 24 碼
 */
export const parseTaiwanInvoiceQRCode = (
  qrText: string,
  customTaxIdMapping?: Record<string, string>
): ParsedInvoiceData | null => {
  if (!qrText || typeof qrText !== 'string') return null;
  const raw = qrText.replace(/^\uFEFF/, '').trim();

  // 若使用者掃描了右方 QR Code (開頭包含 **，且非左碼發票開頭)
  const isRightCode =
    !/^[A-Za-z]{2}\d{8}/.test(raw) &&
    (raw.startsWith('**') || raw.startsWith(':**') || raw.includes('**'));

  if (isRightCode) {
    const items = parseTaiwanInvoiceRightQRCode(raw);
    const itemsNote = formatInvoiceItemsToNote(items);
    const sumAmount = items.reduce((acc, it) => acc + (it.amount || 0), 0);
    return {
      invoiceNumber: '',
      rawInvoiceNumber: '',
      invoiceDate: new Date().toISOString().split('T')[0],
      periodKey: getInvoicePeriodKey(new Date()).periodKey,
      periodLabel: getInvoicePeriodKey(new Date()).periodLabel,
      totalAmount: sumAmount > 0 ? sumAmount : undefined,
      items,
      itemsNote,
      isRightQRCode: true,
      isQRCode: true,
    };
  }

  // 若文字開頭符合 2 碼英文 + 8 碼數字且長度 >= 77 (標準左側 QR Code)
  if (raw.length >= 77 && /^[A-Za-z]{2}\d{8}/.test(raw)) {
    try {
      const rawNum = raw.slice(0, 10).toUpperCase();
      const rocDateStr = raw.slice(10, 17); // e.g. "1151023"
      const randomCode = raw.slice(17, 21);
      const salesHex = raw.slice(21, 29);
      const totalHex = raw.slice(29, 37);
      const buyerTaxId = raw.slice(37, 45);
      const sellerTaxId = raw.slice(45, 53);

      // 解析民國日期為西元 YYYY-MM-DD
      const rocYear = parseInt(rocDateStr.slice(0, 3), 10);
      const mStr = rocDateStr.slice(3, 5);
      const dStr = rocDateStr.slice(5, 7);
      const year = rocYear + 1911;
      const invoiceDate = `${year}-${mStr}-${dStr}`;

      // 解析金額 (16進位轉10進位)
      const salesAmount = parseInt(salesHex, 16);
      const totalAmount = parseInt(totalHex, 16);

      const { periodKey, periodLabel } = getInvoicePeriodKey(invoiceDate);

      // 依據賣方統編自動辨識店家與預設記帳分類
      const cleanSellerTaxId = sellerTaxId === '00000000' ? undefined : sellerTaxId;
      const matchedSeller = lookupMerchantByTaxId(cleanSellerTaxId, customTaxIdMapping);

      // 檢查 QR Code 尾端是否同時包含商品品項明細 (左側 QR Code 尾端延伸或右側 QR Code)
      let items: InvoiceItem[] | undefined = undefined;
      let itemsNote: string | undefined = undefined;
      let recordedItemsCount: number | undefined = undefined;
      let totalItemsCount: number | undefined = undefined;

      if (raw.length > 77) {
        const leftTailRes = parseTaiwanInvoiceLeftQRCodeItems(raw);
        if (leftTailRes.items.length > 0) {
          items = leftTailRes.items;
          itemsNote = formatInvoiceItemsToNote(items);
        }
        recordedItemsCount = leftTailRes.recordedItemsCount;
        totalItemsCount = leftTailRes.totalItemsCount;
      }

      const itemsText = items && items.length > 0 ? items.map(i => i.name).filter(Boolean).join(' ') : undefined;
      const defaultCategoryName =
        matchedSeller?.defaultCategoryName ||
        inferCategoryFromIndustry(undefined, matchedSeller?.name, itemsText);

      return {
        invoiceNumber: formatInvoiceNumber(rawNum),
        rawInvoiceNumber: rawNum,
        invoiceDate,
        periodKey,
        periodLabel,
        randomCode,
        salesAmount: isNaN(salesAmount) ? undefined : salesAmount,
        totalAmount: isNaN(totalAmount) ? undefined : totalAmount,
        buyerTaxId: buyerTaxId === '00000000' ? undefined : buyerTaxId,
        sellerTaxId: cleanSellerTaxId,
        merchantName: matchedSeller?.name,
        defaultCategoryName,
        items,
        itemsNote,
        recordedItemsCount,
        totalItemsCount,
        isQRCode: true,
      };
    } catch {
      // 容錯降級處理
    }
  }

  // 若非標準 QR Code 串，但使用者輸入或掃到單純的發票號碼、或傳統長條發票一維條碼
  const cleaned = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const match1D = cleaned.match(/[A-Z]{2}\d{8}/);
  if (match1D) {
    const rawNum = match1D[0];
    // 檢查條碼內是否含有民國年月代碼 (例如 11508 代表 115年8月)
    const periodMatch = cleaned.match(/(1\d{2})(0[1-9]|1[0-2])/);
    let invoiceDate = new Date().toISOString().split('T')[0];
    if (periodMatch) {
      const rocYear = parseInt(periodMatch[1], 10);
      const month = periodMatch[2];
      const year = rocYear + 1911;
      invoiceDate = `${year}-${month}-01`;
    }
    const { periodKey, periodLabel } = getInvoicePeriodKey(invoiceDate);
    return {
      invoiceNumber: formatInvoiceNumber(rawNum),
      rawInvoiceNumber: rawNum,
      invoiceDate,
      periodKey,
      periodLabel,
      isQRCode: false,
      is1DBarcode: true,
    };
  }

  return null;
};

const sanitizeInvoiceTagPart = (val?: string): string => {
  if (!val) return '';
  return val.replace(/[\|\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
};

const sanitizeDismissedDupIds = (ids?: string[]): string[] | undefined => {
  if (!Array.isArray(ids) || ids.length === 0) return undefined;
  const cleaned = Array.from(
    new Set(
      ids
        .map(id => (typeof id === 'string' ? id.replace(/[\|\[\],\s]/g, '').trim() : ''))
        .filter(Boolean)
    )
  ).slice(-20);
  return cleaned.length > 0 ? cleaned : undefined;
};

/**
 * 發票標籤編碼，嵌入至 note 中供跨平台及雲端永久同步
 */
export const encodeInvoiceTag = (data: {
  invoiceNumber: string;
  periodKey?: string;
  randomCode?: string;
  status?: string;
  prizeAmount?: number;
  prizeName?: string;
  syncStatus?: 'manual' | 'matched_cloud' | 'cloud_imported';
  syncedAt?: string;
  carrierName?: string;
  reviewedAt?: string;
  dismissedDupIds?: string[];
}): string => {
  const num = formatInvoiceNumber(data.invoiceNumber);
  const period = sanitizeInvoiceTagPart(data.periodKey);
  const code = sanitizeInvoiceTagPart(data.randomCode);
  const status = sanitizeInvoiceTagPart(data.status) || 'pending';
  const amount = data.prizeAmount !== undefined ? String(data.prizeAmount) : '0';
  const name = sanitizeInvoiceTagPart(data.prizeName);
  const syncStatus = sanitizeInvoiceTagPart(data.syncStatus);
  const syncedAt = sanitizeInvoiceTagPart(data.syncedAt);
  const carrierName = sanitizeInvoiceTagPart(data.carrierName);
  const reviewedAt = sanitizeInvoiceTagPart(data.reviewedAt);
  const cleanDismissed = sanitizeDismissedDupIds(data.dismissedDupIds);
  const dismissedStr = cleanDismissed ? cleanDismissed.join(',') : '';

  if (dismissedStr) {
    return `[🧾 ${num}|${period}|${code}|${status}|${amount}|${name}|${syncStatus}|${syncedAt}|${carrierName}|${reviewedAt}|${dismissedStr}]`;
  }
  if (reviewedAt) {
    return `[🧾 ${num}|${period}|${code}|${status}|${amount}|${name}|${syncStatus}|${syncedAt}|${carrierName}|${reviewedAt}]`;
  }
  if (syncStatus || syncedAt || carrierName) {
    return `[🧾 ${num}|${period}|${code}|${status}|${amount}|${name}|${syncStatus}|${syncedAt}|${carrierName}]`;
  }
  return `[🧾 ${num}|${period}|${code}|${status}|${amount}|${name}]`;
};

/**
 * 從 note 中解碼發票標籤
 */
export const decodeInvoiceTag = (note: string | undefined): {
  invoiceNumber?: string;
  periodKey?: string;
  randomCode?: string;
  status?: 'pending' | 'won' | 'missed' | 'claimed';
  prizeAmount?: number;
  prizeName?: string;
  syncStatus?: 'manual' | 'matched_cloud' | 'cloud_imported';
  syncedAt?: string;
  carrierName?: string;
  reviewedAt?: string;
  dismissedDupIds?: string[];
} | null => {
  if (!note) return null;
  const match = note.match(/\[🧾\s*([^\]]+)\]/);
  if (!match) return null;

  const parts = match[1].split('|');
  const rawNum = parts[0]?.trim();
  if (!isValidInvoiceNumber(rawNum)) return null;

  const periodKey = parts[1]?.trim() || undefined;
  const randomCode = parts[2]?.trim() || undefined;
  const rawStatus = parts[3]?.trim() as any;
  const status = (rawStatus === 'won' || rawStatus === 'missed' || rawStatus === 'claimed') ? rawStatus : 'pending';
  const prizeAmount = parts[4] ? parseInt(parts[4].trim(), 10) : 0;
  const prizeName = parts[5]?.trim() || undefined;
  const rawSyncStatus = parts[6]?.trim();
  const syncStatus =
    rawSyncStatus === 'manual' || rawSyncStatus === 'matched_cloud' || rawSyncStatus === 'cloud_imported'
      ? rawSyncStatus
      : undefined;
  const syncedAt = parts[7]?.trim() || undefined;
  const carrierName = parts[8]?.trim() || undefined;
  const reviewedAt = parts[9]?.trim() || undefined;
  const rawDismissed = parts[10]?.trim();
  const dismissedDupIds = rawDismissed
    ? sanitizeDismissedDupIds(rawDismissed.split(','))
    : undefined;

  return {
    invoiceNumber: formatInvoiceNumber(rawNum),
    periodKey,
    randomCode,
    status,
    prizeAmount: isNaN(prizeAmount) ? 0 : prizeAmount,
    prizeName,
    syncStatus,
    syncedAt,
    carrierName,
    reviewedAt,
    dismissedDupIds,
  };
};

/**
 * 剔除 note 中的發票標籤，取得乾淨的使用者備註文字 (支援 🧾, 📄 與各式空白變體)
 */
export const stripInvoiceTag = (note: string | undefined): string => {
  if (!note) return '';
  return note
    .replace(/\[(?:🧾|📄)\s*[^\]]+\]/gu, '')
    .replace(/\[\s*(?:inv|invoice)[:\s][^\]]+\]/gi, '')
    .trim();
};

/**
 * 將發票開立日期 ("YYYY-MM-DD" 或 "YYYY/MM/DD") 套用為本地日期，同時保留基準時間的時、分、秒、毫秒。
 * 避免直接呼叫 new Date("YYYY-MM-DD") 落入 UTC 00:00（台灣時間 08:00）而覆蓋原消費時間。
 */
export const applyInvoiceDatePreservingTime = (
  invoiceDateYmd: string,
  baseDateOrIso?: Date | string | null
): Date | null => {
  if (!invoiceDateYmd || typeof invoiceDateYmd !== 'string') return null;
  const trimmed = invoiceDateYmd.trim();
  if (!trimmed) return null;

  let year: number;
  let month: number;
  let day: number;

  const ymdMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (ymdMatch) {
    year = parseInt(ymdMatch[1], 10);
    month = parseInt(ymdMatch[2], 10);
    day = parseInt(ymdMatch[3], 10);
  } else {
    const fallback = new Date(trimmed);
    if (isNaN(fallback.getTime())) return null;
    year = fallback.getFullYear();
    month = fallback.getMonth() + 1;
    day = fallback.getDate();
  }

  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const calendarCheck = new Date(year, month - 1, day);
  if (
    isNaN(calendarCheck.getTime()) ||
    calendarCheck.getFullYear() !== year ||
    calendarCheck.getMonth() !== month - 1 ||
    calendarCheck.getDate() !== day
  ) {
    return null;
  }

  let base: Date | null = null;
  if (baseDateOrIso instanceof Date) {
    if (!isNaN(baseDateOrIso.getTime())) base = baseDateOrIso;
  } else if (typeof baseDateOrIso === 'string' && baseDateOrIso.trim()) {
    const parsedBase = new Date(baseDateOrIso);
    if (!isNaN(parsedBase.getTime())) base = parsedBase;
  }

  const effectiveBase = base || new Date();
  return new Date(
    year,
    month - 1,
    day,
    effectiveBase.getHours(),
    effectiveBase.getMinutes(),
    effectiveBase.getSeconds(),
    effectiveBase.getMilliseconds()
  );
};

export interface ResolvedTransactionInvoiceState {
  isClearingInvoice: boolean;
  hasFormattedInvoiceNumber: boolean;
  invoice_number: string | undefined;
  invoice_period: string | undefined;
  invoice_random_code: string | undefined;
  invoice_status: Transaction['invoice_status'] | undefined;
  invoice_prize_amount: number | undefined;
  invoice_prize_name: string | undefined;
  invoice_sync_status: Transaction['invoice_sync_status'] | undefined;
  cloud_synced_at: string | undefined;
  cloud_reviewed_at: string | undefined;
  invoice_dismissed_dup_ids: string[] | undefined;
  cloud_carrier_name: string | undefined;
  invoice_items: Transaction['invoice_items'] | undefined;
  effectiveNote: string;
}

/**
 * 計算更新交易後的發票欄位、雲端同步狀態與內嵌備註標籤。
 * 當呼叫端明確傳入空字串 `invoice_number: ''` 時，視為清除發票並徹底移除所有雲端同步與對獎紀錄。
 */
export type TransactionInvoiceInput = Pick<
  Partial<Transaction>,
  | 'note'
  | 'transacted_at'
  | 'invoice_number'
  | 'invoice_period'
  | 'invoice_random_code'
  | 'invoice_status'
  | 'invoice_prize_amount'
  | 'invoice_prize_name'
  | 'invoice_sync_status'
  | 'cloud_synced_at'
  | 'cloud_reviewed_at'
  | 'invoice_dismissed_dup_ids'
  | 'cloud_carrier_name'
  | 'invoice_items'
>;

export const resolveUpdatedTransactionInvoiceState = (params: {
  data: TransactionInvoiceInput;
  existing?: TransactionInvoiceInput;
  cleanUserNote?: string;
}): ResolvedTransactionInvoiceState => {
  const { data, existing } = params;
  const rawNote = data.note !== undefined ? data.note : (existing?.note || '');
  const cleanUserNote =
    params.cleanUserNote !== undefined ? params.cleanUserNote : stripInvoiceTag(rawNote);

  const hasExplicitInvoiceNum = data.invoice_number !== undefined;
  const targetInvoiceNum = hasExplicitInvoiceNum
    ? data.invoice_number?.trim()
    : existing?.invoice_number;
  const isClearingInvoice = hasExplicitInvoiceNum && !targetInvoiceNum;

  if (isClearingInvoice) {
    return {
      isClearingInvoice: true,
      hasFormattedInvoiceNumber: false,
      invoice_number: undefined,
      invoice_period: undefined,
      invoice_random_code: undefined,
      invoice_status: undefined,
      invoice_prize_amount: undefined,
      invoice_prize_name: undefined,
      invoice_sync_status: undefined,
      cloud_synced_at: undefined,
      cloud_reviewed_at: undefined,
      invoice_dismissed_dup_ids: undefined,
      cloud_carrier_name: undefined,
      invoice_items: undefined,
      effectiveNote: cleanUserNote,
    };
  }

  let formattedInvoiceNumber: string | undefined = undefined;
  let invoicePeriod = data.invoice_period !== undefined ? data.invoice_period : existing?.invoice_period;
  const invoiceRandomCode =
    data.invoice_random_code !== undefined
      ? (data.invoice_random_code?.trim() || undefined)
      : existing?.invoice_random_code;
  let invoiceStatus =
    data.invoice_status !== undefined ? data.invoice_status : (existing?.invoice_status || 'pending');
  let invoicePrizeAmount =
    data.invoice_prize_amount !== undefined ? data.invoice_prize_amount : (existing?.invoice_prize_amount || 0);
  let invoicePrizeName =
    data.invoice_prize_name !== undefined ? data.invoice_prize_name : existing?.invoice_prize_name;
  const effectiveInvoiceSyncStatus =
    data.invoice_sync_status !== undefined ? data.invoice_sync_status : existing?.invoice_sync_status;
  const effectiveCloudSyncedAt =
    data.cloud_synced_at !== undefined ? data.cloud_synced_at : existing?.cloud_synced_at;
  const effectiveCloudReviewedAt =
    data.cloud_reviewed_at !== undefined
      ? (data.cloud_reviewed_at?.trim() || undefined)
      : existing?.cloud_reviewed_at;
  const existingDismissedDupIds =
    existing?.invoice_dismissed_dup_ids ?? decodeInvoiceTag(existing?.note)?.dismissedDupIds;
  const effectiveDismissedDupIds =
    data.invoice_dismissed_dup_ids !== undefined
      ? sanitizeDismissedDupIds(data.invoice_dismissed_dup_ids)
      : sanitizeDismissedDupIds(existingDismissedDupIds);
  const effectiveCloudCarrierName =
    data.cloud_carrier_name !== undefined ? data.cloud_carrier_name : existing?.cloud_carrier_name;
  const effectiveInvoiceItems =
    data.invoice_items !== undefined ? data.invoice_items : existing?.invoice_items;

  if (targetInvoiceNum) {
    formattedInvoiceNumber = formatInvoiceNumber(targetInvoiceNum);
    const effectiveDate = data.transacted_at || existing?.transacted_at || new Date().toISOString();
    if (!invoicePeriod) {
      invoicePeriod = getInvoicePeriodKey(effectiveDate).periodKey;
    }
    if (invoiceStatus !== 'claimed' && invoicePeriod) {
      const check = checkInvoiceWinning(formattedInvoiceNumber, invoicePeriod);
      if (check.isDrawn) {
        if (check.isWon) {
          invoiceStatus = 'won';
          invoicePrizeAmount = check.prizeAmount;
          invoicePrizeName = check.prizeName;
        } else {
          invoiceStatus = 'missed';
          invoicePrizeAmount = 0;
          invoicePrizeName = undefined;
        }
      }
    }
  }

  const effectiveNote = formattedInvoiceNumber
    ? (cleanUserNote
        ? `${cleanUserNote} ${encodeInvoiceTag({
            invoiceNumber: formattedInvoiceNumber,
            periodKey: invoicePeriod,
            randomCode: invoiceRandomCode,
            status: invoiceStatus,
            prizeAmount: invoicePrizeAmount,
            prizeName: invoicePrizeName,
            syncStatus: effectiveInvoiceSyncStatus,
            syncedAt: effectiveCloudSyncedAt,
            carrierName: effectiveCloudCarrierName,
            reviewedAt: effectiveCloudReviewedAt,
            dismissedDupIds: effectiveDismissedDupIds,
          })}`
        : encodeInvoiceTag({
            invoiceNumber: formattedInvoiceNumber,
            periodKey: invoicePeriod,
            randomCode: invoiceRandomCode,
            status: invoiceStatus,
            prizeAmount: invoicePrizeAmount,
            prizeName: invoicePrizeName,
            syncStatus: effectiveInvoiceSyncStatus,
            syncedAt: effectiveCloudSyncedAt,
            carrierName: effectiveCloudCarrierName,
            reviewedAt: effectiveCloudReviewedAt,
            dismissedDupIds: effectiveDismissedDupIds,
          }))
    : cleanUserNote;

  return {
    isClearingInvoice: false,
    hasFormattedInvoiceNumber: formattedInvoiceNumber !== undefined,
    invoice_number: formattedInvoiceNumber !== undefined ? formattedInvoiceNumber : existing?.invoice_number,
    invoice_period: invoicePeriod,
    invoice_random_code: invoiceRandomCode,
    invoice_status: formattedInvoiceNumber
      ? invoiceStatus
      : (data.invoice_status !== undefined ? data.invoice_status : existing?.invoice_status),
    invoice_prize_amount: formattedInvoiceNumber
      ? invoicePrizeAmount
      : (data.invoice_prize_amount !== undefined ? data.invoice_prize_amount : existing?.invoice_prize_amount),
    invoice_prize_name: formattedInvoiceNumber
      ? invoicePrizeName
      : (data.invoice_prize_name !== undefined ? data.invoice_prize_name : existing?.invoice_prize_name),
    invoice_sync_status: effectiveInvoiceSyncStatus,
    cloud_synced_at: effectiveCloudSyncedAt,
    cloud_reviewed_at: effectiveCloudReviewedAt,
    invoice_dismissed_dup_ids: effectiveDismissedDupIds,
    cloud_carrier_name: effectiveCloudCarrierName,
    invoice_items: effectiveInvoiceItems,
    effectiveNote,
  };
};

const normalizeSummaryForDedup = (s: string): string =>
  s
    .replace(/[xX×]\s*1(?=\s|\$|、|,|，|·|$)/g, '')
    .replace(/[\s、,，·•。:：()（）]+/g, '')
    .toLowerCase();

/**
 * 整理發票對獎中心清單顯示用之「購買品項／備註」摘要：
 * - 自動剝離折抵標記、轉帳手續費標記與 [🧾 ...] / [📄 ...] 系統發票中繼標籤
 * - 整合 invoice_items 與文字備註並自動去重，避免與商家名稱重複
 */
export const buildInvoicePurchaseSummary = (params: {
  note?: string;
  invoice_items?: { name: string; quantity: number; unit_price: number; amount: number }[];
  merchant?: string;
}): string => {
  const parsedDiscount = parseExpenseDiscount(params.note);
  const afterDiscount = parsedDiscount.hasDiscount ? parsedDiscount.cleanNote : (params.note || '');
  const parsedFee = parseTransferFee(afterDiscount);
  const afterFee = parsedFee.hasFee ? parsedFee.cleanNote : afterDiscount;
  const strippedNote = stripInvoiceTag(afterFee);

  const cleanedNote = strippedNote
    .split(/\r?\n+/)
    .map(line => line.replace(/^\s*發票明細[：:]\s*/, '').trim())
    .filter(Boolean)
    .join(' · ')
    .trim();

  const itemsSummary =
    Array.isArray(params.invoice_items) && params.invoice_items.length > 0
      ? formatInvoiceItemsToNote(
          params.invoice_items.map(item => ({
            name: item.name,
            quantity: item.quantity,
            unitPrice: item.unit_price,
            amount: item.amount,
          }))
        ).trim()
      : '';

  let combined = '';
  if (!cleanedNote && !itemsSummary) {
    return '';
  } else if (!cleanedNote) {
    combined = itemsSummary;
  } else if (!itemsSummary) {
    combined = cleanedNote;
  } else {
    const normNote = normalizeSummaryForDedup(cleanedNote);
    const normItems = normalizeSummaryForDedup(itemsSummary);
    if (normNote === normItems) {
      combined = itemsSummary;
    } else if (normNote.includes(normItems)) {
      combined = cleanedNote;
    } else if (normItems.includes(normNote)) {
      combined = itemsSummary;
    } else {
      combined = `${cleanedNote} · ${itemsSummary}`;
    }
  }

  const merchantTrimmed = (params.merchant || '').trim();
  if (merchantTrimmed && combined.replace(/\s+/g, '') === merchantTrimmed.replace(/\s+/g, '')) {
    return '';
  }

  return combined;
};

