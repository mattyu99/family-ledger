import {
  isGroupOrderMemo,
  extractStoreNameFromMemo,
  parseGroupOrderItemLine,
  computeGroupOrderSummary,
  appendGroupOrderItem,
  isSameOrRelatedStore,
  extractStoreFamilyFavorites,
  detectCollaborativeOrderMode,
  createGroupOrderPushNotification,
  createGroupOrderAppendPushNotification,
  createGroupOrderUpdatePushNotification,
  isRestockPoolMemo,
  extractPendingRestockItems,
  mergeRestockItemsIntoNote,
  applyRestockImportToSourceMemos,
  updateGroupOrderItemMember,
  updateGroupOrderItem,
  deleteGroupOrderItem,
  parseVoteOptionLine,
  toggleGroupOrderVote,
  finalizeGroupOrderVote,
  updateGroupOrderVoteOption,
  convertVoteToFoodOrder,
  extractOrderDeadline,
  extendOrderDeadline,
  setOrderDeadlineInNote,
  generateGroupOrderSettlementNote,
  getGroupOrderSettlementStats,
  getCollaborativeBoardUiMeta,
  getCollaborativeBoardBadgeInfo,
  hasMemberVotedOption,
  findMemberByCollaborativeName,
  isScholarshipBountyMemo,
  formatCollaborativeItemDisplayText,
} from '../groupOrder';
import {
  getSweethomeInitialTransactions,
  SWEETHOME_SCHOLARSHIP_MEMO_ID,
} from '../../constants/sweethomeDemo';

describe('groupOrder 工具庫單元測試', () => {
  describe('isGroupOrderMemo 辨識開團記事', () => {
    it('能精準辨識包含【點餐】或【開團】標籤的記事', () => {
      expect(isGroupOrderMemo('【開團】今天喝 50嵐！', '')).toBe(true);
      expect(isGroupOrderMemo('下午茶', '【點餐】老王牛肉麵')).toBe(true);
      expect(isGroupOrderMemo('週末放鬆', '🧋 點餐開團：大家想喝什麼')).toBe(true);
    });

    it('能辨識手搖飲、便當、宵夜等語意關鍵字', () => {
      expect(isGroupOrderMemo('手搖飲許願池', '')).toBe(true);
      expect(isGroupOrderMemo('外帶便當團', '')).toBe(true);
      expect(isGroupOrderMemo('宵夜團', '')).toBe(true);
    });

    it('回診與一般待辦清單即使有多行待辦，也絕不誤判為開團', () => {
      expect(isGroupOrderMemo('出國行李清單', '- [ ] 護照\n- [ ] 簽證')).toBe(false);
      expect(isGroupOrderMemo('回診', '智116/1/9早28號心臟科\n[ ] 115/11/8第2次慢籤\n[ ] 115/12/6第3次慢籤')).toBe(false);
      expect(isGroupOrderMemo('生活記事', '生活記事與代辦提醒可以選全家或個人\n[✓] 帳本瀏覽畫面會閃爍\n[✓] 信用卡帳單通知應該個人就好')).toBe(false);
      expect(isGroupOrderMemo('繳費備忘', '[ ] 繳水費\n[ ] 繳電費')).toBe(false);

      // 使用者截圖回報案例：生活記事中隨手記 711 領包裹與洋蔥，絕不誤判為開團
      expect(isGroupOrderMemo('生活記事', '- [ ] 711領包裹鮮奶早餐\n- [ ] 洋蔥\n- [ ] ')).toBe(false);
      expect(isGroupOrderMemo('待辦清單', '- [ ] 去全聯買醬油\n- [ ] 繳瓦斯費')).toBe(false);
    });

    it('能精準辨識家事大掃除與任務懸賞等協同分工記事', () => {
      expect(isGroupOrderMemo('🧹 週末大掃除分工', '- [ ] 客廳吸地 $50\n- [ ] 倒垃圾 $30')).toBe(true);
      expect(isGroupOrderMemo('家事懸賞榜', '- [ ] 洋洋：洗碗 $60')).toBe(true);
    });
  });

  describe('extractStoreNameFromMemo 店家名稱提取', () => {
    it('能提取「店家：50嵐」格式', () => {
      expect(extractStoreNameFromMemo('手搖杯', '店家：50嵐\n大家快填')).toBe('50嵐');
      expect(extractStoreNameFromMemo('便當團', '店名: 麻古茶坊\n- [ ] 綠茶')).toBe('麻古茶坊');
    });

    it('能提取標題括號中的店名', () => {
      expect(extractStoreNameFromMemo('【開團 迷客夏】今天請客', '')).toBe('迷客夏');
    });

    it('找不到時回傳友善預設值', () => {
      expect(extractStoreNameFromMemo('點餐許願池', '隨意點')).toBe('點餐店家');
    });
  });

  describe('parseGroupOrderItemLine 單行待辦點餐解析', () => {
    it('能解析完整格式：成員、品項、規格與金額', () => {
      const line = '- [ ] 瑩媽：波霸紅茶拿鐵（微糖微冰）$60';
      const item = parseGroupOrderItemLine(line, 1);
      expect(item).not.toBeNull();
      expect(item?.memberName).toBe('瑩媽');
      expect(item?.itemName).toBe('波霸紅茶拿鐵');
      expect(item?.specs).toBe('微糖微冰');
      expect(item?.price).toBe(60);
      expect(item?.isDone).toBe(false);
    });

    it('支援半形括號與「元」結尾', () => {
      const line = '[ ] 洋洋: 排骨便當 (加飯不要辣) 110元';
      const item = parseGroupOrderItemLine(line, 2);
      expect(item).not.toBeNull();
      expect(item?.memberName).toBe('洋洋');
      expect(item?.itemName).toBe('排骨便當');
      expect(item?.specs).toBe('加飯不要辣');
      expect(item?.price).toBe(110);
      expect(item?.isDone).toBe(false);
    });

    it('支援已打勾狀態 [x] 或 [✓]', () => {
      const line = '- [x] 智爸 - 烏龍綠茶 $35';
      const item = parseGroupOrderItemLine(line, 3);
      expect(item).not.toBeNull();
      expect(item?.memberName).toBe('智爸');
      expect(item?.itemName).toBe('烏龍綠茶');
      expect(item?.price).toBe(35);
      expect(item?.isDone).toBe(true);
    });

    it('非 Markdown 待辦格式應回傳 null', () => {
      expect(parseGroupOrderItemLine('今天喝 50嵐！')).toBeNull();
      expect(parseGroupOrderItemLine('店家：50嵐')).toBeNull();
    });

    it('待辦中的店家名稱與引導說明行應自動過濾回傳 null，不計入點餐項目', () => {
      expect(parseGroupOrderItemLine('- [ ] 店家：50嵐、清心福泉')).toBeNull();
      expect(parseGroupOrderItemLine('- [ ] 店名：麻古茶坊')).toBeNull();
      expect(parseGroupOrderItemLine('- [ ] 大家直接在下方點【＋我也要 / 登記品項】快速報單！')).toBeNull();
      expect(parseGroupOrderItemLine('- [ ] 大家快填想喝什麼')).toBeNull();
    });

    it('能精準區分點餐規格括號 (specs) 與成員回覆括號 (replies)，且編輯品項時保留成員回覆', () => {
      // 案例 1：既有規格又有金額與結尾成員回覆
      const line1 = '- [ ] 洋洋：雞排（酥炸 不辣） $60（智爸：賣完了）';
      const item1 = parseGroupOrderItemLine(line1, 1);
      expect(item1).not.toBeNull();
      expect(item1?.memberName).toBe('洋洋');
      expect(item1?.itemName).toBe('雞排');
      expect(item1?.specs).toBe('酥炸 不辣');
      expect(item1?.price).toBe(60);
      expect(item1?.replies).toEqual([{ memberName: '智爸', text: '賣完了' }]);

      // 案例 2：先有成員回覆再補上金額（金額在回覆後面）
      const line2 = '- [ ] 洋洋：薯條 (智爸：各一份嗎？) $30';
      const item2 = parseGroupOrderItemLine(line2, 2);
      expect(item2).not.toBeNull();
      expect(item2?.memberName).toBe('洋洋');
      expect(item2?.itemName).toBe('薯條');
      expect(item2?.specs).toBe('');
      expect(item2?.price).toBe(30);
      expect(item2?.replies).toEqual([{ memberName: '智爸', text: '各一份嗎？' }]);

      // 案例 3：編輯品項時應保留成員回覆並正規化至行尾
      const updatedNote = updateGroupOrderItem(line2, 0, {
        memberName: '洋洋',
        itemName: '薯條',
        specs: '梅粉',
        price: 35,
      });
      expect(updatedNote).toBe('- [ ] 洋洋：薯條（梅粉） $35（智爸：各一份嗎？）');
    });
  });

  describe('computeGroupOrderSummary 統計開團總結', () => {
    it('能正確過濾提示引導行，僅計算真實點餐項目', () => {
      const userUploadedContent = `[🧋 點餐開團]
- [ ] 店家：50嵐、清心福泉
- [ ] 大家直接在下方點【＋我也要 / 登記品項】快速報單！
- [ ] 智爸：冬瓜檸檬（半糖、去冰、加椰果）$45`;

      const summary = computeGroupOrderSummary(userUploadedContent, '點餐開團');
      expect(summary.isGroupOrder).toBe(true);
      expect(summary.storeName).toBe('50嵐、清心福泉');
      expect(summary.totalCount).toBe(1);
      expect(summary.completedCount).toBe(0);
      expect(summary.totalAmount).toBe(45);
      expect(summary.hasAmount).toBe(true);
      expect(summary.items[0].memberName).toBe('智爸');
      expect(summary.items[0].itemName).toBe('冬瓜檸檬');
      expect(summary.items[0].specs).toBe('半糖、去冰、加椰果');
      expect(summary.items[0].price).toBe(45);
      // 確保打勾索引對應到記事中的第 2 個待辦 (智爸是第 3 行，index 2)
      expect(summary.items[0].lineIndex).toBe(2);
    });

    it('能正確累加多筆點餐總杯數與金額', () => {
      const content = `【開團】50嵐
店家：50嵐
- [ ] 瑩媽：波霸紅茶拿鐵（微糖微冰）$60
- [ ] 洋洋：四季春珍波椰（少冰無糖）$50
- [x] 智爸：烏龍綠茶（微冰無糖）$35
- [ ] 豆豆：原味奶茶 $50`;

      const summary = computeGroupOrderSummary(content, '【開團】50嵐');
      expect(summary.isGroupOrder).toBe(true);
      expect(summary.storeName).toBe('50嵐');
      expect(summary.totalCount).toBe(4);
      expect(summary.completedCount).toBe(1);
      expect(summary.totalAmount).toBe(195);
      expect(summary.hasAmount).toBe(true);
    });

    it('回診與一般待辦清單即使有多行待辦，也絕不誤判為開團', () => {
      const clinicContent = `智116/1/9早28號心臟科
[ ] 115/11/8第2次慢籤
[ ] 115/12/6第3次慢籤`;
      const clinicSummary = computeGroupOrderSummary(clinicContent, '回診');
      expect(clinicSummary.isGroupOrder).toBe(false);

      const todoContent = `生活記事與待辦提醒可以選全家或個人
[✓] 帳本瀏覽畫面會閃爍
[✓] 信用卡帳單通知應該個人就好
[✓] 被忘掉的被刪除還會回來
[✓] 轉零用錢跟轉帳的功能重複
[✓] 記事連動只能跟支出`;
      const todoSummary = computeGroupOrderSummary(todoContent, '生活記事');
      expect(todoSummary.isGroupOrder).toBe(false);
    });
  });

  describe('appendGroupOrderItem 追加新點單', () => {
    it('能正確格式化並追加到文章末尾', () => {
      const initial = '【開團】今天喝 50嵐！\n- [ ] 智爸：烏龍綠茶 $35';
      const updated = appendGroupOrderItem(initial, {
        memberName: '瑩媽',
        itemName: '波霸紅茶拿鐵',
        specs: '微糖微冰',
        price: 60,
      });

      expect(updated).toBe(
        '【開團】今天喝 50嵐！\n- [ ] 智爸：烏龍綠茶 $35\n- [ ] 瑩媽：波霸紅茶拿鐵（微糖微冰） $60'
      );
    });

    it('初始為空時直接回傳單行', () => {
      const updated = appendGroupOrderItem('', {
        memberName: '洋洋',
        itemName: '排骨便當',
      });
      expect(updated).toBe('- [ ] 洋洋：排骨便當');
    });
  });

  describe('isSameOrRelatedStore 店名智慧比對', () => {
    it('完全相同或包含關係應判定為相符', () => {
      expect(isSameOrRelatedStore('50嵐', '50嵐')).toBe(true);
      expect(isSameOrRelatedStore('50嵐', '50嵐、清心福泉')).toBe(true);
      expect(isSameOrRelatedStore('50嵐、清心福泉', '50嵐')).toBe(true);
    });

    it('不相關的店名應回傳 false', () => {
      expect(isSameOrRelatedStore('50嵐', '麻古茶坊')).toBe(false);
      expect(isSameOrRelatedStore('點餐店家', '50嵐')).toBe(false);
    });
  });

  describe('extractStoreFamilyFavorites 全家同步招牌與私房推薦萃取', () => {
    const mockTransactions = [
      {
        id: 'tx-1',
        category: { name: '生活記事' },
        note: `[🧋 點餐開團]
店家：50嵐、清心福泉
大家直接點右上方【＋我也要】快速報單！
- [ ] 智爸：冬瓜檸檬（半糖、去冰、加椰果）$45
- [ ] 瑩媽：波霸紅茶拿鐵（微糖微冰）$60
- [ ] 洋洋：四季春珍波椰（少冰無糖）$50`,
      },
      {
        id: 'tx-2',
        category: { name: '生活記事' },
        note: `【開團】今天喝 50嵐！
- [x] 智爸：冬瓜檸檬（半糖、去冰、加椰果）$45
- [ ] 瑩媽：四季春青茶（無糖常溫）$35
- [ ] 豆豆：冬瓜檸檬（微糖微冰）$45`,
      },
    ];

    it('能精準萃取指定成員 (智爸) 的專屬私房招牌與完整規格金額', () => {
      const favs = extractStoreFamilyFavorites('50嵐', mockTransactions, '智爸');
      expect(favs.memberFavorites.length).toBeGreaterThan(0);
      const topMem = favs.memberFavorites[0];
      expect(topMem.itemName).toBe('冬瓜檸檬');
      expect(topMem.price).toBe(45);
      expect(topMem.specs).toBe('半糖、去冰、加椰果');
      expect(topMem.count).toBe(2);
    });

    it('切換成員為瑩媽時，專屬招牌能動態切換為瑩媽常點品項', () => {
      const favs = extractStoreFamilyFavorites('50嵐', mockTransactions, '瑩媽');
      const itemNames = favs.memberFavorites.map(m => m.itemName);
      expect(itemNames).toContain('波霸紅茶拿鐵');
      expect(itemNames).toContain('四季春青茶');
    });

    it('全家熱銷排行應按累計被點次數排序，且排除已在成員推薦中的品項', () => {
      const favs = extractStoreFamilyFavorites('50嵐', mockTransactions, '智爸');
      // 冬瓜檸檬全家點了 3 次，但因智爸專屬已有，全家排行會呈現其他熱門品項
      const famNames = favs.familyTopFavorites.map(f => f.itemName);
      expect(famNames).toContain('波霸紅茶拿鐵');
      expect(famNames).toContain('四季春珍波椰');
    });
  });

  describe('賣場推車採買模式 (Grocery Shopping Mode) 測試', () => {
    it('detectCollaborativeOrderMode 能精準區分點餐與採買模式', () => {
      expect(detectCollaborativeOrderMode('【點餐】50嵐', '')).toBe('food');
      expect(detectCollaborativeOrderMode('下午茶開團', '')).toBe('food');
      expect(detectCollaborativeOrderMode('好市多採買', '')).toBe('grocery');
      expect(detectCollaborativeOrderMode('超市生活採買', '[🛒 採買清單]')).toBe('grocery');
      expect(detectCollaborativeOrderMode('生活備忘', '全聯補貨清單')).toBe('grocery');
    });

    it('採買清單能被 isGroupOrderMemo 命中，並自動推測賣場名稱', () => {
      expect(isGroupOrderMemo('好市多採買', '')).toBe(true);
      expect(isGroupOrderMemo('超市採買', '[🛒 採買清單] 全聯\n- [ ] 鮮奶')).toBe(true);
      expect(extractStoreNameFromMemo('好市多採買', '')).toBe('好市多');
      expect(extractStoreNameFromMemo('生活備忘', '賣場：家樂福\n- [ ] 衛生紙')).toBe('家樂福');
    });

    it('使用者回報案例：標題為 +我要買 且內文為「賣場：全聯」時，能正確識別為採買看板', () => {
      const userContent = `賣場：全聯
大家直接點右上方追加補貨！
- [ ] 鮮奶 / 燕麥奶
- [ ] 新鮮雞蛋 1 盒
- [ ] 當季新鮮蔬菜與水果
- [ ] 抽取式衛生紙 / 廚房紙巾
- [ ] 天然洗衣精 / 洗碗精補充包
- [ ] 家庭點心與休閒零食
- [ ] 兒童牙膏 (缺貨匯入)`;

      expect(isGroupOrderMemo('+我要買', userContent)).toBe(true);
      expect(detectCollaborativeOrderMode('+我要買', userContent)).toBe('grocery');
      expect(extractStoreNameFromMemo('+我要買', userContent)).toBe('全聯');

      const summary = computeGroupOrderSummary(userContent, '+我要買');
      expect(summary.isGroupOrder).toBe(true);
      expect(summary.mode).toBe('grocery');
      expect(summary.storeName).toBe('全聯');
      expect(summary.totalCount).toBe(7);
    });

    it('computeGroupOrderSummary 正確計算採買清單模式與項目統計', () => {
      const groceryNote = `[🛒 採買清單]
賣場：好市多
大家直接點【＋我要買】追加補貨！
- [ ] 瑩媽：科克蘭三層衛生紙（1串）$389
- [x] 洋洋：義美全脂鮮奶（2瓶組）$249
- [ ] 智爸：特選無骨牛小排 $1200`;

      const summary = computeGroupOrderSummary(groceryNote, '好市多採買');
      expect(summary.isGroupOrder).toBe(true);
      expect(summary.mode).toBe('grocery');
      expect(summary.storeName).toBe('好市多');
      expect(summary.totalCount).toBe(3);
      expect(summary.completedCount).toBe(1);
      expect(summary.totalAmount).toBe(1838);
      expect(summary.hasAmount).toBe(true);
    });

    it('appendGroupOrderItem 支援 isDone: true 現場隨手加直接標記為已放推車', () => {
      const initial = '[🛒 採買清單]\n- [ ] 瑩媽：鮮奶';
      const updated = appendGroupOrderItem(initial, {
        memberName: '智爸',
        itemName: '特價牛排',
        price: 500,
        isDone: true,
      });

      expect(updated).toBe('[🛒 採買清單]\n- [ ] 瑩媽：鮮奶\n- [x] 智爸：特價牛排 $500');
    });

    it('好市多與全聯新開團無歷史時，自動提供知名賣場專屬內建熱銷推薦備援', () => {
      const costcoFavs = extractStoreFamilyFavorites('好市多', []);
      expect(costcoFavs.familyTopFavorites.length).toBeGreaterThan(0);
      const itemNames = costcoFavs.familyTopFavorites.map(f => f.itemName);
      expect(itemNames).toContain('科克蘭三層抽取衛生紙');
      expect(itemNames).toContain('美國特選無骨牛小排');
    });

    describe('方案 B：開團與採買之家庭原生即時推播文案生成', () => {
      it('發起開團時正確生成賣場採買與餐飲點餐推播內容', () => {
        const groceryPush = createGroupOrderPushNotification({
          mode: 'grocery',
          storeName: '好市多',
          senderName: '智爸',
        });
        expect(groceryPush.title).toBe('🛒 好市多 開團採買囉！');
        expect(groceryPush.body).toContain('智爸 發起了補貨清單');

        const foodPush = createGroupOrderPushNotification({
          mode: 'food',
          storeName: '50嵐',
          senderName: '瑩媽',
        });
        expect(foodPush.title).toBe('🧋 50嵐 下午茶開團啦！');
        expect(foodPush.body).toContain('瑩媽 發起了點餐許願池');
      });

      it('家人報單追加時精準生成通知發起人的推播內容', () => {
        const groceryAppend = createGroupOrderAppendPushNotification({
          mode: 'grocery',
          storeName: '好市多',
          senderName: '洋洋',
          item: {
            itemName: '義美全脂鮮奶',
            specs: '2瓶組',
            price: 249,
          },
        });
        expect(groceryAppend.title).toBe('🛒 好市多 收到追加補貨！');
        expect(groceryAppend.body).toBe('洋洋 追加了：義美全脂鮮奶（2瓶組） $249');

        const foodAppend = createGroupOrderAppendPushNotification({
          mode: 'food',
          storeName: '50嵐',
          senderName: '豆豆',
          item: {
            itemName: '波霸紅茶拿鐵',
            specs: '微糖微冰',
            price: 60,
          },
        });
        expect(foodAppend.title).toBe('🧋 50嵐 收到新點單！');
        expect(foodAppend.body).toBe('豆豆 登記了：波霸紅茶拿鐵（微糖微冰） $60');
      });

      it('家人修改或取消點單時精準生成更正/取消推播內容', () => {
        const updatePush = createGroupOrderUpdatePushNotification({
          mode: 'food',
          storeName: '50嵐',
          senderName: '瑩媽',
          action: 'update',
          item: {
            itemName: '茶葉蛋',
            specs: '2顆',
            price: 40,
          },
        });
        expect(updatePush.title).toBe('🧋 50嵐 點單更正通知');
        expect(updatePush.body).toBe('瑩媽 將點單更正為：茶葉蛋（2顆） $40');

        const deletePush = createGroupOrderUpdatePushNotification({
          mode: 'food',
          storeName: '50嵐',
          senderName: '瑩媽',
          action: 'delete',
          item: {
            itemName: '蛋',
          },
        });
        expect(deletePush.title).toBe('🧋 50嵐 點單已取消');
        expect(deletePush.body).toBe('瑩媽 取消了點單：蛋');
      });
    });
  });

  describe('網購湊免運與家庭包裹代領模式 (parcel mode) 測試', () => {
    it('detectCollaborativeOrderMode 能精準辨識網購平台與包裹取貨為 parcel 模式', () => {
      expect(detectCollaborativeOrderMode('📦 網購湊單', '酷澎還差 200 免運')).toBe('parcel');
      expect(detectCollaborativeOrderMode('蝦皮湊免運', '')).toBe('parcel');
      expect(detectCollaborativeOrderMode('超商取貨', '7-11 有一件包裹待領')).toBe('parcel');
      expect(detectCollaborativeOrderMode('超商包裹代領', '7-11 領包裹末三碼 123')).toBe('parcel');
      expect(detectCollaborativeOrderMode('momo 補貨團', '')).toBe('parcel');
    });

    it('isGroupOrderMemo 與 extractStoreNameFromMemo 正確識別電商與超商名稱', () => {
      expect(isGroupOrderMemo('酷澎湊免運', '- [ ] 瑩媽：濕紙巾 $399')).toBe(true);
      expect(isGroupOrderMemo('待領包裹看板', '[📦 網購湊單]\n平台：蝦皮店到店')).toBe(true);
      expect(extractStoreNameFromMemo('酷澎湊單', '')).toBe('酷澎');
      expect(extractStoreNameFromMemo('待領包裹', '超商：蝦皮店到店')).toBe('蝦皮店到店');
      expect(extractStoreNameFromMemo('超商包裹', '7-11 取貨末三碼 456')).toBe('7-11');
      expect(extractStoreNameFromMemo('momo 團', '')).toBe('momo');
    });

    it('parcel 模式的推播通知文案正確生成', () => {
      const launchPush = createGroupOrderPushNotification({
        mode: 'parcel',
        storeName: '酷澎',
        senderName: '瑩媽',
      });
      expect(launchPush.title).toBe('📦 酷澎 湊單／包裹通知！');
      expect(launchPush.body).toContain('瑩媽 發起了網購湊免運或待領包裹看板');

      const appendPush = createGroupOrderAppendPushNotification({
        mode: 'parcel',
        storeName: '全家',
        senderName: '智爸',
        item: {
          itemName: '貓砂包裹',
          specs: '末三碼123、貨到付款',
          price: 450,
        },
      });
      expect(appendPush.title).toBe('📦 全家 收到新登記！');
      expect(appendPush.body).toBe('智爸 登記了：貓砂包裹（末三碼123、貨到付款） $450');
    });

    it('真實包裹代領或加湊項目不會被引導行規則誤濾，且示範帳本 3 筆皆正確累計', () => {
      const demoParcelNote = `[📦 包裹代領] 超商待領包裹與蝦皮湊免運
平台/超商：7-11 甜心門市 & 蝦皮
大家直接點右上方【＋加湊/代領】登記末三碼或湊單商品！
- [x] 瑩媽：7-11 包裹代領 (末三碼 889・已付款) $0
- [ ] 智爸：7-11 貨到付款包裹 (末三碼 312) $490 (智爸：下班順路幫領感謝！)
- [ ] 洋洋：蝦皮湊免運 - 國中數學講義 $220`;

      const summary = computeGroupOrderSummary(demoParcelNote, '📦 包裹與湊單');
      expect(summary.mode).toBe('parcel');
      expect(summary.totalCount).toBe(3);
      expect(summary.completedCount).toBe(1);
      expect(summary.totalAmount).toBe(710);
      expect(summary.items).toHaveLength(3);
      expect(summary.items[0]).toMatchObject({
        memberName: '瑩媽',
        itemName: '7-11 包裹代領',
        isDone: true,
        price: 0,
      });

      const uiMeta = getCollaborativeBoardUiMeta(summary);
      expect(uiMeta.summaryText).toBe('7-11 甜心門市 & 蝦皮 · 累計 3 件 · 預估 $710');

      const extraItem = parseGroupOrderItemLine('- [ ] 洋洋：加湊衛生紙 $99', 3);
      expect(extraItem).not.toBeNull();
      expect(extraItem?.memberName).toBe('洋洋');
      expect(extraItem?.itemName).toBe('加湊衛生紙');
      expect(extraItem?.price).toBe(99);
    });

    it('舊式待辦按鈕引導行仍能被正確過濾回傳 null', () => {
      expect(parseGroupOrderItemLine('- [ ] 點右上方【＋加湊/代領】登記末三碼！', 0)).toBeNull();
      expect(parseGroupOrderItemLine('- [ ] 直接點「+我也要」', 1)).toBeNull();
    });
  });

  describe('家中缺貨隨手記與一鍵匯入採買閉環測試', () => {
    it('isRestockPoolMemo 精準識別缺貨隨手記，且 isGroupOrderMemo 不會將純缺貨池誤當開團廣播', () => {
      expect(isRestockPoolMemo('🏠 家中缺貨', '- [ ] 兒童牙膏')).toBe(true);
      expect(isRestockPoolMemo('生活備忘', '[🏠 家中缺貨] 衛生紙快用完了')).toBe(true);
      expect(isGroupOrderMemo('🏠 家中缺貨', '- [ ] 兒童牙膏')).toBe(false);

      // 防呆測試：若僅在內文提及缺貨字眼（如問題反映記事），絕不誤判為缺貨池
      expect(isRestockPoolMemo('問題反映', '- [ ] 開團或投票要有截止時間\n- [ ] 家中缺貨可以有多則嗎？採買時如何決定帶入哪一個？')).toBe(false);
      expect(isRestockPoolMemo('工作待辦', '- [ ] 詢問家中缺貨進度')).toBe(false);
      expect(isRestockPoolMemo('日常生活', '[問題反映]\n- [ ] 開團要有截止時間\n- [ ] 家中缺貨問題')).toBe(false);
    });

    it('extractPendingRestockItems 能同時萃取待辦清單與純文字缺貨項目，並過濾已打勾或已辦妥記事', () => {
      const mockTxs = [
        {
          id: 'memo-restock-1',
          type: 'memo',
          is_settled: false,
          note: `[🏠 家中缺貨]
- [ ] 洋洋：兒童牙膏（草莓口味）
- [x] 智爸：已經買到的洗髮精`,
        },
        {
          id: 'memo-restock-2',
          type: 'memo',
          is_settled: false,
          note: `[🏠 家中缺貨] 濾水壺濾芯 $699`,
        },
        {
          id: 'memo-restock-settled',
          type: 'memo',
          is_settled: true,
          note: `[🏠 家中缺貨]
- [ ] 已匯入結案的衛生紙`,
        },
        {
          id: 'memo-normal',
          type: 'memo',
          is_settled: false,
          note: `[📌 待辦清單] 繳水電費`,
        },
        {
          id: 'memo-feedback',
          type: 'memo',
          is_settled: false,
          category: { name: '問題反映' },
          note: `[問題反映]
- [ ] 開團或投票要有截止時間
- [ ] 家中缺貨可以有多則嗎？採買時如何決定帶入哪一個？`,
        },
      ];

      const items = extractPendingRestockItems(mockTxs);
      expect(items.length).toBe(2);
      expect(items[0]).toMatchObject({
        memoId: 'memo-restock-1',
        memberName: '洋洋',
        itemName: '兒童牙膏',
        specs: '草莓口味',
      });
      expect(items[1]).toMatchObject({
        memoId: 'memo-restock-2',
        itemName: '濾水壺濾芯',
        price: 699,
      });
    });

    it('mergeRestockItemsIntoNote 能將缺貨項目匯入採買記事並自動略過重複品項', () => {
      const pending = [
        {
          memoId: 'm1',
          memoTitle: '家中缺貨',
          lineIndex: 0,
          rawText: '洋洋：兒童牙膏',
          memberName: '洋洋',
          itemName: '兒童牙膏',
          specs: '草莓口味',
          price: 0,
        },
        {
          memoId: 'm2',
          memoTitle: '家中缺貨',
          lineIndex: 0,
          rawText: '鮮奶',
          memberName: '',
          itemName: '鮮奶',
          specs: '',
          price: 165,
        },
      ];

      const currentNote = `[🛒 採買清單]\n賣場：全聯\n- [ ] 瑩媽：鮮奶`;
      const merged = mergeRestockItemsIntoNote(currentNote, pending);

      expect(merged.addedCount).toBe(1);
      expect(merged.affectedMemoIds).toEqual(['m1']);
      expect(merged.updatedNote).toContain('- [ ] 洋洋：兒童牙膏（草莓口味）');
      expect(merged.updatedNote).not.toContain('鮮奶（缺貨匯入）');
    });

    it('applyRestockImportToSourceMemos 支援部分挑選匯入：已匯入項目打勾，未匯入品項繼續保留在缺貨池不結案', () => {
      const mockTxs = [
        {
          id: 'memo-home-restock',
          type: 'memo',
          is_settled: false,
          note: `[🏠 家中缺貨]
- [ ] 鮮奶
- [ ] 衛生紙
- [ ] 好市多大包牛排`,
        },
      ];

      // 使用者在全聯採買時，挑選只帶入「鮮奶」與「衛生紙」（未勾選好市多牛排）
      const selectedItems: any[] = [
        { memoId: 'memo-home-restock', itemName: '鮮奶' },
        { memoId: 'memo-home-restock', itemName: '衛生紙' },
      ];

      const plans = applyRestockImportToSourceMemos(selectedItems, mockTxs);
      expect(plans.length).toBe(1);
      const plan = plans[0];
      expect(plan.memoId).toBe('memo-home-restock');
      expect(plan.updatedNote).toContain('- [x] 鮮奶');
      expect(plan.updatedNote).toContain('- [x] 衛生紙');
      expect(plan.updatedNote).toContain('- [ ] 好市多大包牛排');
      // 因為還有牛排未買，所以不結案
      expect(plan.shouldSettle).toBe(false);

      // 當下次去好市多，將剩下的「好市多大包牛排」也帶入推車時
      const remainingItems: any[] = [
        { memoId: 'memo-home-restock', itemName: '好市多大包牛排' },
      ];
      const updatedTx = [{ ...mockTxs[0], note: plan.updatedNote }];
      const finalPlans = applyRestockImportToSourceMemos(remainingItems, updatedTx);
      expect(finalPlans.length).toBe(1);
      expect(finalPlans[0].updatedNote).toContain('- [x] 好市多大包牛排');
      // 全部品項買齊匯入，自動圓滿結案！
      expect(finalPlans[0].shouldSettle).toBe(true);
    });
  });

  describe('家事零用錢懸賞與通用任務分工引擎測試', () => {
    it('detectCollaborativeOrderMode 能精準識別家事與任務分工模式', () => {
      expect(detectCollaborativeOrderMode('🧹 家事懸賞榜', '')).toBe('chore');
      expect(detectCollaborativeOrderMode('週末大掃除', '- [ ] 客廳吸地')).toBe('chore');
      expect(detectCollaborativeOrderMode('家庭分工清單', '- [ ] 倒垃圾')).toBe('chore');
      expect(detectCollaborativeOrderMode('房間大掃除清潔', '')).toBe('chore');
    });

    it('computeGroupOrderSummary 能針對已完成的家事項目精準計算各認領成員的零用錢總額', () => {
      const note = `[🧹 家事懸賞]
- [x] 洋洋：吸地擦窗戶 $100
- [x] 洋洋：倒垃圾 $20
- [x] 翔翔：洗碗盤 $50
- [ ] 翔翔：整理玩具（未完成） $40
- [x] 澆花（未認領但已做完） $30
- [ ] 擦沙發（未認領未做完） $50`;

      const summary = computeGroupOrderSummary(note, 'chore');
      expect(summary.totalCount).toBe(6);
      expect(summary.completedCount).toBe(4);
      expect(summary.totalAmount).toBe(170); // 100 + 20 + 50 (只有洋洋與翔翔已完成且有認領者，未認領或未完成不計入發放金額)
      expect(summary.memberEarnings.length).toBe(2);

      const yang = summary.memberEarnings.find(e => e.memberName === '洋洋');
      expect(yang).toBeDefined();
      expect(yang?.completedCount).toBe(2);
      expect(yang?.totalAmount).toBe(120);
      expect(yang?.completedItems).toEqual(['吸地擦窗戶', '倒垃圾']);

      const hsiang = summary.memberEarnings.find(e => e.memberName === '翔翔');
      expect(hsiang).toBeDefined();
      expect(hsiang?.completedCount).toBe(1);
      expect(hsiang?.totalAmount).toBe(50);
      expect(hsiang?.completedItems).toEqual(['洗碗盤']);
    });

    it('updateGroupOrderItemMember 支援認領、更換認領人與取消認領', () => {
      const initialNote = `[🧹 家事懸賞]
- [ ] 倒垃圾 $30
- [x] 洋洋：吸客廳 $80
- [ ] 翔翔：擦餐桌 $50`;

      // 1. 認領未指派的項目 (checklist index 0 是 "- [ ] 倒垃圾 $30")
      const claimedNote = updateGroupOrderItemMember(initialNote, 0, '洋洋');
      expect(claimedNote).toContain('- [ ] 洋洋：倒垃圾 $30');

      // 2. 更換負責人 (checklist index 1, 洋洋換成智爸，並保留已完成打勾)
      const reassignedNote = updateGroupOrderItemMember(claimedNote, 1, '智爸');
      expect(reassignedNote).toContain('- [x] 智爸：吸客廳 $80');
      expect(reassignedNote).not.toContain('洋洋：吸客廳');

      // 3. 取消認領退回大家搶 (checklist index 2, 翔翔取消認領)
      const unclaimedNote = updateGroupOrderItemMember(reassignedNote, 2, '');
      expect(unclaimedNote).toContain('- [ ] 擦餐桌 $50');
      expect(unclaimedNote).not.toContain('翔翔：擦餐桌');
    });

    it('updateGroupOrderItem 能精準修改品名、規格、金額並保留狀態', () => {
      const initialNote = `[ 🧋 點餐開團]
- [ ] 智爸：豆花
- [ ] 瑩媽：蛋 $36`;

      // 瑩媽將「蛋 $36」修改為「茶葉蛋（2顆）$40」 (checklist index 1)
      const updatedNote = updateGroupOrderItem(initialNote, 1, {
        memberName: '瑩媽',
        itemName: '茶葉蛋',
        specs: '2顆',
        price: 40,
      });

      expect(updatedNote).toContain('- [ ] 智爸：豆花');
      expect(updatedNote).toContain('- [ ] 瑩媽：茶葉蛋（2顆） $40');
      expect(updatedNote).not.toContain('蛋 $36');

      // 測試已打勾項目修改後維持 [x] 打勾狀態
      const checkedNote = `[ 🧋 點餐開團]
- [x] 洋洋：波霸紅茶 $35`;
      const modifiedChecked = updateGroupOrderItem(checkedNote, 0, {
        itemName: '波霸奶茶',
        specs: '微糖微冰',
        price: 55,
      });
      expect(modifiedChecked).toContain('- [x] 洋洋：波霸奶茶（微糖微冰） $55');
    });

    it('deleteGroupOrderItem 能精準刪除指定點餐待辦項目', () => {
      const initialNote = `[ 🧋 點餐開團]
- [ ] 智爸：豆花
- [ ] 瑩媽：蛋 $36
- [ ] 豆豆：布丁 $25`;

      // 刪除瑩媽的項目 (checklist index 1)
      const deletedNote = deleteGroupOrderItem(initialNote, 1);
      expect(deletedNote).toContain('- [ ] 智爸：豆花');
      expect(deletedNote).toContain('- [ ] 豆豆：布丁 $25');
      expect(deletedNote).not.toContain('瑩媽：蛋 $36');
    });
  });

  describe('家庭民主投票與決策看板引擎測試 (Vote Mode)', () => {
    it('detectCollaborativeOrderMode 能精準識別家庭投票與決策模式', () => {
      expect(detectCollaborativeOrderMode('🗳️ 家庭投票', '')).toBe('vote');
      expect(detectCollaborativeOrderMode('週末聚餐吃什麼投票', '')).toBe('vote');
      expect(detectCollaborativeOrderMode('連假去哪玩投票決策', '')).toBe('vote');
      expect(detectCollaborativeOrderMode('空氣清淨機挑選【投票】', '')).toBe('vote');
    });

    it('parseVoteOptionLine 能解析投票候選方案、得票人名與票數', () => {
      const opt1 = parseVoteOptionLine('- [ ] 鼎泰豐（智爸、瑩媽、洋洋 +3）', 0);
      expect(opt1).not.toBeNull();
      expect(opt1?.title).toBe('鼎泰豐');
      expect(opt1?.voters).toEqual(['智爸', '瑩媽', '洋洋']);
      expect(opt1?.voteCount).toBe(3);
      expect(opt1?.isDecided).toBe(false);

      const opt2 = parseVoteOptionLine('- [x] 藏壽司（洋洋、翔翔 +2）', 1);
      expect(opt2).not.toBeNull();
      expect(opt2?.title).toBe('藏壽司');
      expect(opt2?.voters).toEqual(['洋洋', '翔翔']);
      expect(opt2?.voteCount).toBe(2);
      expect(opt2?.isDecided).toBe(true);

      const opt3 = parseVoteOptionLine('- [ ] 碳佐麻里', 2);
      expect(opt3).not.toBeNull();
      expect(opt3?.title).toBe('碳佐麻里');
      expect(opt3?.voters).toEqual([]);
      expect(opt3?.voteCount).toBe(0);
    });

    it('parseVoteOptionLine 能解析人名帶括號 (如 爸爸 (我))，且能自癒歷史重複疊加括號髒資料', () => {
      // 1. 單層人名帶括號 (例如 爸爸 (我))
      const singleBracket = parseVoteOptionLine('- [ ] 🍩 永和豆漿（爸爸 (我) +1）', 0);
      expect(singleBracket).not.toBeNull();
      expect(singleBracket?.title).toBe('🍩 永和豆漿');
      expect(singleBracket?.voteCount).toBe(1);
      expect(singleBracket?.voters).toEqual(['爸爸 (我)']);

      // 2. 歷史多次重複點擊導致的巢狀疊加標籤自癒修復 (使用者回報之永和豆漿真實案例)
      const corruptedLine = '- [ ] 🍩 永和豆漿（爸爸 (我) +1）（爸爸 (我) +1）（爸爸 (我) +1）';
      const healed = parseVoteOptionLine(corruptedLine, 0);
      expect(healed).not.toBeNull();
      expect(healed?.title).toBe('🍩 永和豆漿');
      expect(healed?.voteCount).toBe(1);
      expect(healed?.voters).toEqual(['爸爸 (我)']);
    });

    it('computeGroupOrderSummary 正確計算投票總票數、百分比與領先方案', () => {
      const note = `[🗳️ 週末聚餐投票] 吃哪家好？
- [ ] 鼎泰豐（智爸、瑩媽、洋洋 +3）
- [ ] 藏壽司（洋洋、翔翔 +2）
- [ ] 碳佐麻里（智爸 +1）
- [ ] 義大利麵`;

      const summary = computeGroupOrderSummary(note, '🗳️ 週末聚餐投票');
      expect(summary.mode).toBe('vote');
      expect(summary.totalCount).toBe(4);
      expect(summary.totalVotes).toBe(6); // 3 + 2 + 1 + 0 = 6
      expect(summary.voteOptions?.length).toBe(4);

      // 領先方案是鼎泰豐 (3票 · 50%)
      expect(summary.leadingOption?.title).toBe('鼎泰豐');
      expect(summary.leadingOption?.voteCount).toBe(3);
      expect(summary.leadingOption?.percentage).toBe(50);

      // 第二名藏壽司 (2票 · 33%)
      const sushi = summary.voteOptions?.find(o => o.title === '藏壽司');
      expect(sushi?.voteCount).toBe(2);
      expect(sushi?.percentage).toBe(33);
    });

    it('toggleGroupOrderVote 支援投下一票 (+1) 與撤回投票 (-1)', () => {
      const initial = `[🗳️ 週末聚餐投票]
- [ ] 鼎泰豐（智爸 +1）
- [ ] 藏壽司`;

      // 1. 瑩媽在鼎泰豐投下一票 -> 智爸、瑩媽 +2
      const step1 = toggleGroupOrderVote(initial, 0, '瑩媽');
      expect(step1).toContain('- [ ] 鼎泰豐（智爸、瑩媽 +2）');

      // 2. 智爸撤回在鼎泰豐的投票 -> 瑩媽 +1
      const step2 = toggleGroupOrderVote(step1, 0, '智爸');
      expect(step2).toContain('- [ ] 鼎泰豐（瑩媽 +1）');

      // 3. 洋洋在未有人投的藏壽司投下一票 -> 洋洋 +1
      const step3 = toggleGroupOrderVote(step2, 1, '洋洋');
      expect(step3).toContain('- [ ] 藏壽司（洋洋 +1）');

      // 4. 洋洋撤回在藏壽司的投票 -> 恢復純文字無括弧
      const step4 = toggleGroupOrderVote(step3, 1, '洋洋');
      expect(step4).toContain('- [ ] 藏壽司');
      expect(step4).not.toContain('藏壽司（');

      // 5. 測試帶有 (我) 的身分投票自動純淨化，並能正確與純人名比對撤銷
      const step5 = toggleGroupOrderVote(step4, 1, '智爸 (我)');
      expect(step5).toContain('- [ ] 藏壽司（智爸 +1）');
      expect(step5).not.toContain('(我)');

      // 再次以「智爸」投票時，能認出並撤銷原先投的票
      const step6 = toggleGroupOrderVote(step5, 1, '智爸');
      expect(step6).toContain('- [ ] 藏壽司');
      expect(step6).not.toContain('智爸');
    });

    it('finalizeGroupOrderVote 拍板定案最高票選項', () => {
      const note = `[🗳️ 週末聚餐投票]
- [ ] 鼎泰豐（智爸、瑩媽 +2）
- [ ] 藏壽司（洋洋 +1）`;

      const finalized = finalizeGroupOrderVote(note, 0);
      expect(finalized).toContain('- [x] 鼎泰豐（智爸、瑩媽 +2）');
      expect(finalized).toContain('- [ ] 藏壽司（洋洋 +1）');
    });

    it('parseVoteOptionLine 能精準區分「子項目留言回覆」與「投票標籤」，方案名稱保持純淨且留言完整提取', () => {
      // 1. 純留言回覆無投票 (使用者截圖回報案例：阿婆壽司被留言污染)
      const lineWithReplyOnly = '- [ ] 🍣 阿婆壽司（智爸：怎麼沒有人選...）';
      const opt1 = parseVoteOptionLine(lineWithReplyOnly, 0);
      expect(opt1).not.toBeNull();
      expect(opt1?.title).toBe('🍣 阿婆壽司');
      expect(opt1?.voteCount).toBe(0);
      expect(opt1?.replies).toEqual([{ memberName: '智爸', text: '怎麼沒有人選...' }]);

      // 2. 投票標籤與子項目留言並存
      const lineWithVoteAndReply = '- [ ] 🍣 阿婆壽司（智爸 +1）（智爸：怎麼沒有人選...）';
      const opt2 = parseVoteOptionLine(lineWithVoteAndReply, 0);
      expect(opt2).not.toBeNull();
      expect(opt2?.title).toBe('🍣 阿婆壽司');
      expect(opt2?.voteCount).toBe(1);
      expect(opt2?.voters).toEqual(['智爸']);
      expect(opt2?.replies).toEqual([{ memberName: '智爸', text: '怎麼沒有人選...' }]);
    });

    it('toggleGroupOrderVote 與 finalizeGroupOrderVote 在操作計票與拍板時能完整保留子項目留言', () => {
      const initial = `[🗳️ 早餐吃什麼？]
- [ ] 🍣 阿婆壽司（智爸：怎麼沒有人選...）`;

      // 瑩媽投下一票
      const step1 = toggleGroupOrderVote(initial, 0, '瑩媽');
      expect(step1).toContain('🍣 阿婆壽司（瑩媽 +1）（智爸：怎麼沒有人選...）');

      // 拍板定案阿婆壽司
      const finalized = finalizeGroupOrderVote(step1, 0);
      expect(finalized).toContain('- [x] 🍣 阿婆壽司（瑩媽 +1）（智爸：怎麼沒有人選...）');
    });

    it('updateGroupOrderVoteOption 支援修改候選方案名稱並完整保留選票與留言', () => {
      const note = `[🗳️ 早餐吃什麼？]
- [ ] 永和豆漿（瑩媽、智爸 +2）（智爸：這家好吃）
- [ ] 麥當佬`;

      // 1. 修改有選票與留言的方案名稱（例如更正全名為「永和豆漿大王」）
      const updated1 = updateGroupOrderVoteOption(note, 0, '永和豆漿大王');
      expect(updated1).toContain('- [ ] 永和豆漿大王（瑩媽、智爸 +2）（智爸：這家好吃）');
      expect(updated1).toContain('- [ ] 麥當佬');

      // 2. 修改 0 票之錯字方案（麥當佬 -> 麥當勞）
      const updated2 = updateGroupOrderVoteOption(updated1, 1, '麥當勞');
      expect(updated2).toContain('- [ ] 麥當勞');
      expect(updated2).not.toContain('麥當佬');
    });

    it('deleteGroupOrderItem 支援刪除指定的投票候選方案', () => {
      const note = `[🗳️ 早餐吃什麼？]
- [ ] 永和豆漿（瑩媽、智爸 +2）
- [ ] 高價股（智爸 +1）
- [ ] 吃藥`;

      // 刪除惡搞/手滑項目「高價股」(checklist index 1)
      const afterDelete1 = deleteGroupOrderItem(note, 1);
      expect(afterDelete1).toContain('- [ ] 永和豆漿（瑩媽、智爸 +2）');
      expect(afterDelete1).toContain('- [ ] 吃藥');
      expect(afterDelete1).not.toContain('高價股');

      // 刪除「吃藥」(此時 index 1 為吃藥)
      const afterDelete2 = deleteGroupOrderItem(afterDelete1, 1);
      expect(afterDelete2).toContain('- [ ] 永和豆漿（瑩媽、智爸 +2）');
      expect(afterDelete2).not.toContain('吃藥');
    });

    it('convertVoteToFoodOrder 能將勝出的餐廳無縫轉為點餐開團記事，並保留得票共識且不誤判回投票模式', () => {
      const voteNote = `[🗳️ 家庭投票] 晚餐吃什麼
- [ ] 🍲 鼎泰豐小籠包（智爸、瑩媽、洋洋 +3）
- [ ] 🍣 藏壽司（豆豆 +1）`;
      const foodOrder = convertVoteToFoodOrder('🍲 鼎泰豐小籠包', voteNote);
      expect(foodOrder).toContain('[🧋 點餐開團] 店家：鼎泰豐小籠包');
      expect(foodOrder).toContain('🎉 全家共識：鼎泰豐小籠包（智爸、瑩媽、洋洋 贊成）');
      expect(foodOrder).toContain('快速報單');
      // 確保「店家：」只出現一次，不重複產生店家行
      expect(foodOrder.split('店家：').length - 1).toBe(1);
      expect(detectCollaborativeOrderMode('點餐開團', foodOrder)).toBe('food');
    });
  });

  describe('開團與投票截止時間管理 (extractOrderDeadline & extendOrderDeadline)', () => {
    const baseDate = new Date('2026-11-15T10:00:00');

    it('能精準解析「截止時間：11:30」日常繁體中文語法', () => {
      const note = `[🧋 點餐開團] 店家：50嵐
截止時間：11:30
- [ ] 智爸：四季春 $35`;

      const nowBefore = new Date('2026-11-15T11:00:00');
      const deadline = extractOrderDeadline(note, baseDate, nowBefore);
      expect(deadline.hasDeadline).toBe(true);
      expect(deadline.rawText).toBe('11:30');
      expect(deadline.isExpired).toBe(false);
      expect(deadline.remainingMinutes).toBe(30);
      expect(deadline.badgeColorType).toBe('normal');
      expect(deadline.badgeText).toContain('11:30 截止 (剩 30分)');
    });

    it('即將截止 (小於 10 分鐘) 應標註為 urgent 警示色與倒數文字', () => {
      const note = `店家：老王牛肉麵\n11:30 截止\n- [ ] 瑩媽：牛肉麵 $160`;
      const nowUrgent = new Date('2026-11-15T11:25:00');
      const deadline = extractOrderDeadline(note, baseDate, nowUrgent);
      expect(deadline.isExpired).toBe(false);
      expect(deadline.remainingMinutes).toBe(5);
      expect(deadline.badgeColorType).toBe('urgent');
      expect(deadline.badgeText).toContain('剩 5 分鐘！即將截止');
    });

    it('逾期應精準判定為 isExpired: true 與 expired 標記', () => {
      const note = `店家：清心福全\n截止：11:30\n- [ ] 洋洋：多多綠 $45`;
      const nowAfter = new Date('2026-11-15T11:35:00');
      const deadline = extractOrderDeadline(note, baseDate, nowAfter);
      expect(deadline.isExpired).toBe(true);
      expect(deadline.remainingMinutes).toBe(0);
      expect(deadline.badgeColorType).toBe('expired');
      expect(deadline.badgeText).toBe('🔒 已截止收單 (11:30)');
    });

    it('extendOrderDeadline 應能將截止時間自動順延 15 分鐘', () => {
      const note = `[🧋 點餐開團] 店家：50嵐\n截止時間：11:30\n- [ ] 智爸：四季春`;
      const nowBefore = new Date('2026-11-15T11:00:00');
      const extended = extendOrderDeadline(note, 15, baseDate, nowBefore);
      expect(extended).toContain('截止時間：11:45');
    });

    it('setOrderDeadlineInNote 能在無截止時間之記事中插入截止時間，且空字串能正確清除', () => {
      const note = `[🧋 點餐開團] 店家：50嵐\n- [ ] 智爸：四季春`;
      const withDeadline = setOrderDeadlineInNote(note, '12:30');
      expect(withDeadline).toContain('截止時間：12:30');

      const cleared = setOrderDeadlineInNote(withDeadline, '');
      expect(cleared).not.toContain('截止時間');
      expect(cleared).toContain('- [ ] 智爸：四季春');
    });

    it('computeGroupOrderSummary 應自動包含 deadlineInfo', () => {
      const note = `店家：迷客夏\n截止時間：15:00\n- [ ] 豆豆：紅茶拿鐵 $65`;
      const summary = computeGroupOrderSummary(note, '點餐開團', '2026-11-15T10:00:00');
      expect(summary.deadlineInfo).toBeDefined();
      expect(summary.deadlineInfo?.hasDeadline).toBe(true);
      expect(summary.deadlineInfo?.rawText).toBe('15:00');
    });

    it('預約明天提醒日開團時，12:00 截止不應誤判為今天已截止並應標示明天', () => {
      const note = `[🧋 點餐開團] 店家：90嵐\n截止時間：12:00\n- [ ] 智爸：四季春`;
      const now = new Date(2026, 11, 28, 12, 27, 0);
      const deadline = extractOrderDeadline(note, '2026-12-29', now);
      expect(deadline.hasDeadline).toBe(true);
      expect(deadline.isExpired).toBe(false);
      expect(deadline.badgeColorType).toBe('normal');
      expect(deadline.badgeText).toBe('⏰ 明天 12:00 截止 (剩 23小時33分)');
    });

    it('預約兩天以上未來提醒日開團時，應標示日期與剩餘天數', () => {
      const note = `[🧋 點餐開團] 店家：90嵐\n截止時間：15:00\n- [ ] 智爸：四季春`;
      const now = new Date(2026, 11, 28, 12, 0, 0);
      const deadline = extractOrderDeadline(note, '2026-12-31', now);
      expect(deadline.hasDeadline).toBe(true);
      expect(deadline.isExpired).toBe(false);
      expect(deadline.badgeColorType).toBe('normal');
      expect(deadline.badgeText).toBe('⏰ 12/31 15:00 截止 (剩 3天3小時)');
    });

    it('過去提醒日已逾期時，應在已截止收單標籤顯示日期', () => {
      const note = `[🧋 點餐開團] 店家：90嵐\n截止時間：12:00\n- [ ] 智爸：四季春`;
      const now = new Date(2026, 11, 28, 12, 27, 0);
      const deadline = extractOrderDeadline(note, '2026-12-27', now);
      expect(deadline.hasDeadline).toBe(true);
      expect(deadline.isExpired).toBe(true);
      expect(deadline.badgeColorType).toBe('expired');
      expect(deadline.badgeText).toBe('🔒 已截止收單 (12/27 12:00)');
    });

    it('跨日開團延長截止時間時，應從原預約截止時間順延而非從此刻起算', () => {
      const note = `[🧋 點餐開團] 店家：90嵐\n截止時間：12:00\n- [ ] 智爸：四季春`;
      const now = new Date(2026, 11, 28, 12, 27, 0);
      const extended = extendOrderDeadline(note, 15, '2026-12-29', now);
      expect(extended).toContain('截止時間：12:15');
    });
  });

  describe('generateGroupOrderSettlementNote 產生人話記帳備註', () => {
    it('點餐開團應自動生成店名與餐點名稱摘要，絕不夾帶 markdown 原始碼', () => {
      const note = `[🧋 點餐開團] 店家：CoCo
截止時間：11:30
- [ ] 智爸：珍珠奶茶（無糖、去冰）$55
- [ ] 洋洋：百香雙響炮（微糖去冰）$75
- [ ] 豆豆：百香雙響炮（微糖、少冰）$75
- [ ] 瑩媽：粉角檸檬冬瓜 $50`;
      const summary = computeGroupOrderSummary(note, '點餐開團');
      const settlementNote = generateGroupOrderSettlementNote(summary, '點餐開團');
      expect(settlementNote).toBe('CoCo · 珍珠奶茶、百香雙響炮、粉角檸檬冬瓜 (共4份)');
      expect(settlementNote).not.toContain('- [ ]');
      expect(settlementNote).not.toContain('截止時間');
    });

    it('網購湊單／包裹應自動生成平台與包裹件數摘要 (共N件)', () => {
      const note = `[📦 網購湊單] 平台：momo
- [ ] 智爸：抽取式衛生紙箱購 $699
- [ ] 瑩媽：純水濕紙巾 $399`;
      const summary = computeGroupOrderSummary(note, '網購湊單');
      const settlementNote = generateGroupOrderSettlementNote(summary, '網購湊單');
      expect(settlementNote).toBe('momo · 抽取式衛生紙箱購、純水濕紙巾 (共2件)');
    });

    it('賣場採買應自動生成賣場與採買項目摘要', () => {
      const note = `[🛒 採買清單] 賣場：好市多
- [ ] 鮮奶 2 瓶
- [ ] 牛肉捲
- [ ] 三層厚抽取衛生紙`;
      const summary = computeGroupOrderSummary(note, '採買清單');
      const settlementNote = generateGroupOrderSettlementNote(summary, '採買清單');
      expect(settlementNote).toBe('好市多 · 鮮奶 2 瓶、牛肉捲、三層厚抽取衛生紙 (共3項)');
    });

    it('一般生活記事應生成純淨辦妥標題，絕不塞入整篇備忘內容', () => {
      const note = `[重要提醒] 帶健保卡去郵局\n別忘了印身分證影本`;
      const summary = computeGroupOrderSummary(note, '重要提醒');
      const settlementNote = generateGroupOrderSettlementNote(summary, '重要提醒');
      expect(settlementNote).toBe('[辦妥] 重要提醒');
      expect(settlementNote).not.toContain('印身分證影本');
    });

    it('當點餐或採買項目含有「賣完了／缺貨」回覆或僅部分打勾時，結算金額與份數應智慧扣除未買到品項', () => {
      // 情境 A：全部未打勾，但其中一項留言「智爸：賣完了」
      const noteWithSoldOut = `[🧋 點餐開團]
店家：開源社
- [ ] 智爸：雞排（微辣） $60
- [ ] 洋洋：雞排（酥炸 不辣） $60（智爸：賣完了）
- [ ] 洋洋：薯條（智爸：各一份嗎？） $30`;
      const summaryA = computeGroupOrderSummary(noteWithSoldOut, '點餐開團');
      const statsA = getGroupOrderSettlementStats(summaryA);
      expect(statsA.effectiveCount).toBe(2);
      expect(statsA.effectiveAmount).toBe(90);
      expect(generateGroupOrderSettlementNote(summaryA, '點餐開團')).toBe('開源社 · 雞排、薯條 (共2份)');

      // 情境 B：使用者在現場將實際買到的 2 項打勾 [x]，未買到的 1 項維持 [ ]
      const notePartialChecked = `[🧋 點餐開團]
店家：開源社
- [x] 智爸：雞排 $60
- [ ] 洋洋：甜不辣 $30
- [x] 豆豆：薯條 $30`;
      const summaryB = computeGroupOrderSummary(notePartialChecked, '點餐開團');
      const statsB = getGroupOrderSettlementStats(summaryB);
      expect(statsB.effectiveCount).toBe(2);
      expect(statsB.effectiveAmount).toBe(90);
      expect(generateGroupOrderSettlementNote(summaryB, '點餐開團')).toBe('開源社 · 雞排、薯條 (共2份)');
    });

    it('SWEETHOME 示範帳本內建五大記事協作看板範例應完整解析各模式與結算統計', () => {
      const txs = getSweethomeInitialTransactions();
      expect(txs.length).toBe(42);

      const memos = txs.filter(t => t.type === 'memo');
      expect(memos.length).toBe(15);
      // 驗證 15 筆備忘（包含六大協作看板、段考獎學金、週期記事與個人提醒）初始皆為未辦妥，可立即供使用者體驗
      expect(memos.filter(m => !m.is_settled).length).toBe(15);

      const modesFound = new Set<string>();
      for (const m of memos) {
        const summary = computeGroupOrderSummary(m.note, m.merchant);
        if (summary.isGroupOrder) {
          modesFound.add(summary.mode);
        }
      }

      expect(modesFound.has('food')).toBe(true);
      expect(modesFound.has('chore')).toBe(true);
      expect(modesFound.has('vote')).toBe(true);
      expect(modesFound.has('grocery')).toBe(true);
      expect(modesFound.has('parcel')).toBe(true);
      expect(modesFound.has('notice')).toBe(true);

      // 驗證家事懸賞範例的已認領核發金額 ($50 + $30 = $80)
      const choreTx = memos.find(t => t.id === 'ee400000-0000-4000-8000-000000000032');
      expect(choreTx).toBeDefined();
      const choreSummary = computeGroupOrderSummary(choreTx!.note, choreTx!.merchant);
      const choreStats = getGroupOrderSettlementStats(choreSummary);
      expect(choreStats.effectiveCount).toBe(2);
      expect(choreStats.effectiveAmount).toBe(80);

      // 驗證段考獎學金懸賞範例（0041）辨識與已核發統計 ($100 + $100 = $200)
      const scholarshipTx = memos.find(t => t.id === SWEETHOME_SCHOLARSHIP_MEMO_ID);
      expect(scholarshipTx).toBeDefined();
      expect(isScholarshipBountyMemo(scholarshipTx!.merchant, scholarshipTx!.note)).toBe(true);
      const scholarshipSummary = computeGroupOrderSummary(scholarshipTx!.note, scholarshipTx!.merchant);
      expect(scholarshipSummary.mode).toBe('chore');
      const scholarshipStats = getGroupOrderSettlementStats(scholarshipSummary);
      expect(scholarshipStats.effectiveCount).toBe(2);
      expect(scholarshipStats.effectiveAmount).toBe(200);
    });

    it('getCollaborativeBoardUiMeta 應為五大模式產生對應圖示、摘要與雙按鈕文案且隱藏通用佔位名稱', () => {
      const foodUi = getCollaborativeBoardUiMeta({
        isGroupOrder: true,
        mode: 'food',
        storeName: '點餐店家',
        totalCount: 3,
        completedCount: 0,
        totalAmount: 180,
        hasAmount: true,
        items: [],
        memberEarnings: [],
      });
      expect(foodUi.icon).toBe('🧋');
      expect(foodUi.summaryText).toBe('累計 3 份 · 預估 $180');
      expect(foodUi.counterBtnText).toBe('📋 點餐');
      expect(foodUi.appendBtnText).toBe('＋ 我也要');

      const groceryUi = getCollaborativeBoardUiMeta({
        isGroupOrder: true,
        mode: 'grocery',
        storeName: '好市多',
        totalCount: 4,
        completedCount: 1,
        totalAmount: 950,
        hasAmount: true,
        items: [],
        memberEarnings: [],
      });
      expect(groceryUi.icon).toBe('🛒');
      expect(groceryUi.summaryText).toBe('好市多 · 累計 4 項 · 預估 $950');
      expect(groceryUi.counterBtnText).toBe('🛒 推車看板');
      expect(groceryUi.appendBtnText).toBe('＋ 我要買');

      const parcelUi = getCollaborativeBoardUiMeta({
        isGroupOrder: true,
        mode: 'parcel',
        storeName: '網購包裹',
        totalCount: 2,
        completedCount: 0,
        totalAmount: 0,
        hasAmount: false,
        items: [],
        memberEarnings: [],
      });
      expect(parcelUi.icon).toBe('📦');
      expect(parcelUi.summaryText).toBe('累計 2 件');
      expect(parcelUi.counterBtnText).toBe('📦 包裹看板');
      expect(parcelUi.appendBtnText).toBe('＋ 加湊/代領');

      const choreUi = getCollaborativeBoardUiMeta({
        isGroupOrder: true,
        mode: 'chore',
        storeName: '家庭任務',
        totalCount: 2,
        completedCount: 0,
        totalAmount: 80,
        hasAmount: true,
        items: [],
        memberEarnings: [],
      });
      expect(choreUi.icon).toBe('🧹');
      expect(choreUi.summaryText).toBe('累計 2 項 · 累計獎勵 $80');
      expect(choreUi.counterBtnText).toBe('🧹 任務看板');
      expect(choreUi.appendBtnText).toBe('＋ 認領/加項');

      const voteUi = getCollaborativeBoardUiMeta({
        isGroupOrder: true,
        mode: 'vote',
        storeName: '家庭決策',
        totalCount: 3,
        completedCount: 0,
        totalAmount: 0,
        hasAmount: false,
        items: [],
        memberEarnings: [],
        totalVotes: 4,
        leadingOption: {
          rawLine: '',
          lineIndex: 0,
          title: '居酒屋',
          voters: [],
          voteCount: 2,
          isDecided: false,
          percentage: 50,
        },
      });
      expect(voteUi.icon).toBe('🗳️');
      expect(voteUi.summaryText).toBe('累計 3 候選 · 共 4 票 · 領先：居酒屋');
      expect(voteUi.counterBtnText).toBe('🗳️ 投票看板');
      expect(voteUi.appendBtnText).toBe('＋ 提案');
    });

    it('一般生活記事（如靈感筆記、訪客留言等）即使內文提及開團或投票關鍵字亦絕不誤判為協作看板', () => {
      const inspirationNote =
        '[💡 靈感筆記] 甜心記帳本體驗小秘訣 (歡迎試玩！)\n- [ ] 試玩置頂的「點餐開團、家事懸賞、家庭投票」五大協作看板！';
      expect(isGroupOrderMemo('靈感筆記', inspirationNote)).toBe(false);
      expect(computeGroupOrderSummary(inspirationNote, '體驗帳本秘訣').isGroupOrder).toBe(false);

      const visitorNote =
        '[💌 訪客留言] SWEETHOME 迎賓交流板與許願池 #訪客留言\n- [ ] 試用心得回饋 (台中林小姐: 點餐大字報單讚 👍)';
      expect(isGroupOrderMemo('訪客留言', visitorNote)).toBe(false);
    });

    it('hasMemberVotedOption 與 toggleGroupOrderVote 應相容簡稱與角色括號，且可收回既有票數不重複累加', () => {
      const note = '[🗳️ 家庭投票] 週日家庭聚餐吃哪間？\n- [ ] 鼎泰豐小籠包（智爸、瑩媽 +2）\n- [ ] 海底撈火鍋（瑩媽 +1）';

      expect(hasMemberVotedOption(['智爸', '瑩媽'], '智爸 (爸爸)')).toBe(true);
      expect(hasMemberVotedOption(['智爸', '瑩媽'], '智爸 (爸爸) (我)')).toBe(true);
      expect(hasMemberVotedOption(['智爸', '瑩媽'], '洋洋 (哥哥)')).toBe(false);

      // 以帶角色括號的全名點擊已投選項 -> 正確撤回「智爸」，剩「瑩媽 +1」
      const retracted = toggleGroupOrderVote(note, 0, '智爸 (爸爸)');
      expect(retracted).toContain('- [ ] 鼎泰豐小籠包（瑩媽 +1）');

      // 投給海底撈火鍋 -> 存入純淨稱謂「智爸」且為 +2
      const added = toggleGroupOrderVote(retracted, 1, '智爸 (爸爸)');
      expect(added).toContain('- [ ] 海底撈火鍋（瑩媽、智爸 +2）');
      expect(added).not.toContain('(爸爸)');
    });

    it('extractStoreNameFromMemo 在投票模式應優先解析「議題：」，且絕不誤抓選項中的連鎖店名（如鼎泰豐）', () => {
      const voteNote = `[🗳️ 家庭投票] 週日家庭聚餐吃哪間？\n議題：週日家庭聚餐吃哪間？\n- [ ] 鼎泰豐小籠包（智爸、瑩媽 +2）\n- [ ] 藏壽司抽扭蛋（洋洋、豆豆 +2）`;
      expect(extractStoreNameFromMemo('家庭投票', voteNote)).toBe('週日家庭聚餐吃哪間？');

      const voteWithoutTopic = `[🗳️ 家庭投票] 聚餐選擇\n- [ ] 鼎泰豐小籠包（智爸 +1）`;
      expect(extractStoreNameFromMemo('家庭投票', voteWithoutTopic)).toBe('家庭決策');
    });

    it('parseGroupOrderItemLine 與 computeGroupOrderSummary 應排除「待認領」佔位字且不列入獎勵成員名單', () => {
      const unclaimedLine = '- [ ] 待認領：幫忙倒垃圾與分類回收 $30';
      const parsed = parseGroupOrderItemLine(unclaimedLine, 2);
      expect(parsed).not.toBeNull();
      expect(parsed?.memberName).toBe('');
      expect(parsed?.itemName).toBe('幫忙倒垃圾與分類回收');
      expect(parsed?.price).toBe(30);

      const choreNote = `[🧹 家事懸賞]\n- [x] 洋洋：擦餐桌 $50\n- [x] 待認領：幫忙倒垃圾與分類回收 $30`;
      const summary = computeGroupOrderSummary(choreNote, '家事懸賞');
      expect(summary.memberEarnings.map(m => m.memberName)).toEqual(['洋洋']);
      expect(summary.totalAmount).toBe(50);
    });

    it('SWEETHOME 示範家庭投票（0033）應內建標準計票格式且初始總票數為 5 票', () => {
      const txs = getSweethomeInitialTransactions();
      const voteTx = txs.find(t => t.id === 'ee400000-0000-4000-8000-000000000033');
      expect(voteTx).toBeDefined();

      const summary = computeGroupOrderSummary(voteTx!.note, voteTx!.merchant);
      expect(summary.mode).toBe('vote');
      expect(summary.storeName).toBe('週日家庭聚餐吃哪間？');
      expect(summary.totalVotes).toBe(5);
      expect(summary.voteOptions?.map(o => o.voteCount)).toEqual([2, 2, 1]);
    });

    it('指派、修改與追加協作成員時會自動去除末尾角色括號，且統計能合併舊記事的同名簡稱與全名', () => {
      const baseNote = `[🧹 家事懸賞]\n- [x] 豆豆：幫忙摺衣服 $30\n- [x] 待認領：幫忙倒垃圾與分類回收 $30`;

      // 指派「豆豆 (妹妹)」應正規化寫為「豆豆」
      const assignedNote = updateGroupOrderItemMember(baseNote, 1, '豆豆 (妹妹)');
      expect(assignedNote).toContain('- [x] 豆豆：幫忙倒垃圾與分類回收 $30');
      expect(assignedNote).not.toContain('豆豆 (妹妹)');

      // 取消認領傳入空字串仍應正確清空成員前綴
      const unclaimedNote = updateGroupOrderItemMember(assignedNote, 1, '');
      expect(unclaimedNote).toContain('- [x] 幫忙倒垃圾與分類回收 $30');

      // 修改項目時傳入「爸爸 (我)」應正規化寫為「爸爸」
      const editedNote = updateGroupOrderItem(assignedNote, 1, {
        memberName: '爸爸 (我)',
        itemName: '幫忙倒垃圾與分類回收',
        specs: '',
        price: 40,
      });
      expect(editedNote).toContain('- [x] 爸爸：幫忙倒垃圾與分類回收 $40');
      expect(editedNote).not.toContain('(我)');

      // 追加項目時傳入「洋洋 (哥哥)」應正規化寫為「洋洋」
      const appendedNote = appendGroupOrderItem(baseNote, {
        memberName: '洋洋 (哥哥)',
        itemName: '擦餐桌',
        price: 50,
      });
      expect(appendedNote).toContain('- [ ] 洋洋：擦餐桌 $50');
      expect(appendedNote).not.toContain('(哥哥)');

      // 舊記事若同時混有「豆豆」與「豆豆 (妹妹)」，獎勵統計應自動合併為單一「豆豆」
      const mixedNote = `[🧹 家事懸賞]\n- [x] 豆豆：幫忙摺衣服 $30\n- [x] 豆豆 (妹妹)：幫忙倒垃圾與分類回收 $30\n- [x] 洋洋：吸地板 $50`;
      const summary = computeGroupOrderSummary(mixedNote, '家事懸賞');
      expect(summary.memberEarnings).toHaveLength(2);
      expect(summary.memberEarnings[0]).toMatchObject({
        memberName: '豆豆',
        completedCount: 2,
        totalCount: 2,
        totalAmount: 60,
      });
      expect(summary.totalAmount).toBe(110);
    });

    it('findMemberByCollaborativeName 支援以簡稱對應帶角色括號成員，並優先匹配精準全名', () => {
      const members = [
        { id: '1', display_name: '智爸 (爸爸)' },
        { id: '2', display_name: '豆豆 (妹妹)' },
      ];
      expect(findMemberByCollaborativeName(members, '豆豆')?.id).toBe('2');
      expect(findMemberByCollaborativeName(members, '豆豆 (妹妹)')?.id).toBe('2');

      const withExact = [
        { id: '1', display_name: '豆豆 (妹妹)' },
        { id: '2', display_name: '豆豆' },
      ];
      expect(findMemberByCollaborativeName(withExact, '豆豆')?.id).toBe('2');
    });

    it('傳入家庭成員名單時，parseVoteOptionLine、computeGroupOrderSummary 與 toggleGroupOrderVote 應正確解析無 +N 的純人名括號且不誤判分店名稱', () => {
      const knownMemberNames = ['智爸 (爸爸)', '瑩媽 (媽媽)', '洋洋 (哥哥)', '豆豆 (妹妹)'];
      const legacyNote = [
        '[🗳️ 家庭投票] 週日家庭聚餐吃哪間？',
        '議題：週日家庭聚餐吃哪間？',
        '大家點擊下方選項【👍 +1 投票】，拍板後可一鍵轉點餐開團！',
        '- [ ] 鼎泰豐小籠包 (智爸、瑩媽) (💬 瑩媽：想吃排骨蛋炒飯！)',
        '- [ ] 藏壽司抽扭蛋 (洋洋、豆豆)',
        '- [ ] 海底撈火鍋（信義遠百A13店） (瑩媽)',
      ].join('\n');

      const summary = computeGroupOrderSummary(legacyNote, '🗳️ 家庭投票', undefined, knownMemberNames);
      expect(summary.totalVotes).toBe(5);
      expect(summary.voteOptions?.[0]).toMatchObject({
        title: '鼎泰豐小籠包',
        voters: ['智爸', '瑩媽'],
        voteCount: 2,
      });
      expect(summary.voteOptions?.[0].replies?.[0]).toMatchObject({
        memberName: '瑩媽',
        text: '想吃排骨蛋炒飯！',
      });
      expect(summary.voteOptions?.[1]).toMatchObject({
        title: '藏壽司抽扭蛋',
        voters: ['洋洋', '豆豆'],
        voteCount: 2,
      });
      expect(summary.voteOptions?.[2]).toMatchObject({
        title: '海底撈火鍋',
        specs: '信義遠百A13店',
        voters: ['瑩媽'],
        voteCount: 1,
      });

      // 對無 +N 舊格式投票或收回時應轉存標準計票格式，不疊加雙重括號
      const added = toggleGroupOrderVote(legacyNote, 2, '智爸 (爸爸)', knownMemberNames);
      expect(added).toContain('- [ ] 海底撈火鍋（信義遠百A13店）（瑩媽、智爸 +2）');
      const retracted = toggleGroupOrderVote(legacyNote, 0, '智爸', knownMemberNames);
      expect(retracted).toContain('- [ ] 鼎泰豐小籠包（瑩媽 +1）（瑩媽：想吃排骨蛋炒飯！）');
    });

    it('支援考試懸賞、段考懸賞與獎學金關鍵字辨識，並維持一般課業考試與作業備忘不被誤判', () => {
      const scholarshipNote = `第二次段考獎學金\n- [ ] 班排第一 $1000\n- [x] 洋洋：地球科學（100）$100`;
      expect(isGroupOrderMemo('考試懸賞', scholarshipNote)).toBe(true);
      expect(isGroupOrderMemo('段考懸賞', scholarshipNote)).toBe(true);
      expect(isGroupOrderMemo('🏆 獎學金懸賞', '- [ ] 單科 100 分 $100')).toBe(true);

      expect(detectCollaborativeOrderMode('考試懸賞', scholarshipNote)).toBe('chore');
      expect(detectCollaborativeOrderMode('段考懸賞', scholarshipNote)).toBe('chore');
      expect(isScholarshipBountyMemo('段考懸賞', scholarshipNote)).toBe(true);
      expect(isScholarshipBountyMemo('家事懸賞', '- [ ] 倒垃圾 $30')).toBe(false);

      // 應保留看板原標題，不回退成「家庭任務」
      expect(extractStoreNameFromMemo('段考懸賞', scholarshipNote)).toBe('段考懸賞');
      expect(extractStoreNameFromMemo('考試懸賞', '- [ ] 班排第一 $1000')).toBe('考試懸賞');

      // 防回歸：一般課業考試範圍與作業不觸發協作看板
      expect(isGroupOrderMemo('期中考試範圍', '- [ ] 國文 L1-L3\n- [ ] 英文單字')).toBe(false);
      expect(isGroupOrderMemo('數學作業', '- [ ] 習作 P10')).toBe(false);
    });

    it('updateGroupOrderItem 在傳入空字串 memberName 時應正確移除認領人還原為待認領', () => {
      const note = `[🏆 獎學金懸賞]\n- [ ] 智爸：班排第三 $300`;
      const updated = updateGroupOrderItem(note, 0, {
        memberName: '',
        itemName: '班排第三',
        specs: '進步獎',
        price: 300,
      });
      expect(updated).toBe(`[🏆 獎學金懸賞]\n- [ ] 班排第三（進步獎） $300`);
      const parsed = computeGroupOrderSummary(updated, '段考懸賞');
      expect(parsed.items[0].memberName).toBe('');
      expect(parsed.items[0].itemName).toBe('班排第三');
      expect(parsed.items[0].specs).toBe('進步獎');
      expect(parsed.items[0].price).toBe(300);
    });

    it('跨五大看板統一格式：appendGroupOrderItem、parseVoteOptionLine、toggleGroupOrderVote、updateGroupOrderVoteOption 與 formatCollaborativeItemDisplayText 一致運作', () => {
      const baseNote = `[🗳️ 家庭投票] 週日家庭聚餐吃哪間？\n議題：週日家庭聚餐吃哪間？`;
      const appended = appendGroupOrderItem(baseNote, {
        memberName: '',
        itemName: '鍋神',
        specs: '要先訂位',
        price: 123,
        voters: ['智爸 (爸爸)'],
      });
      expect(appended).toContain('- [ ] 鍋神（要先訂位） $123（智爸 +1）');

      const parsed = parseVoteOptionLine('- [ ] 鍋神（要先訂位） $123（智爸 +1）（瑩媽：湯頭很棒）', 0);
      expect(parsed).toMatchObject({
        title: '鍋神',
        specs: '要先訂位',
        price: 123,
        voters: ['智爸'],
        voteCount: 1,
        replies: [{ memberName: '瑩媽', text: '湯頭很棒' }],
      });

      expect(
        formatCollaborativeItemDisplayText({
          title: parsed!.title,
          specs: parsed!.specs,
          price: parsed!.price,
        })
      ).toBe('鍋神（要先訂位） $123');

      expect(
        formatCollaborativeItemDisplayText({
          memberName: '智爸',
          title: '烤玉米',
          specs: '小辣',
          price: 65,
        })
      ).toBe('智爸：烤玉米（小辣） $65');

      // 投票累加與收回時，必須完整保留 specs 與 price，且將投票名單置於留言前
      const addedVote = toggleGroupOrderVote(appended, 0, '瑩媽');
      expect(addedVote).toContain('- [ ] 鍋神（要先訂位） $123（智爸、瑩媽 +2）');

      // 修改 0 票或編輯投票方案時支援同時修改主題、備註說明與參考金額
      const editedOption = updateGroupOrderVoteOption(addedVote, 0, {
        title: '鍋神涮涮鍋',
        specs: '先訂包廂',
        price: 380,
      });
      expect(editedOption).toContain('- [ ] 鍋神涮涮鍋（先訂包廂） $380（智爸、瑩媽 +2）');

      // 轉點餐開團時自動剝除尾端備註與金額，取得乾淨店名
      const converted = convertVoteToFoodOrder('鍋神（要先訂位） $123', appended);
      expect(converted).toContain('[🧋 點餐開團] 店家：鍋神');
      expect(converted).toContain('🎉 全家共識：鍋神（智爸 贊成）');
    });

    it('parseVoteOptionLine 支援自癒舊版誤置尾端金額與連接號格式的提案，且不誤判含數字的備註與店名', () => {
      // 1. 自癒使用者截圖實況：- [ ] 鍋神 - 要先訂位（智爸 +1） $123
      const legacyBugLine = '- [ ] 鍋神 - 要先訂位（智爸 +1） $123';
      const healed = parseVoteOptionLine(legacyBugLine, 0);
      expect(healed).toMatchObject({
        title: '鍋神',
        specs: '要先訂位',
        price: 123,
        voters: ['智爸'],
        voteCount: 1,
      });

      // 經一次投票操作後，自動升級寫回統一標準格式
      const upgraded = toggleGroupOrderVote(legacyBugLine, 0, '瑩媽');
      expect(upgraded).toBe('- [ ] 鍋神（要先訂位） $123（智爸、瑩媽 +2）');

      // 2. 含數字的備註說明（例如 評價4.8星、2人套餐、人均$500）絕不誤判為票數
      const ratingSpec = parseVoteOptionLine('- [ ] 壽司郎（評價4.8星） $450', 0);
      expect(ratingSpec).toMatchObject({
        title: '壽司郎',
        specs: '評價4.8星',
        price: 450,
        voters: [],
        voteCount: 0,
      });

      const comboSpec = parseVoteOptionLine('- [ ] 屋馬燒肉（2人套餐）', 1);
      expect(comboSpec).toMatchObject({
        title: '屋馬燒肉',
        specs: '2人套餐',
        voters: [],
        voteCount: 0,
      });

      const budgetSpec = parseVoteOptionLine('- [ ] 饗食天堂（人均$900）', 2);
      expect(budgetSpec).toMatchObject({
        title: '饗食天堂',
        specs: '人均$900',
        voters: [],
        voteCount: 0,
      });

      // 3. 店名／方案名尾端帶有數字但不具 $ 或 元（如 7-11、方案1）絕不誤判為金額
      const storeWithNum = parseVoteOptionLine('- [ ] 7-11', 0);
      expect(storeWithNum?.title).toBe('7-11');
      expect(storeWithNum?.price).toBeUndefined();

      const planWithNum = parseVoteOptionLine('- [ ] 方案1（下午場）', 1);
      expect(planWithNum).toMatchObject({
        title: '方案1',
        specs: '下午場',
        voteCount: 0,
      });
      expect(planWithNum?.price).toBeUndefined();

      // 4. extractStoreFamilyFavorites 應略過投票與家事記事（避免「拍板後可一鍵轉點餐開團」誤觸發）
      const favFromVote = extractStoreFamilyFavorites('週日家庭聚餐吃哪間？', [
        {
          category: { name: '生活記事' },
          note: `[🗳️ 家庭投票] 週日家庭聚餐吃哪間？\n議題：週日家庭聚餐吃哪間？\n大家點擊下方選項，拍板後可一鍵轉點餐開團！\n- [ ] 鍋神（要先訂位） $123（智爸 +1）`,
        },
      ]);
      expect(favFromVote.familyTopFavorites).toEqual([]);
      expect(favFromVote.memberFavorites).toEqual([]);
    });

    it('支援新內建標籤 🏅 任務獎勵 與 📦 網購包裹，並 100% 向下相容舊標籤與即時徽章變身', () => {
      // 新內建名稱精準辨識
      expect(isGroupOrderMemo('🏅 任務獎勵', '[🏅 任務獎勵]\n- [ ] 洗碗 $50')).toBe(true);
      expect(detectCollaborativeOrderMode('🏅 任務獎勵', '[🏅 任務獎勵]')).toBe('chore');
      expect(isGroupOrderMemo('📦 網購包裹', '[📦 網購包裹]\n- [ ] 7-11 取貨')).toBe(true);
      expect(detectCollaborativeOrderMode('📦 網購包裹', '[📦 網購包裹]')).toBe('parcel');

      // 舊內建名稱 100% 向下相容
      expect(isGroupOrderMemo('🧹 家事懸賞', '[🧹 家事懸賞]\n- [ ] 倒垃圾 $30')).toBe(true);
      expect(detectCollaborativeOrderMode('🧹 家事懸賞', '[🧹 家事懸賞]')).toBe('chore');
      expect(isGroupOrderMemo('📦 網購湊單', '[📦 網購湊單]\n- [ ] 酷澎濕紙巾')).toBe(true);
      expect(detectCollaborativeOrderMode('📦 網購湊單', '[📦 網購湊單]')).toBe('parcel');

      // 一般記事僅含「獎勵」不會誤判為協作看板
      expect(isGroupOrderMemo('公司獎勵金發放', '這個月收到公司獎勵金 2000 元')).toBe(false);
      expect(getCollaborativeBoardBadgeInfo('公司獎勵金發放', '這個月收到公司獎勵金 2000 元')).toBeNull();

      // getCollaborativeBoardBadgeInfo：從任務獎勵自動變身獎學金懸賞榜
      const rewardBadge = getCollaborativeBoardBadgeInfo('任務獎勵', '[🏅 任務獎勵]\n- [ ] 折衣服 $30');
      expect(rewardBadge).toMatchObject({
        mode: 'chore',
        isScholarship: false,
        shortLabel: '⚡ 任務獎勵',
        boardName: '🏅 任務獎勵看板',
      });

      const scholarshipBadge = getCollaborativeBoardBadgeInfo(
        '任務獎勵',
        '[🏅 任務獎勵] 第三次段考\n- [ ] 單科 100 分 $100'
      );
      expect(scholarshipBadge).toMatchObject({
        mode: 'chore',
        isScholarship: true,
        shortLabel: '⚡ 獎學金榜',
        boardName: '🏆 獎學金懸賞榜',
      });

      expect(getCollaborativeBoardBadgeInfo('網購包裹', '[📦 網購包裹]')?.shortLabel).toBe('⚡ 網購包裹');
      expect(getCollaborativeBoardBadgeInfo('採買清單', '[🛒 採買清單]')?.shortLabel).toBe('⚡ 採買清單');
      expect(getCollaborativeBoardBadgeInfo('點餐開團', '[🧋 點餐開團]')?.shortLabel).toBe('⚡ 點餐開團');
      expect(getCollaborativeBoardBadgeInfo('家庭投票', '[🗳️ 家庭投票]')?.shortLabel).toBe('⚡ 家庭投票');
      expect(getCollaborativeBoardBadgeInfo('家庭投票', '[🗳️ 家庭投票]')?.description).toContain('「🏷️ 分類標籤」');
      expect(getCollaborativeBoardBadgeInfo('生活記事', '[💡 靈感筆記] 好點子')).toBeNull();
    });
  });
});
