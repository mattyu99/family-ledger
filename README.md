# 💖 甜心小管家 (原 甜心記帳本 · Sweetheart Family Hub) v1.1.0

一套基於 **React Native + Expo SDK 57** 與 **Supabase PostgreSQL Realtime** 打造的跨平台家庭共同記帳系統。  
支援 **Android 原生 App（APK）、電腦網頁版（Web）與手機瀏覽器（PWA）** 多端併行，具備**多人協同記帳、即時雙向同步、離線隨身記帳、生活手帳記事、固定與分期帳單追蹤、Google 帳號一鍵綁定與身分電子鎖、4 位數安全防護、6 大全要素資料備份**與**雲端 OTA 熱更新**功能。

> 📖 **官方完整指南**：請參閱全新編撰發布的 [《甜心小管家官方使用者手冊 (線上純淨網頁版)》](https://mattyu99.github.io/family-ledger/manual.html)（亦可於本儲存庫查閱原始 Markdown [USER_MANUAL.md](./USER_MANUAL.md)），涵蓋 10 大核心章節、家庭情境操作流程圖、桌面小工具與新手常見問答 (FAQ)。

---

## 🌟 核心特色與架構

1. **多端併行運作（手機 APK + 電腦網頁 Web）**：
   - **外出隨手記**：手機安裝 Android APK 原生 App，外出買菜、加油、用餐秒開秒記。
   - **月末大螢幕對帳**：電腦瀏覽器開啟網頁版，大螢幕檢視收支統計與一鍵匯出 Excel。
   - **資料 100% 即時互通**：所有終端皆連線至同一組 Supabase 雲端資料庫，手機記帳電腦即刻跳出。
2. **全新 4 大功能頁籤架構（職責分明好找）**：
   - **📝 明細**：近期收支清單、總覽五類智慧提醒底座與明細一體面板、即時搜尋、智慧店家膠囊快篩與悠遊卡餘額小工具。
   - **📊 統計**：四大財務 KPI、收支類別排行榜、動態彩色進度條與成員支出貢獻分佈。
   - **💳 帳單支付**：專屬管理中樞，集中「週期扣款與固定帳單 (含分期攤提)」、「信用卡與悠遊卡支付帳戶 (含對帳)」、「常用付款方式」以及「記帳分類」。
   - **⚙️ 家庭設定**：純粹專注於家庭成員名冊（身分認領/管理）、邀請家人與安全 PIN 碼、整本帳本全要素備份與系統版本日誌。
3. **一人一機身分架構 ＋ 五大獨立記帳分頁與轉帳手續費**：
   - 每位家庭成員各自使用自己的手機進入帳本，首頁清晰標記 `📱 我 (本機)`。
   - 記帳時預設自動帶入本人身分，亦可自由切換「付款人」指定由誰代表支付，並支援九款全站精選佈景主題（長按頂部明暗鈕隨時換色）。
   - **五大獨立分頁與手續費快選**：記帳彈窗拆分為「支出 / 收入 / 轉帳 / 撥款 / 記事」五大獨立分頁，轉帳手續費收合於金額右側並支援單行輸入與滑動快選；收支與記事支援附加 PDF 憑證檔案（電子稅單、保固書）。
4. **📝 家庭生活記事、六大記事協作看板與學校課表管家**：
   - 在記帳彈窗一鍵切換 `[ 📝 記事 ]`，記錄生活雜記、靈感、採買備忘或家庭待辦，自動以 $0 建立且 **100% 嚴格排除於財務收支統計**。
   - **🌟 六大記事協作看板**：貼上專屬標籤即刻喚醒互動看板——**`🧋 點餐開團`**（口味規格、主揪截止防呆、櫃檯大字看板、缺貨自動扣除結算金額）、**`🛒 賣場推車採買`**（支援 `[🏠 家中缺貨]` 自由勾選一鍵匯入推車）、**`📦 網購湊單與包裹代領`**（超商末三碼與貨到付款追蹤）、**`🏅 任務獎勵／家事懸賞`**（任務認領指派與一鍵分流核發孩子零用錢）、**`🗳️ 家庭民主投票`**（最高票拍板共識並可一鍵轉點餐開團）、**`📢 家庭留言板`**（指定對象點名簽收、重要紅標優先推播、直示已收到人數並留存歷史備份）。
   - **🎒 家庭學校與課後課表管家**：生活頁以資料夾頁籤整合待辦、統一時間軸行事曆與課表排程，支援各學制週課表、拍照拆解多人課表、一頁式課表海報、分角色接送推播與 LINE 明日上學快報。
   - **💬 待辦子項目留言與進行中常駐**：各細項支援點擊 `💬` 以藍色對話框留言討論（與點餐橘色規格清晰分流）；進行中開團與投票於首頁頂部「生活管家」動態高光喚醒並優先置頂。
   - 支援「⏰ 待辦提醒日期」、智慧民國年/相對日期自動感知、慢箋多期接力推進提醒，以及「🌐 全家 ⇄ 👤 個人專屬」提醒分流。
   - **綠色回報留言氣泡 ＋ 雙向連動膠囊**：辦妥或結算後自動建立雙向綁定膠囊（含 `💳 支出`、`🎁 零用錢轉入` 等），點擊一秒跳轉對應明細。
5. **🗓️ 週期扣款、固定帳單與信用卡分期付款追蹤（含未來 7 天滾動預告與平鋪時間軸）**：
   - **水電瓦斯固定帳單**：契合台灣各縣市台電、自來水、瓦斯之單雙月繳排程與待繳核對清單，到期一鍵確認入帳。
   - **未來 7 天滾動預告與平鋪時間軸**：首頁雙通知膠囊與帳單中心支援未來 7 天跨月扣款預告，徹底破除月末月初盲區，以「逾期 ➔ 今日 ➔ 明日 ➔ 未來 7 天」平鋪時間軸呈現。
   - **📦 信用卡分期付款追蹤**：支援 3~36 期與自訂期數，每期自動標記 `(第 X/Y 期)`，具備已繳視覺進度條，繳滿全額自動祝賀與除役。
6. **💳 ✕ 🚌 雙分頁整合卡片智慧對帳看板 ＋ 悠遊卡查帳整合 ＋ 通用動態加值**：
   - 整合對帳看板，頂部支援 `[ 💳 信用卡 ]`（依卡片結帳日）與 `[ 🚌 悠遊卡 ]`（自然月）雙模式即時無縫切換。
   - **悠遊卡查帳整合**：支援儲存完整卡號（嚴格上限 16 碼）；首頁小卡餘額右側善用天然留白提供微型末四碼複製標籤；對帳頁面提供完整卡號展示、一鍵複製與悠遊卡官網即時跳轉捷徑，零擁擠且查帳極致便利。
   - **通用動態出資加值**：悠遊卡加值出資來源全面動態化（現金、信用卡、銀行轉帳、悠遊付、街口等），支援記錄日常透過悠遊付 App 靠卡加值與指定銀行帳戶出資之金流。
   - **內部轉帳終點可視化**：轉帳與加值紀錄專屬呈現「📥 轉入目標卡片 (終點)」或「📥 轉入受款成員 (終點)」，底層依結構化帳戶 ID 綁定，備註與店家欄位 100% 自由填寫。
   - **自然月對帳嚴格排他校正**：重構儲值卡對帳演算法，徹底杜絕跨卡通配與重複列入，加值存入統計精確無誤。
7. **🛡️ 資料自主備份與「6 大全要素封存指標網格」**：
   - 2x3 雙排指標網格，即時呈現「📝 交易明細」、「👨‍👩‍👧 家庭成員」、「🏷️ 自訂分類」、「💳 支付卡片」、「🗓️ 週期/分期」、「📱 付款方式」共 6 大類完整筆數。
   - 備份檔案 100% 完整封存所有自訂客製化紀錄（含家庭課表），支援「🔄 安全合併」與「⚠️ 完全覆蓋」兩種模式；設定頁內建「🗑️ 交易回收桶」自動保留近 30 天誤刪明細與餘額一鍵還原；還原時自動對齊發票忽略名單、轉帳卡片連動、預算與載具規則，試算表報表同步補齊付款方式、卡片、發票與轉帳類型。
8. **完善的管理員權限與安全體系**：
   - **🔒 家庭門禁安全鎖（新成員加入通道管控）**：家庭設定新增門禁安全開關，上鎖時全面阻斷持邀請碼之新訪客加入並隱藏家庭名冊，有效防範邀請碼外流風險。
   - **4 位數安全 PIN 碼與隨機隔離防護**：新建公帳主動產生獨立隨機安全碼並加密保管，舊帳本沿用預設碼主動亮燈提醒更換，搭配連續猜測鎖定機制；新裝置認領管理員身分時須驗證此碼，防止他人冒充奪權。
   - **最後一位管理員防呆保護**：系統強制每本公帳至少保留一位管理員，禁止自己降級自己，亦無法將最後一位管理員降級。
   - **PIN 碼緊急救援恢復**：若在其他裝置遺失管理員權限，一般成員可憑 4 位數 PIN 碼一鍵即時升級/恢復為管理員。
   - **角色預覽模式（Preview Mode）**：管理員可一鍵切換至一般成員視角進行權限測試，頂部常駐提示橫幅且可一鍵安全退出。
9. **靈活的邀請碼與門牌機制**：
   - 帳本底層綁定全球唯一永久 ID（`ledger_id`），邀請碼為尋路門牌。
   - 支援「自訂邀請碼（如 `SWEETHOME`）」與「重新產生隨機邀請碼（舊碼自動作廢）」。
   - **資料庫級唯一性防撞**：全系統同一時間一組代碼只對應唯一帳本，絕不打架混淆。
   - 支援複製專屬邀請連結（含網址參數），LINE 傳送給家人點開即可自動帶入加入。
10. **OTA 無感熱更新（EAS Update）與版本資訊卡**：
    - 手機安裝一次 APK，日後前端介面更新**無需重新下載安裝 APK**，打開 App 自動在背景抓取最新介面。
    - 家庭分頁底部提供「應用程式版本資訊」卡片，清楚顯示版本號、Update ID、更新發布時間，並提供【🔄 檢查並載入最新版本】手動更新鈕。
11. **離線優先（Local-First）與 Android 50MB 儲存擴容**：
    - 無網路或賣場地下室仍可流暢記帳，連網後自動補推同步。
    - 採用當月快照與分批無感加載技術，累積數萬筆資料依然秒開；Android 新版安裝包原生擴容本機儲存至 50 MB，搭配小豬小屋品牌啟動動畫、資料自動瘦身與清除本機快取釋放舊帳本暫存，並支援於系統維護切換自建雲端且維持雙端資料獨立隔離。
12. **🤖 Supabase 永不休眠保活 ＋ LINE 個人與家庭群組雙軌收支日報**：
    - 透過 GitHub Actions 每天定時對 Supabase 進行外部 API 存取打卡與統一發票獎號同步，重設 7 天休眠計時器，徹底杜絕免費版資料庫被暫停的風險。
    - 每天 21:18 定時運算當日收支、信用卡繳款倒數與待辦提醒，支援成員一鍵綁定個人專屬日報（多帳簿自動合併滑動不洗版）或家庭群組／多人聊天室公開播報，嚴格守護隱私。
13. **📱 成員連線裝置感知與設備管理（Phase 1）**：
    - **成員裝置感應**：家庭成員名冊卡片新增「📱 X 台裝置」徽章，直觀掌握每位家庭成員目前有多少台手機/電腦在線使用。
    - **連線設備清單**：點擊成員開啟設定彈窗，新增「📱 連線中的裝置清單」，清楚列出該成員綁定的所有設備名稱（iPhone、Pixel、Chrome 等）、平台圖示、App 版本與最後活動時間，並明確標記「本機裝置」。
    - **安全解除與舊設備踢除**：本人或帳本管理員可隨時一鍵解除遺失或除役的舊手機，雲端與本機即時雙向同步。
14. **🔐 Google 帳號一鍵綁定與身分電子鎖（Phase 2）**：
    - **可選安全升級（Opt-in Google Auth）**：於家庭設定專區提供一鍵綁定 Google 帳號，為個人家庭稱謂加裝電子鎖。
    - **身分防冒用與防奪取保護（Identity Lock）**：綁定後名冊顯示「🔒 已保護」徽章；未獲該 Google 授權之裝置全面禁止竄改稱謂或冒名認領。
    - **各帳本稱謂 100% 獨立保有**：Google 帳號僅作為全域通行證與身分鎖，各公帳稱謂（如公帳叫「智爸」、私帳叫「阿智」）完全各自獨立，絕不強制統一稱謂。
    - **換手機/重新安裝無縫認領（身分恢復）**：支援「以 Google 帳號認領 / 恢復舊身分」，換新設備時透過線上 Google 驗證或 6 位數認領碼，一秒找回專屬身分與管理權限。
    - **長輩小孩訪客模式零摩擦**：未綁定 Google 的成員維持訪客模式無感使用，日常記帳、分帳與公帳運作完全不受任何影響。
    - **零新增原生模組（100% EAS OTA 相容）**：採用純 Web/深層連結相容架構，雲端熱更新即刻生效，無需重新下載安裝 APK。
15. **📷 統一發票雙 QR Code 智慧對焦掃描 ＋ 自動對獎中心 ＋ 一鍵兌領入帳**：
    - **發票雙條碼鏡頭即時並排對焦**：獨創左右雙條碼並排對焦輔助框，鏡頭對準電子發票左右雙 QR Code，單畫面秒速辨識號碼、金額、消費日期、店家統編與購物明細。
    - **大賣場長明細雙條碼無縫合體**：好市多、全聯等長明細發票，自動連續捕捉左右碼溢位明細並智慧融合成單筆記錄，附帶 2 秒容錯自動完成機制，絕不卡住操作。
    - **雲端發票相簿截圖解析**：支援從手機相簿直接挑選載具或發票截圖自動解析，完美解決雲端發票無實體紙本之記錄痛點。
    - **百大連鎖統編自動辨識店家與分類**：內建全聯、好市多、家樂福、四大超商、中油等百大統編庫，掃碼自動帶入店家名稱與記帳分類；並具備巷口小店統編記憶學習機制。
    - **台灣統一發票記錄與極速自動對獎**：支援記帳時記錄發票號碼（AB-12345678）與電子發票 QR Code 77 碼貼上解析（自動帶入號碼、消費日與金額），依消費日期自動歸類雙月期別。
    - **實時開獎比對與明細中獎徽章**：內建最新官方開獎號碼庫，明細卡片即時亮起「🎉 中獎 NT$ 200 (六獎)」或「待開獎」徽章，中獎一目了然。
    - **發票對獎中心與一鍵兌領入帳**：明細篩選列提供專屬「發票對獎中心」入口（有中獎時亮金色提醒），支援查看各期官方獎號，並提供「一鍵兌領入帳」自動產生收入平帳並歸屬原記帳人。
    - **紙本／雲端發票七日自動補齊與待核對工作台**：掃描或匯入發票可即時補入七日內舊帳並保留原始手寫備忘，提供近 14 天全家待核對與疑似重複整理工作台（跨裝置同步忽略清單），並支援個人與全家共用手機條碼雲端同步及自動分流。
16. **🎯 雙視角預算控管與即時 WebSocket 雲端同步（家庭公帳 ＋ 個人額度）**：
    - **公帳月度總預算與警戒門檻**：支援設定家庭月度公帳預算、80% 警戒超支門檻與分類預算，以動態彩色進度條與百分比即時警示。
    - **權限防護隔離**：公帳預算僅帳本管理員有權新增與修改，一般成員提供唯讀瀏覽模式與提示徽章。
    - **成員個人開銷額度自主掌控**：每位成員可於自己手機上設定專屬個人開銷額度，管理員亦可協助輔助配置，各成員額度互不干涉、兼顧自主與隱私。
    - **WebSocket 跨裝置秒級推播**：`ledger_budgets` 資料表全面納入 Supabase Realtime WebSocket 監聽，一人調整額度，全家裝置秒級無感連動更新。
17. **💎 四大資產、信用卡待繳負債與財務淨值看板（個人淨值 vs. 家庭淨值）**：
    - **四大資產型態全要素整合**：統整銀行帳戶、現金皮夾、儲值票證（悠遊卡/一卡通）與信用卡待繳負債，動態算出即時財務淨值；點擊四大分類方塊智慧連動對帳、互轉或專屬管理，點選單張卡片直達對帳並自動捲動置中。
    - **智慧連動成員篩選**：預設精確呈現本機成員個人的資產、信用卡待繳與「個人財務淨值」；切換至「全部成員」才統整全家所有帳戶展示「家庭財務淨值」。
    - **折疊式預覽明細清單**：點擊一鍵展開完整帳戶清單，支援快速對齊各大資產類別餘額與待繳金額。
18. **🔐 Face ID / 指紋辨識生物辨識財務隱私防護鎖 ＋ 淨值星號遮罩**：
    - **原生生物辨識整合**：深度整合 `expo-local-authentication`，支援 iOS Face ID / Touch ID 與 Android 指紋辨識 / 人臉解鎖。
    - **資產淨值隱私小眼睛**：首頁資產淨值看板與帳戶金額預設啟用星號遮罩 (`NT$ ••••••`)；點擊眼睛圖示透過 Face ID / 指紋輕觸驗證，即刻解除遮罩淡入真實金額。
    - **App 啟動與喚醒安全鎖**：可自訂啟用全域 App 防護鎖，冷啟動或自背景返回 App 時強制驗證生物辨識或輸入 4 碼 PIN 碼解鎖，徹底守護家庭帳本私密性。
19. **📌 生活記事與待辦到期智慧推播雙軌系統（本機通知 ＋ LINE 日報連動）**：
    - **本機智慧推播提醒**：支援已設定提醒日期之生活記事（如採買清單、學校聯絡、拜拜祭祀、重要備忘）於當天上午 09:00 本機推送通知（`expo-notifications`）。
    - **辦妥即時註銷排程**：記事在 App 內被勾選辦妥完成時，自動即時取消本機通知排程，精準不打擾。
    - **每日 LINE 收支日報雙向連動**：每日 21:18 LINE 收支日報同步彙整今日待辦、已逾期天數標記與未來 3 天預告，依個人與群組雙軌隱私分流守護提醒。
20. **💳 信用卡帳單出帳與繳款雙軌智慧提醒（精準提示待繳金額）**：
    - **出帳日與繳款日前智慧提醒**：支援出帳日隔天與繳款到期日前自訂早晨鐘點（預設 07:30）推播提醒，支援自訂每月繳款截止日與同銀行卡片合併提醒。
    - **每日 LINE 收支日報連動**：帳單出帳或接近繳款日（含當天截止）之卡片，於 LINE 收支日報自動亮起醒目標籤與待繳金額提醒。
21. **🔒 Google Gemini OCR 雲端金鑰安全封存 ＋ 雙向無縫備援**：
    - **雲端安全封存（Zero-Exposure）**：建立 Supabase Edge Function (`gemini-ocr`)，將 Google Gemini API 金鑰完全封存於雲端後台，App 客戶端零暴露。
    - **AI 智慧結構化發票與收據解析**：支援非標準電子發票、傳統長條收據與手寫明細拍照，透過 Gemini 多模態 AI 智慧抽取消費日期、金額、店家與品項明細。
    - **前端 Direct API 雙向無縫備援**：當 Edge Function 離線或未部署時，系統自動無感切換至本機 Direct API 備援，維持 100% 可用性。
22. **⚡ 手機桌面 Quick Actions 快捷直達 ＋ Deep Linking 自訂協議**：
    - **桌面長按捷徑直達（Quick Actions）**：支援手機桌面長按 App 圖示，直接彈出系統精選「💸 記支出」、「✅ 待辦清單（3D 黏土圖示）」、「📝 隨手記事」、「📷 掃描發票」4 大高頻捷徑選單，一秒直達對應頁面。
    - **相機掃描直通**：選擇「掃描發票 / 收據」捷徑自動直達發票掃描器，相機即刻開啟並自動對焦辨識。
    - **自訂 URL Scheme 外部連動**：支援 `familyledger://quick-action?mode=expense|todo|memo|scan|income` 自訂協定，可串接 iOS 捷徑、Siri 語音或外部呼叫。
    - **隱私鎖安全佇列**：若已啟用生物辨識防護鎖，長按捷徑進入時先通過生物辨識驗證，通過後自動流暢執行所選動作，兼顧隱私與效率。
23. **🛡️ 防禦型原生模組相容架構 ＋ 全域根層安全邊界 (Root Error Boundary)**：
    - **原生模組安全載入機制**：全面改用動態探測載入（`requireOptionalNativeModule`），在尚未重新編譯 APK 之舊用戶端自動平滑降級為 PIN 碼模式，徹底杜絕 OTA 黑屏現象。
    - **全域根層安全邊界**：於應用程式最外層掛載 `<RootErrorBoundary>`，攔截任何未預期例外執行緒，呈現友善提示與一鍵恢復按鈕，維持全 App 堅如磐石的穩定度。
24. **📱 原生 Android 桌面小工具 (Home Screen AppWidgets) 與快捷直達**：
    - **2x2 3D 黏土極速捷徑 (QuickActionsWidget)**：全面升級 32dp 立體 3D 黏土圖標（「💸 記支出、📷 掃發票、💰 記收入、📝 記事待辦」），桌面 0 毫秒極速直達對應表單。
    - **3x2 今日生活看板（待辦｜行程）、3x2 學生上學小管家與 4x1 手機條碼小工具**：生活看板支援頂部「📋 待辦｜📅 行程」雙分頁秒切（優先置頂未簽收重要家庭留言）；新增學生上學小管家一屏整合必帶服裝、放學接送、爸媽留言、悠遊卡餘額、記支出與一頁課表；並提供高大比例手機條碼快切小工具。
    - **自適應雙層佈局與智慧清洗**：自動清洗 Markdown 待辦標記保留內文，自帶右上角「🔄」手動刷新與 Home 鍵秒級廣播重繪。
25. **🔔 跨裝置即時推播與桌面小工具背景靜默喚醒同步 (Silent Push)**：
    - **推播分發引擎 (`pushDispatcher`)**：家人新增、辦妥、修改或刪除待辦時，自動過濾本機發送者，向同公帳其他家人手機發送通知。
    - **靜默背景喚醒 (`_contentAvailable: true`)**：推播在背景喚醒手機作業系統 1 秒鐘，自動執行快照同步並即時刷新桌面小工具，跨裝置零時差。
26. **🛡️ 企業級零金鑰架構 (Zero-Token Architecture) 與安全預存程序**：
    - **徹底移除 service_role 權杖**：前端客戶端代碼與環境變數不再包含任何最高服務權杖與混淆碼，達成零信任 (Zero Trust) 安全防衛。
    - **PostgreSQL 核心預存程序 (SECURITY DEFINER RPC)**：明細、卡片餘額、分類、週期規則與 LINE 訂閱設定全線改採資料庫內部預存程序安全穿透 RLS，兼顧極致安全與穩定可用。
27. **⚡ 主頁下拉刷新極速並行化管線 (RTT < 300ms)**：
    - 打破 15 次循序排隊網路請求，將帳本主檔、分類、成員名冊、付款卡片、交易明細等 9 大核心查詢全面打包為 `Promise.all` 單一並發管線，下拉轉圈耗時自 15 秒驟降至 0.8 秒以內。
28. **🛡️ 管理員生物辨識提權與零信任身分防護**：
    - 管理員日常提權支援原生指紋 / Face ID / 系統鎖屏碼秒開，10 分鐘無操作自動逾期退回日常模式，杜絕全公帳共用密碼。
    - 拔除退回名冊首位安全漏洞，未認領身分嚴格以訪客模式安全瀏覽；新成員邀請加入全面採主管理員審核指派制。
29. **⚡ 毫秒級游標式分頁 (Keyset Pagination)**：
    - 重構 25,000+ 筆海量歷史明細同步為毫秒級游標式分頁 (`WHERE transacted_at <= cursor`)，12 秒無感全量同步 25,980 筆紀錄，零逾時、零中斷。
30. **🧪 全自動化三層測試金字塔 (Testing Pyramid & CI/CD Pipeline)**：
    - **第一層 核心邏輯單元測試 (Jest)**：41 個核心測試套件（含 627 項單元測試）與主題配色測試套件覆蓋發票 QR Code 解析、防重複記帳演算法、信用卡週期與帳本餘額計算、LINE 雙軌路由隱私分流、安全碼雜湊、本機快取瘦身與快捷捷徑解析。
    - **第二層 資料庫預存程序安全整合測試 (Supabase RPC)**：4 題關鍵安全測試驗證 Zero-Token 架構下的帳本資料隔離、未登入提權防護與邀請碼安全機制。
    - **第三層 網頁端端到端測試 (Playwright E2E & Web Bundle)**：Playwright 跨瀏覽器自動化測試模擬記帳與生活待辦流暢度，秒級通過；自動驗證靜態 Web Bundle 打包產物完整性。
    - **行動端真機走查與 GitHub Actions CI**：提供 Maestro 黑盒自動化 YAML 腳本與 Firebase Test Lab 雲端真機測試指令，搭配 GitHub Actions CI 全自動品質守門。

---

## 📋 歷次功能演進與重大更新記錄 (Changelog)

> 📦 自 `v1.0.0` 至 `v1.0.21` 之完整歷史逐版紀錄已封存於 [CHANGELOG_V1.0.md](./CHANGELOG_V1.0.md)。

### 🚀 v1.1.0 (當前最新版本: v1.1.0.10 / Android versionCode 20)
* **💖 全新升級「甜心小管家」品牌與主圖示**：換上溫暖領結小豬草地新圖示，首頁與開機畫面同步換上全新暖心標語。
* **📋 3×2 桌面看板升級「待辦｜行程」雙分頁**：免開 App 一鍵切換待辦與今明行程，未簽收重要家庭留言優先置頂不漏看。
* **🎓 新增 3×2「學生上學小管家」桌面小工具**：依課表自動切換「今日上學／今日排程」，點中間直達該成員行事曆，悠遊卡與記支出同步鎖定當前切換成員。
* **📚 封存 v1.0 完整歷程並全面更新官方手冊**：精簡更新紀錄更清爽好讀，同步升級安裝包、產品型錄與 LINE 日報名稱。
* **📝 記事卡片與留言體驗升級**：精簡卡統一標示發起人並以鎖頭區分個人私密記事，待辦清單中的家庭留言網址也可直接點擊開啟。
* **🔔 即時泡泡與背景推播修復**：修正家庭留言等六大互動看板泡泡標題顯示，並補齊手機背景推播的高優先懸浮彈窗設定，重要通知不漏接。
* **🗓️ 行事曆卡片攜帶物品排版優化**：各排程專屬的必帶物品改直接顯示在該行程下方並加上背包圖示，不再孤立於卡片頂部，看行程更一目了然。
* **⚡ 桌面小工具快啟秒開體驗**：點選任一桌面小工具捷徑（含掃描發票相機）略過開機動畫秒進功能，按手機返回鍵一次即直返桌面、點關閉則留 App 內繼續使用。
* **🧭 底部導覽列與浮動記帳按鈕排版優化**：收緊底部多餘留白讓底色自然延伸到底，並讓浮動「＋」按鈕穩穩懸浮於導覽列上方，不再遮擋設定圖示。
* **📋 明細頁「記事」分頁排版優化**：一般記事改為清爽的單層獨立卡片並保留日期標題，「進行中協作」超過兩筆時也可一鍵收合與展開，瀏覽記事更俐落。
* **⏱️ 一頁課表即時行程高亮**：依目前時間自動框出進行中與下課後的下一堂課程或行程，支援一鍵切換開關，進入純淨截圖模式會自動隱藏標記。
* **📌 明細頁「全部」分頁記事可直接原地展開處理**：點擊精簡記事不再直接跳進編輯畫面，可原地展開勾選清單、投票、回覆、確認收到或一鍵辦妥，想修改內容再按編輯即可。

---

### 📦 v1.0.0 ~ v1.0.21 (v1.0 系列里程碑回顧 · 詳見 [CHANGELOG_V1.0.md](./CHANGELOG_V1.0.md))
* **👥 多人即時協同與零用錢雙向平衡**：一人一機雲端秒同步、離線隨手記帳，並支援雙向零用錢與公私分明管理。
* **💎 四大資產淨值與雙軌智慧對帳**：統整銀行、現金、悠遊卡與信用卡待繳淨值，支援結帳日對帳、同銀行歸戶與小眼睛遮罩。
* **🧾 雙碼發票掃描、雲端匯入與對獎中心**：支援雙條碼掃描、財政部 CSV 匯入、七日舊帳補齊、全家手機條碼與一鍵兌領。
* **🌟 六大生活協作看板與智慧接力待辦**：涵蓋點餐開團、賣場採買、網購包裹、任務獎勵、家庭投票與家庭留言指定簽收。
* **🎒 家庭學校與課後課表管家**：支援各學制週課表、拍照拆解多人課表、一頁式課表海報、分角色接送推播與 LINE 快報。
* **🗓️ 週期固定帳單與分期進度追蹤**：涵蓋水電瓦斯單雙月繳、未來 7 天滾動時間軸、信用卡 3~36 期分期與電子帳單保管。
* **🎨 全站九款精選佈景與長輩大字縮放**：提供九款質感淺深護眼主題、四檔字級縮放、全站滑動箭頭與原生安全區避讓。
* **📱 桌面小工具、長按捷徑與雙軌推播**：支援 2×2 捷徑、3×2 看板、4×1 條碼、遠端推播與 LINE 雙軌日報。
* **🛡️ 零信任安全、交易回收桶與全要素備份**：支援指紋臉部解鎖、Google 身分鎖、30 天誤刪還原、自建雲端切換與全備份。
* **🎮 官方示範體驗家庭與 12 大新手任務**：免登入即可試玩完整財務、發票、六大看板、雙學制課表與回收桶探索任務。

---

## 📁 專案檔案結構

```text
family-ledger/
├── App.tsx                       # 根元件 (全域 RootErrorBoundary、隱私鎖 AppLockOverlay、4大導航分頁與 Deep Link 導流)
├── app.json                      # Expo 與 Android 原生配置 (套件名稱、圖示、原生外掛、版本 v1.1.0 / versionCode 20)
├── eas.json                      # Expo EAS Build 雲端打包與 EAS Update 頻道設定
├── google-services.json          # Google Firebase 官方原生推播設定檔 (FCM V1 跨裝置通知與桌面喚醒)
├── package.json                  # 專案相依性與 npm 快速建置/測試/推播腳本 (v1.1.0)
├── playwright.config.ts          # Playwright Web E2E 測試配置檔
├── plugins/
│   ├── withAndroidWidgets.js     # Expo Config Plugin：Android 4 大桌面小工具 (2x2 捷徑 / 3x2 生活看板 / 3x2 學生小管家 / 4x1 條碼) 原生注入插件
│   └── withAsyncStorageSize.js   # Expo Config Plugin：Android AsyncStorage 底層 SQLite 儲存容量擴容至 50 MB
├── supabase_schema.sql           # Supabase PostgreSQL 總綱腳本 (全量資料表、RLS、SECURITY DEFINER RPC 與履歷)
├── supabase/
│   ├── migrations/               # 歷次資料庫漸進遷移腳本 (含防分身通行證、LINE 雙軌訂閱與 Phase 1~11 私有安全碼雜湊隔離、防猜鎖定與邀請碼效期上限)
│   │   ├── 20261120_auth_session_links_and_member_dedup.sql
│   │   ├── 20261122_add_payment_accounts_payment_due_day.sql
│   │   └── 20261123_add_line_subscriptions.sql
│   ├── functions/
│   │   ├── gemini-ocr/           # Edge Function：Gemini API 金鑰雲端安全封存與發票辨識代理
│   │   └── line-webhook/         # Edge Function：零外部依賴 LINE Webhook (個人 BIND-／群組與多人聊天室 GRP- 綁定與口令)
│   └── tests/
│       └── rpc-security.test.mjs # Phase 1.5 Supabase RPC 預存程序安全穿透與資料隔離測試
├── e2e/
│   ├── web/
│   │   └── app-flows.spec.ts     # Phase 2 Playwright 網頁 E2E 整合測試 (記帳/待辦全流程)
│   └── mobile/
│       └── accounting-flow.yaml  # Phase 3 Maestro 原生行動端黑盒自動化測試腳本
├── src/
│   ├── types/
│   │   ├── database.ts           # TypeScript 資料庫與核心實體型別定義 (含 payment_due_day 與 memo)
│   │   └── index.ts              # 通用介面與篩選器型別定義
│   ├── constants/
│   │   ├── ledgerDefaults.ts     # 預設分類圖示、示範資料與系統預設常數
│   │   ├── sweethomeDemo.ts      # SWEETHOME 示範體驗帳本唯讀母本常數與 12 大新手任務引導定義
│   │   └── version.ts            # 應用程式版本常數與精簡更新歷程 (Changelog)
│   ├── context/
│   │   ├── LedgerContext.tsx     # 全域帳本狀態中樞 (整合 5 大領域 Hooks 與即時 WebSocket 同步)
│   │   └── PrivacyContext.tsx    # 財務隱私遮罩 (小眼睛) 與生物辨識防護鎖狀態管理
│   ├── hooks/
│   │   ├── useDeviceAuth.ts      # 設備身分識別、Google 帳號綁定鎖、連線設備感知管理 Hook
│   │   ├── useLedgerBackup.ts    # 6 大全要素備份匯出、JSON 解析、安全合併與覆蓋還原 Hook
│   │   ├── useLedgerBudget.ts    # 公帳總預算、警戒門檻、個人開銷額度與 WebSocket 即時同步 Hook
│   │   ├── usePaymentAccounts.ts # 銀行帳戶、悠遊卡、信用卡待繳負債與財務淨值試算 Hook
│   │   └── useRecurringRules.ts  # 週期扣款、固定帳單排程、信用卡分期進度追蹤 Hook
│   ├── lib/
│   │   ├── __tests__/            # Phase 1 Jest 核心單元測試套件 (41 套件 / 627 項測試全數通過)
│   │   │   ├── lineReportRouting.test.ts    # LINE 雙軌綁定碼、群組/個人隱私分流、安靜日與 Carousel 合併測試
│   │   │   ├── billingNotifications.test.ts # 信用卡自訂截止日、同銀行共用與記事預告排程測試
│   │   │   ├── bankIssuer.test.ts           # 發卡機構辨識與跨裝置未升級欄位保護測試
│   │   │   ├── groupOrder.test.ts           # 六大記事協作看板解析與金額彙總測試
│   │   │   ├── quickActions.test.ts         # 桌面長按 4 大捷徑與 Deep Link 解析測試
│   │   │   ├── memberDedup.test.ts          # 家庭成員名冊防重複分身測試
│   │   │   ├── invoice.test.ts              # 發票雙碼 QR Code 解析與 77 碼格式驗證測試
│   │   │   ├── lottery.test.ts              # 官方發票開獎期別與中獎比對測試
│   │   │   ├── recurring.test.ts            # 週期帳單固定扣款與防呆邊界測試
│   │   │   ├── memo.test.ts                 # 記事標籤、超連結與慢箋接力排程測試
│   │   │   ├── widgetSync.test.ts           # 桌面小工具 SQLite 快照清洗與待辦提取測試
│   │   │   └── lunar.test.ts                # 農曆與台灣節慶祭祀運算測試
│   │   ├── supabase.ts           # Supabase 連線客戶端 (Zero-Token 零金鑰前端架構)
│   │   ├── lineNotifications.ts  # LINE 雙軌綁定驗證碼、訂閱偏好 RPC 串接與隱私過濾核心
│   │   ├── billingNotifications.ts # 統一早晨鐘點、信用卡雙開關同銀行提醒與記事接力排程引擎
│   │   ├── bankIssuer.ts         # 台灣主流發卡銀行字典、同銀行多卡歸戶與繳款日補齊邏輯
│   │   ├── pushDispatcher.ts     # 遠端 Expo / FCM 原生推播與背景靜默喚醒分發引擎
│   │   ├── groupOrder.ts         # 六大生活記事協作看板 (點餐/採買/包裹/獎勵/投票/留言) 解析引擎
│   │   ├── statementPassbook.ts  # 信用卡歷期帳單存摺與對帳期別計算
│   │   ├── biometrics.ts         # 原生生物辨識 (Face ID / 指紋) 安全探測與優雅降級
│   │   ├── quickActions.ts       # 手機桌面長按 4 大 Quick Actions 捷徑與 Deep Linking 處理
│   │   ├── widgetSync.ts         # 桌面小工具本機快照寫入與資料清洗中樞
│   │   ├── geminiInvoice.ts      # Gemini 多模態發票收據結構化辨識與 Edge Function 整合
│   │   ├── memo.ts               # 記事標籤解析、子項目留言、接力推進與超連結轉換
│   │   ├── payment.ts            # 支付工具、帳單週期、分期試算與自然月對帳演算法
│   │   ├── invoice.ts            # 統一發票 QR Code 解析、77 碼條碼格式驗證與品項抽取
│   │   ├── lottery.ts            # 官方中獎號碼庫、期別計算與全自動比對兌獎規則
│   │   ├── carrierRules.ts       # 網購會員載具卡與條碼歸戶記憶規則
│   │   ├── cloudInvoiceSync.ts   # 財政部發票 Email CSV 原生解析匯入與自動去重
│   │   ├── dateParser.ts         # 智慧民國年與口語相對日期自然語意解析
│   │   ├── offlineQueue.ts       # 離線優先 (Local-First) 離線寫入佇列與背景自動重試同步
│   │   ├── cloudLedgerService.ts # 雲端多帳本清單、切換、建立與用量監控
│   │   ├── demoAnalytics.ts      # 示範帳本獨立訪客統計與白名單過濾
│   │   ├── ledgerUtils.ts        # 帳本金額試算、出資歸屬純函式工具庫
│   │   ├── backup.ts & fileExport.ts & attachmentExport.ts # 全要素匯出、檔案分享與附件打包
│   │   ├── device.ts / lunar.ts / icons.ts / alert.ts / uuid.ts # 裝置、農曆與跨平台輔助工具
│   ├── screens/
│   │   ├── TransactionsScreen.tsx   # 📝 明細頁籤：收支流水帳、即時搜尋、店家膠囊快篩、待辦提示
│   │   ├── AnalyticsScreen.tsx      # 📊 統計頁籤：四大 KPI、分類收支排行、走勢圖表、成員出資佔比
│   │   ├── BillsScreen.tsx          # 💳 帳單支付頁籤：週期帳單、卡片對帳、常用付款方式、記帳分類
│   │   └── FamilySettingsScreen.tsx # ⚙️ 家庭設定頁籤：分組目錄主頁（成員名冊、帳本安全、通知與 LINE、個人裝置、備份與系統）
│   ├── components/
│   │   ├── BudgetHeroWidget.tsx     # 首頁雙視角預算儀表板 (公帳總預算 / 個人額度進度條)
│   │   ├── BudgetManageModal.tsx    # 預算控管彈窗 (月度預算、警戒門檻、個人額度配置)
│   │   ├── NetWorthWidget.tsx       # 首頁財務淨值看板 (四大資產型態、小眼睛星號遮罩)
│   │   ├── AppLockOverlay.tsx       # App 啟動與喚醒全域安全鎖遮罩 (生物辨識 / PIN 碼解鎖)
│   │   ├── TrendChartsWidget.tsx    # 財務收支走勢圖與分類佔比圓餅圖
│   │   ├── InvoiceScannerModal.tsx  # 發票雙 QR Code 鏡頭對焦掃描與相簿截圖解析彈窗
│   │   ├── InvoiceLotteryModal.tsx  # 官方發票對獎中心與一鍵兌領入帳彈窗
│   │   ├── CloudInvoiceSyncModal.tsx# 財政部發票 Email CSV 匯入與對帳同步彈窗
│   │   ├── MemoTodoModal.tsx        # 生活備忘與待辦總覽彈窗 (5大分頁、倒數天數、打勾辦妥)
│   │   ├── MemoCompletionModal.tsx  # 待辦辦妥確認彈窗 (辦妥人、補充留言、連動支出與防退回)
│   │   ├── CreditCardReconciliationModal.tsx # 雙分頁智慧對帳看板 (信用卡歷期帳單 vs 悠遊卡自然月)
│   │   ├── StoredValueWidget.tsx    # 悠遊卡/儲值卡即時餘額與通用動態加值小工具
│   │   ├── LiveToastBanner.tsx      # 跨裝置即時動態感知泡泡通知
│   │   ├── DemoQuestBanner.tsx      # SWEETHOME 示範體驗 12 大新手任務引導橫幅
│   │   ├── ProductGuideModal.tsx & ChangelogModal.tsx # 產品指南與更新日誌彈窗
│   │   ├── settings/                # 家庭設定專屬設定視窗群 (邀請門禁、手機推播、LINE 日報、隱私鎖、字型、小工具、備份、系統維護)
│   │   └── modals/                  # 專屬功能彈窗群 (成員管理、PIN碼、備份匯出、換帳本、點餐投票補助彈窗等)
│   └── theme/
│       ├── ThemeContext.tsx         # 全域深色/淺色主題管理 Context
│       ├── FontSizeContext.tsx      # 全域四檔字級 (含特大長輩模式) 與系統字體縮放管理
│       └── colors.ts                # 支援九款精選佈景主題與深淺護眼配色變數
├── .github/
│   └── workflows/
│       ├── automated-tests.yml          # CI/CD：TypeScript 型別 + Lint + Jest + RPC + Playwright 測試
│       └── daily-report-keepalive.yml   # GitHub Actions 每日 21:18 定時防休眠、開獎同步與雙軌日報排程
├── scripts/
│   ├── daily-report.mjs             # 雙軌隱私分流每日收支日報、Flex Carousel 合併與 Supabase 保活腳本
│   ├── eas-update.mjs               # 自動帶入版號與 Commit 註記的 EAS Update OTA 推播腳本
│   ├── sync-lottery.mjs             # 財政部官方統一發票開獎號碼自動抓取同步腳本
│   ├── generate_todo_clay_icon.mjs  # 純演算法 3D 黏土風「待辦清單」桌面捷徑與小工具圖示產生器
│   ├── test-database-rpc.mjs        # Supabase RPC 安全性測試啟動腳本
│   ├── serve-web.mjs & test-web-build.mjs # Web 打包完整性檢查與 E2E 測試伺服器
│   └── run-maestro.sh & run-firebase-test-lab.sh # 行動端與 Firebase Test Lab 真機測試腳本
├── public/                          # 靜態發佈資源 (manual.html 使用手冊、product_brochure.html 產品型錄等)
└── assets/                          # App 圖標、啟動畫面與 3D 黏土風格資源
    ├── shortcuts/                   # 桌面長按 4 大捷徑高解析原生圖示 (含 shortcut_todo.png)
    └── widgets/                     # Android 桌面小工具原生視覺資源
```

---

## ☁️ 連接至真實 Supabase 雲端資料庫（選用）

本系統預設自帶**本地示範與離線快取模式**，即使不連接雲端亦可立即點擊操作體驗。若要啟用真正的雲端多人同步：

1. 前往 [Supabase 官網](https://supabase.com) 註冊並免費建立一個專案。
2. 在 Supabase 後台左側點擊 **SQL Editor**，將本專案目錄下的 `supabase_schema.sql` 內容複製貼上並執行（一鍵自動建立所有資料表、RLS 安全機制、RPC 儲存程序與預設分類）。
3. 前往專案 **Settings -> API** 複製 `Project URL` 與 `anon public key`。
4. 在本專案根目錄建立 `.env` 檔案（或直接修改 `src/lib/supabase.ts`）：
   ```env
   EXPO_PUBLIC_SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
   EXPO_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_xxxxxxxxxxxxxxxxxxxxxxxx
   ```
5. 重新啟動 App 或重新整理網頁，頂部的狀態徽章將立即轉為 **🟢 雲端已同步**！

---

## 🤖 LINE 機器人每日收支日報（個人＋家庭群組雙軌）＆ Supabase 永不休眠指南

系統內建全自動化 **GitHub Actions 雲端守護排程**，每天台灣時間 **21:18 (UTC 13:18)** 自動執行（並具備跨午夜佇列延遲自動回推昨日統計防呆），實現兩大核心能力：
1. **Supabase 永不休眠（Keep-Alive）**：每日進行真實 API 存取並同步統一發票最新獎號，徹底杜絕免費版資料庫因閒置被暫停。
2. **個人自主訂閱 ＋ 家庭群組／多人聊天室雙軌日報**：
   - **👤 個人專屬日報**：家人在 App「🔔 通知與日報 ➜ 💚 LINE 每日收支日報」一鍵綁定個人 LINE，自由開關通知、開啟 **🌙 安靜日免打擾**、並勾選名下要收的帳簿（自動排除 `SWEETHOME` 示範帳本）。**多本帳簿自動以 Flex Carousel 左右滑動卡片合併為單次推播**（每人每天最多只耗 1 則免費額度），且個人卡與個人待辦嚴格過濾不外洩。
   - **🏠 家庭群組／多人聊天室公開播報**：帳本管理員將機器人拉入 LINE 正式群組或多人聊天室並貼上群組綁定碼（`GRP-XXXXXX`），即可每晚播報全家公帳收支與 `[全家]` 待辦，系統強制隱藏所有 `personal` 個人私密備忘與私卡。

### 📋 雙軌串接與上線 5 步驟

#### 步驟 1：建立 LINE 官方帳號並調整 2 項關鍵設定
1. 前往 [LINE Developers Console](https://developers.line.biz/) 建立官方帳號與 Messaging API 頻道，記錄下兩把位置不同的金鑰：
   * **`Channel secret`**：位於 **Basic settings** 分頁（32 碼字串，用於 Webhook 防偽驗章）。
   * **`Channel access token`**：位於 **Messaging API** 分頁最下方按 **Issue** 產生（長版金鑰，用於發送與回覆日報）。
2. 在 **Messaging API** 分頁右側點擊 **Edit** 進入 **LINE Official Account Manager（回應設定）**：
   * **Auto-reply messages（自動回應訊息）**：務必設為 **Disabled（停用）**，避免家人傳送綁定碼時系統誤回罐頭拒絕訊息。
   * **Allow bot to join group chats（允許加入群組／多人聊天室）**：務必設為 **Enabled（開啟）**。

#### 步驟 2：執行資料庫遷移
在 Supabase Dashboard ➜ **SQL Editor** 執行最新版 `supabase_schema.sql`（或單獨執行 `supabase/migrations/20261123_add_line_subscriptions.sql`），自動建立受嚴格 RLS 保護的 4 張綁定／訂閱表與 6 支 `SECURITY DEFINER` RPC。

#### 步驟 3：部署零外部依賴 `line-webhook` 並開啟 LINE Webhook
`supabase/functions/line-webhook/index.ts` 採用 **100% 零外部 HTTPS 匯入** 實作（直接使用原生 `Deno.serve` 與原生 `fetch`），企業代理或隔離 Docker 環境也能零阻礙部署：
```bash
# 1. 將兩把 LINE 金鑰存入 Supabase Edge Function Secrets
npx supabase secrets set LINE_CHANNEL_SECRET="您的32碼ChannelSecret" LINE_CHANNEL_ACCESS_TOKEN="您的ChannelAccessToken"

# 2. 部署 Webhook 函式 (LINE 請求不帶 JWT，務必加 --no-verify-jwt)
npx supabase functions deploy line-webhook --no-verify-jwt
```
回到 LINE Developers ➜ **Messaging API** 貼上您的 Webhook URL：
`https://<您的_SUPABASE_專案_ID>.supabase.co/functions/v1/line-webhook`  
開啟 **Use webhook** 開關後點擊 **Verify**，出現 **`Success`** 即代表綁定櫃檯就緒！

#### 步驟 4：設定 GitHub 倉庫 Secrets
前往 GitHub 專案：**Settings ➜ Secrets and variables ➜ Actions ➜ New repository secret**：

| Secret 名稱 | 說明與填寫內容 | 必要性 |
| :--- | :--- | :--- |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase 後台 **Project Settings ➜ API** 複製的 `service_role` (secret) 金鑰 | **必填**（穿透 RLS 安全機制讀取雲端個人與群組綁定表） |
| `LINE_CHANNEL_ACCESS_TOKEN` | 步驟 1 取得的 LINE Channel Access Token | **必填**（推播每日 Flex 卡片日報） |
| `LINE_TARGET_ID` | （過渡備援）舊版單一目標 `C...`/`U...`；雲端有任一綁定後自動退場 | 選填 |
| `LEDGER_ID` | （過渡備援）舊版單一指定帳本 UUID | 選填 |

#### 步驟 5：在 App 一鍵綁定與立即驗證
1. **個人綁定**：在 App「⚙️ 家庭設定 ➜ 🔔 通知與日報」找到 **「💚 LINE 每日收支日報」**，點擊 **「💚 一鍵開啟 LINE 綁定 (@436nzvzs)」**，於 LINE 按「傳送」帶入的 `BIND-XXXXXX` 驗證碼即可完成。
2. **家庭群組／多人聊天室綁定**：在 App 先切換至欲播報的家庭公帳，管理員點擊 **「🏠 產生家庭群組綁定碼」**，將 `@436nzvzs` 加入家庭群組或多人聊天室並貼上 `GRP-XXXXXX` 傳送即完成。
3. **LINE 聊天室支援快捷口令**：
   * 個人聊天室：`狀態`、`暫停日報`、`恢復日報`
   * 群組／多人聊天室：`群組日報狀態`、`暫停群組日報`、`恢復群組日報`
4. **立即實測派報**：至 GitHub **Actions ➜ Supabase Keep-Alive & Daily Report ➜ Run workflow**，或於本地設定 `.env` 後執行：
   ```bash
   npm run report:daily
   ```

---

## 🌐 Google 雲端服務串接完整指南（Gemini AI、身分電子鎖與 FCM 遠端推播）

甜心小管家全面整合了 Google 官方三大雲端服務，打造智慧發票辨識、身分安全電子鎖與原生跨裝置即時推播體驗。三項服務皆提供**永久免費額度**，可視需求自由啟用：

### 1. 📷 Google Gemini AI 智慧發票拍照辨識（免費 API Key）
* **核心效益**：支援長條收據、非標準電子發票與手寫明細拍照，透過 Gemini 多模態 AI 智慧抽取消費金額、店家與明細，並具備 Supabase 雲端 Edge Function 零暴露封存防護。
* **申請與設定 3 步驟**：
  1. 前往 [Google AI Studio](https://aistudio.google.com/)，登入 Google 帳號後點擊 **Get API key ➜ Create API key**。
  2. 複製產生的專屬 API Key。
  3. 在本機專案根目錄 `.env` 檔案中加入：
     ```env
     EXPO_PUBLIC_GEMINI_API_KEY=您的_GEMINI_API_KEY
     ```
  4. （選用安全性升級）若已部署 Supabase Edge Function (`gemini-ocr`)，可至 Supabase 後台 **Project Settings ➜ Edge Functions ➜ Secrets** 加入金鑰 `GEMINI_API_KEY`，前端客戶端 App 即可達到零金鑰暴露之最高安全防護。

---

### 2. 🔐 Google 帳號身分電子鎖與一鍵認領（OAuth 2.0）
* **核心效益**：家庭成員可自由選擇綁定 Google 帳號為個人稱謂加裝電子鎖（防冒名竄改）；換手機或重新安裝 App 時，只需登入 Google 即可一秒無縫認領並找回專屬身分與管理權限。
* **申請與設定 4 步驟**：
  1. 前往 [Google Cloud Platform (GCP) 控制台](https://console.cloud.google.com/)，建立或選擇您的專案。
  2. 進入 **API 和服務 ➜ 憑證 ➜ 建立憑證 ➜ 選擇「OAuth 用戶端 ID」**：
     * **應用程式類型**：選擇「網頁應用程式 (Web application)」。
     * **已授權的重新導向 URI**：填入您的 Supabase 專案 Auth 回呼網址：
       `https://<您的_SUPABASE_專案_ID>.supabase.co/auth/v1/callback`
  3. 建立完成後，複製畫面上顯示的 **用戶端 ID (Client ID)** 與 **用戶端密鑰 (Client Secret)**。
  4. 前往 Supabase 後台 ➜ **Authentication ➜ Providers ➜ Google**：
     * 將開關切換為 **Enabled（啟用）**。
     * 貼入剛剛複製的 Client ID 與 Client Secret，點擊 **Save** 儲存。
  5. 回到 App 的「家庭設定」，成員即可點選「綁定 Google 帳號」為身分上鎖！

---

### 3. 🔔 Android Google 原生遠端推播與桌面喚醒（Firebase FCM）
* **核心效益**：當家人打勾辦妥待辦或新增記事時，即使您的手機停在桌面或螢幕休眠放入口袋，Google FCM 特權省電長連線也能穿透休眠，即時喚醒手機並彈出頂部下拉通知與震動。
* **申請與設定完整 7 步驟**：
  1. **建立 Firebase 專案**：前往 [Firebase 控制台](https://console.firebase.google.com/)，點擊「新增專案」（名稱如 `family-ledger`，分析功能建議關閉以簡化設定）。
  2. **註冊 Android 應用程式**：在 Firebase 專案首頁點選 Android 圖示 🤖：
     * ⚠️ **套件名稱（Package Name）務必完全精確一致**：填寫 `com.mattyu.familyledger`
     * 點擊「註冊應用程式」。
  3. **下載設定檔**：點擊藍色按鈕下載 `google-services.json`，將該檔案放置於專案根目錄（與 `app.json` 同一層級）。
  4. **配置 `app.json`**：在 `app.json` 的 `"android"` 物件中加入憑證路徑：
     ```json
     "android": {
       "package": "com.mattyu.familyledger",
       "googleServicesFile": "./google-services.json"
     }
     ```
  5. **取得伺服器推播私密金鑰**：在 Firebase 控制台左上角點選 ⚙️ **專案設定 ➜ 服務帳戶 (Service accounts) ➜ 產生新的私密金鑰 (Generate new private key)**，下載 `.json` 金鑰檔案。
  6. **綁定金鑰至 Expo 雲端**：在終端機執行 EAS 憑證設定指令：
     ```bash
     npx eas-cli@latest credentials
     ```
     依終端機提示選擇 **Android ➜ Google Service Account ➜ Set up a Google Service Account Key for Push Notifications (FCM V1) ➜ 上傳剛才下載的私密金鑰 .json 檔案**。
  7. **重新編譯 APK 並驗收**：
     ```bash
     npm run build:android
     ```
     編譯完成後安裝新版 APK，進入 App「家庭設定」➜ 點擊「🔔 點擊測試本機推播通知」，狀態將成功顯示為正式 Token（`ExponentPushToken[...]`），即日起停在桌面也能收到即時推播！

---

## 🚀 常用指令與運維操作

### 1. 本地開發與除錯
```bash
npx expo start        # 啟動開發伺服器
npx expo start --web  # 直接開啟網頁版除錯
npx tsc --noEmit      # 執行 TypeScript 靜態型別檢查
```

### 2. 部署電腦網頁版（GitHub Pages）
若修改了前端程式碼，發布至網頁版只需一行：
```bash
npm run deploy:web
```
發布後電腦重新整理頁面（[https://mattyu99.github.io/family-ledger/](https://mattyu99.github.io/family-ledger/)）即可體驗最新版。

### 3. 編譯 Android 原生 APK 安裝檔（EAS Build）
使用 Expo 官方免費雲端伺服器打包 APK（免裝本機 Android Studio）：
```bash
# 第一次使用前請先登入 Expo 帳號
npx eas-cli@latest login

# 啟動雲端打包 APK (產出直接可安裝的 .apk 檔)
npm run build:android
```
編譯完成後，終端機會直接顯示 **下載連結** 與 **QR Code**，手機掃碼即可下載安裝。

### 4. 推播手機 App 熱更新（EAS Update / OTA）
手機安裝過熱更新正式版 APK 後，未來修改介面**不需要重新打包 APK**，直接推播：
```bash
npm run update:android -- --message "版本更新備註"
```
家人手機下次打開 App 時就會自動無感套用最新畫面。

### 5. 🧪 自動化測試金字塔與品質驗證 (Automated Testing Pyramid)

甜心小管家導入了嚴謹的三層自動化測試架構與 GitHub Actions 守門機制，確保跨平台、離線優先與資料安全零死角：

```bash
# 🔹 第一層：核心邏輯單元測試 (Jest)
# 涵蓋發票 QR Code 解析、LINE 雙軌路由、帳本餘額計算、安全碼雜湊、本機快取瘦身與小工具快照清洗 (41 套件 / 627 項全數通過)
npm run test:unit

# 🔹 第二層：資料庫預存程序安全整合測試 (Supabase RPC)
# 驗證 Zero-Token 架構下的帳本資料隔離、未登入提權防護與邀請碼唯一性機制 (4/4 全數通過)
npm run test:rpc

# 🔹 第三層 A：Web Bundle 打包產物完整性檢查
# 驗證 Expo Web 靜態匯出、index.html 入口與 JS Bundle 完整產出
npm run test:web

# 🔹 第三層 B：Playwright 網頁端端到端 E2E 測試
# 跨 Chromium 瀏覽器全自動走查收支記帳、待辦打勾辦妥與連動支出全流程 (秒級通過)
npm run test:e2e:web

# 🚀 一鍵執行上述完整品質守門測試套件 (Unit + RPC + Web Build + Playwright)
npm run test:all

# 📱 行動端真機黑盒自動化測試 (Maestro)
# 需已連接 Android 模擬器或實機 (adb devices 可見)
./scripts/run-maestro.sh

# ☁️ Firebase Test Lab 雲端真機農場自動化測試
# 一鍵上傳 APK 至 Google 雲端多機型真機矩陣執行 Robo 自動走查與 Crash 監控
./scripts/run-firebase-test-lab.sh <APK檔案路徑>
```

#### GitHub Actions 全自動 CI 流水線 (`.github/workflows/automated-tests.yml`)
每當代碼推送到 `main` 分支或提交 Pull Request 時，GitHub Actions 會自動於 Ubuntu 雲端環境執行：
1. **TypeScript 靜態型別檢查** (`npx tsc --noEmit`)
2. **Expo Lint 零警告代碼風格守門** (`npx expo lint`)
3. **Jest 核心單元測試** (`npm run test:unit`)
4. **Supabase RPC 預存程序安全測試** (`npm run test:rpc`)
5. **Web Bundle 產物建置與完整性驗證** (`npm run test:web`)
6. **Playwright 跨瀏覽器 E2E 端到端測試** (`npm run test:e2e:web`)
7. **測試報告 Artifact 自動上傳封存**

---

## 🏷️ 版本號更新規範（語意化版本 SemVer）

本系統遵循 `主版本 (Major) . 次版本 (Minor) . 修訂號 (Patch)` 格式：

* **修訂號 (Patch，例如 `1.0.10` ➜ `1.0.11`)**：用於修正 Bug、介面微調、效能優化與備份功能擴展。
* **次版本 (Minor，例如 `1.0.11` ➜ `1.1.0`)**：新增全新大功能模組（如自訂預算警示），原有功能相容。
* **主版本 (Major，例如 `1.x.x` ➜ `2.0.0`)**：重大架構改版或底層資料表重構。
* **版本更新歷程 (CHANGELOG) 單一卡片原則**：版本歷程以大版本 `1.0.xx` 為單位，該大版號底下所有的修訂版號 `1.0.xx.yy`（例如 `v1.0.13.0`、`v1.0.13.1`）皆統一列於同一個 `1.0.xx` 底下，不分開計。

### 如何前進版本號？
1. 打開 **`app.json`** 與 **`package.json`**，將 `"version"` 修改為新版本號（如 `"1.0.11"`），並將 Android `"versionCode"` 加 1。
2. 打開 **`src/constants/version.ts`**，更新 `APP_BASE_VERSION`、重置 `APP_BUILD_REVISION = 0`，並於 `CHANGELOG_HISTORY` 頂部加入精簡重點條目。
3. App 介面頂部卡片與更新日誌將**自動連動顯示**新版本號與歷史紀錄！

---

## 🛡️ 品質規範與最佳實踐

1. **溫馨家庭公帳共同分擔原則**：全系統完全以家庭公帳共同分擔支出為核心，無借貸討債負擔，不需繁複的內部平攤計算。
2. **極致防爆字排版**：所有文字元素皆具備 `allowFontScaling={false}` 與 `maxFontSizeMultiplier={1.08}`，確保跨廠牌手機排版整齊統一。
3. **管理員安全 PIN 碼**：新建公帳會主動產生隨機獨立安全碼並加密保管，舊帳本若仍沿用預設碼會亮燈提醒更換；建立或接管帳本後，建議管理員妥善保管專屬安全碼並與另一位主要管理者共享。
4. **定期備份習慣**：善用內建的 7/14/30 天自動提醒，一鍵存檔備份至個人 Google 雲端硬碟或 iCloud，守護家庭核心資產歷史。
