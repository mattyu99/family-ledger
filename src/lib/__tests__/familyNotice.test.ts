import {
  isGroupOrderMemo,
  detectCollaborativeOrderMode,
  extractStoreNameFromMemo,
  computeGroupOrderSummary,
  parseNoticeBoardSummary,
  toggleNoticeAck,
  setNoticeReply,
  updateNoticeMetaInNote,
  resolveNoticeAckStatus,
  shouldPushFamilyNotice,
  getCollaborativeBoardUiMeta,
  getCollaborativeBoardBadgeInfo,
  generateGroupOrderSettlementNote,
  createGroupOrderPushNotification,
  createGroupOrderAppendPushNotification,
  createGroupOrderUpdatePushNotification,
  buildCollaborativeMemoToast,
  buildCollaborativeBroadcastToast,
} from '../groupOrder';
import { buildHeaderNoticeInfo } from '../headerNotice';
import { buildCompactMemoDisplayData } from '../compactMemoSummary';
import { Profile, Transaction } from '../../types/database';

const MEMBERS: Profile[] = [
  { id: 'u-dad', display_name: '智爸 (爸爸)', avatar_url: '👨', role: 'owner' },
  { id: 'u-mom', display_name: '瑩媽 (媽媽)', avatar_url: '👩', role: 'member' },
  { id: 'u-yang', display_name: '洋洋 (哥哥)', avatar_url: '👦', role: 'member' },
  { id: 'u-dou', display_name: '豆豆 (妹妹)', avatar_url: '👧', role: 'member' },
];

describe('📢 家庭留言協作模式 (notice)', () => {
  describe('辨識與防呆邊界', () => {
    it('即使留言內文出現回診、考試、全聯等排除詞仍準確辨識為 notice', () => {
      const note = '[📢 家庭留言]\n🚨 重要留言\n明天阿公要去回診，下午全聯買牛奶，洋洋記得準備考試。';
      expect(isGroupOrderMemo('📢 家庭留言', note)).toBe(true);
      expect(detectCollaborativeOrderMode('📢 家庭留言', note)).toBe('notice');
      expect(extractStoreNameFromMemo('📢 家庭留言', note)).not.toBe('全聯');
    });

    it('支援 【重要留言】 與 【家庭公告】 標籤且不誤判訪客留言板', () => {
      expect(isGroupOrderMemo('【重要留言】', '停水通知')).toBe(true);
      expect(detectCollaborativeOrderMode('【重要留言】', '停水通知')).toBe('notice');
      expect(detectCollaborativeOrderMode('【家庭公告】', '週末大掃除改到週日')).toBe('notice');

      const guestbookNote =
        '[💌 訪客留言] SWEETHOME 迎賓交流板與許願池 #訪客留言\n- [ ] 試用心得回饋 (台北小智: 好用)';
      expect(isGroupOrderMemo('💌 迎賓留言板', guestbookNote)).toBe(false);
      expect(detectCollaborativeOrderMode('💌 迎賓留言板', guestbookNote)).not.toBe('notice');
    });

    it('getCollaborativeBoardBadgeInfo 回傳正確家庭留言徽章', () => {
      const badge = getCollaborativeBoardBadgeInfo('📢 家庭留言', '[📢 家庭留言]\n今晚不開伙');
      expect(badge?.mode).toBe('notice');
      expect(badge?.boardName).toBe('📢 家庭留言看板');
    });
  });

  describe('parseNoticeBoardSummary / toggleNoticeAck / setNoticeReply / updateNoticeMetaInNote', () => {
    it('正確解析重要標記、指定對象、乾淨正文、已確認名單與補充回覆', () => {
      const raw = [
        '[📢 家庭留言]',
        '🚨 重要留言',
        '🎯 對象：智爸、洋洋',
        '今晚加班晚點回家',
        '備用鑰匙在玄關',
        '- [ ] 確認已收到（智爸 +1）（洋洋：收到，我帶弟弟吃飯！）',
      ].join('\n');

      const summary = parseNoticeBoardSummary(raw, '📢 家庭留言', MEMBERS.map((m) => m.display_name));
      expect(summary.isImportant).toBe(true);
      expect(summary.isAllFamily).toBe(false);
      expect(summary.targetNames).toEqual(['智爸', '洋洋']);
      expect(summary.bodyText).toBe('今晚加班晚點回家\n備用鑰匙在玄關');
      expect(summary.acknowledgedMembers).toEqual(['智爸']);
      expect(summary.replies).toEqual([{ memberName: '洋洋', text: '收到，我帶弟弟吃飯！' }]);
    });

    it('toggleNoticeAck 支援自動補行、稱謂去括號去重、取消簽收且保留回覆', () => {
      const base = '[📢 家庭留言]\n今晚不開伙';
      const afterDadAck = toggleNoticeAck(base, '智爸 (爸爸)');
      expect(afterDadAck).toContain('- [ ] 確認已收到（智爸 +1）');

      const afterReply = setNoticeReply(afterDadAck, '洋洋 (哥哥)', '我要吃牛肉麵！');
      const parsedWithBoth = parseNoticeBoardSummary(afterReply);
      expect(parsedWithBoth.acknowledgedMembers).toEqual(['智爸']);
      expect(parsedWithBoth.replies).toEqual([{ memberName: '洋洋', text: '我要吃牛肉麵！' }]);

      const afterMomAck = toggleNoticeAck(afterReply, '瑩媽 (媽媽)');
      const parsedMom = parseNoticeBoardSummary(afterMomAck);
      expect(parsedMom.acknowledgedMembers).toEqual(['智爸', '瑩媽']);
      expect(parsedMom.replies).toEqual([{ memberName: '洋洋', text: '我要吃牛肉麵！' }]);

      const afterDadUnack = toggleNoticeAck(afterMomAck, '智爸 (我)');
      const parsedUnack = parseNoticeBoardSummary(afterDadUnack);
      expect(parsedUnack.acknowledgedMembers).toEqual(['瑩媽']);
      expect(parsedUnack.replies).toEqual([{ memberName: '洋洋', text: '我要吃牛肉麵！' }]);
    });

    it('updateNoticeMetaInNote 更新重要與對象設定時完整保留正文與簽收行', () => {
      const original = '[📢 家庭留言]\n今晚不開伙\n- [ ] 確認已收到（智爸 +1）';
      const updated = updateNoticeMetaInNote(original, {
        isImportant: true,
        targetNames: ['智爸', '豆豆'],
      });
      const parsed = parseNoticeBoardSummary(updated);
      expect(parsed.isImportant).toBe(true);
      expect(parsed.targetNames).toEqual(['智爸', '豆豆']);
      expect(parsed.bodyText).toBe('今晚不開伙');
      expect(parsed.acknowledgedMembers).toEqual(['智爸']);

      const cleared = updateNoticeMetaInNote(updated, {
        isImportant: false,
        targetNames: [],
      });
      const parsedCleared = parseNoticeBoardSummary(cleared);
      expect(parsedCleared.isImportant).toBe(false);
      expect(parsedCleared.isAllFamily).toBe(true);
      expect(parsedCleared.bodyText).toBe('今晚不開伙');
      expect(parsedCleared.acknowledgedMembers).toEqual(['智爸']);
    });
  });

  describe('resolveNoticeAckStatus 指定對象與全員規則', () => {
    const baseTx = {
      paid_by: 'u-mom',
      creator_id: 'u-mom',
      is_settled: false,
    };

    it('全體家人模式自動排除發佈者本人', () => {
      const notice = parseNoticeBoardSummary('[📢 家庭留言]\n週六大掃除');
      const momView = resolveNoticeAckStatus({ tx: baseTx, notice, members: MEMBERS, currentUser: MEMBERS[1] });
      expect(momView.isCurrentUserSender).toBe(true);
      expect(momView.needsCurrentUserAck).toBe(false);
      expect(momView.requiredMembers).toEqual(['智爸', '洋洋', '豆豆']);

      const dadView = resolveNoticeAckStatus({ tx: baseTx, notice, members: MEMBERS, currentUser: MEMBERS[0] });
      expect(dadView.isCurrentUserTarget).toBe(true);
      expect(dadView.needsCurrentUserAck).toBe(true);
    });

    it('指定對象模式絕不催促非指定成員，且全員簽收後標示 isAllTargetAcked', () => {
      const raw = '[📢 家庭留言]\n🚨 重要留言\n🎯 對象：智爸、洋洋\n幫忙接妹妹';
      const notice = parseNoticeBoardSummary(raw);

      const douView = resolveNoticeAckStatus({ tx: baseTx, notice, members: MEMBERS, currentUser: MEMBERS[3] });
      expect(douView.isCurrentUserTarget).toBe(false);
      expect(douView.needsCurrentUserAck).toBe(false);

      const dadView = resolveNoticeAckStatus({ tx: baseTx, notice, members: MEMBERS, currentUser: MEMBERS[0] });
      expect(dadView.needsCurrentUserAck).toBe(true);

      const allAckedNote = toggleNoticeAck(toggleNoticeAck(raw, '智爸'), '洋洋');
      const allAckedSummary = parseNoticeBoardSummary(allAckedNote);
      const doneStatus = resolveNoticeAckStatus({ tx: baseTx, notice: allAckedSummary, members: MEMBERS, currentUser: MEMBERS[0] });
      expect(doneStatus.isAllTargetAcked).toBe(true);
      expect(doneStatus.needsCurrentUserAck).toBe(false);
    });
  });

  describe('UI 摘要、推播文案與首頁底座防重複整合', () => {
    const noticeTx: Transaction = {
      id: '11111111-1111-4111-8111-111111111111',
      ledger_id: '22222222-2222-4222-8222-222222222222',
      creator_id: 'u-mom',
      paid_by: 'u-mom',
      type: 'memo',
      amount: 0,
      merchant: '📢 家庭留言',
      category_id: 'cat-memo',
      note: '[📢 家庭留言]\n🚨 重要留言\n🎯 對象：智爸、洋洋\n今晚不開伙',
      transacted_at: '2026-12-29T10:00:00.000Z',
      created_at: '2026-12-29T10:00:00.000Z',
      is_settled: false,
      is_reconciled: false,
      reminder_target: 'family',
    };

    it('getCollaborativeBoardUiMeta 與 generateGroupOrderSettlementNote 顯示家庭留言專屬文案', () => {
      const summary = computeGroupOrderSummary(noticeTx.note || '', noticeTx.merchant);
      expect(summary.mode).toBe('notice');
      const uiMeta = getCollaborativeBoardUiMeta(summary);
      expect(uiMeta.icon).toBe('🚨');
      expect(uiMeta.summaryText).toContain('🎯 給 智爸、洋洋');
      expect(uiMeta.summaryText).toContain('👌 0/2 已收到');
      expect(generateGroupOrderSettlementNote(summary)).toBe('家庭留言結案 · 今晚不開伙');
    });

    it('buildHeaderNoticeInfo 不將家庭留言誤判為點餐開團中，且交由專屬 family_notice 底座呈現', () => {
      const info = buildHeaderNoticeInfo({
        transactions: [noticeTx],
        pendingMemos: [],
        pendingBills: [],
        filterMemberId: 'all',
        currentUser: MEMBERS[0],
        members: MEMBERS,
      });
      expect(info.hasInteractiveOrder).toBe(false);
    });

    it('buildCompactMemoDisplayData 依對象狀態回傳待確認／全員收到膠囊、發佈者與全體分母進度', () => {
      const pendingCompact = buildCompactMemoDisplayData({
        item: noticeTx,
        payer: MEMBERS[1],
        currentUser: MEMBERS[0],
        members: MEMBERS,
        context: 'pinned_board',
      });
      expect(pendingCompact.statusBadge?.label).toBe('🚨 待確認');
      expect(pendingCompact.subtitle).toContain('🎯 給 智爸、洋洋');
      expect(pendingCompact.subtitle).toContain('👌 0/2 已收到');
      expect(pendingCompact.ownerLabel).toBe('👩 瑩媽');

      const allFamilyNotice: Transaction = {
        ...noticeTx,
        note: '[📢 家庭留言]\n週六停水記得先裝水',
      };
      const allFamilyCompact = buildCompactMemoDisplayData({
        item: allFamilyNotice,
        payer: MEMBERS[1],
        currentUser: MEMBERS[0],
        members: MEMBERS,
        context: 'pinned_board',
      });
      expect(allFamilyCompact.subtitle).toBe('🌐 全體家人 · 👌 0/3 已收到');
      expect(allFamilyCompact.ownerLabel).toBe('👩 瑩媽');

      const settledNote = toggleNoticeAck(toggleNoticeAck(noticeTx.note || '', '智爸'), '洋洋');
      const doneCompact = buildCompactMemoDisplayData({
        item: { ...noticeTx, note: settledNote },
        payer: MEMBERS[1],
        currentUser: MEMBERS[0],
        members: MEMBERS,
        context: 'pinned_board',
      });
      expect(doneCompact.statusBadge?.label).toBe('✅ 全員收到');
    });

    it('推播建構函式產生家庭留言親切文案', () => {
      const created = createGroupOrderPushNotification({
        mode: 'notice',
        senderName: '瑩媽',
        isImportant: true,
        bodySnippet: '今晚不開伙',
      });
      expect(created.title).toContain('🚨 瑩媽 發佈重要家庭留言');
      expect(created.body).toBe('今晚不開伙');

      const acked = createGroupOrderAppendPushNotification({
        mode: 'notice',
        senderName: '智爸',
        storeName: '今晚不開伙',
        item: { itemName: '確認已收到' },
      });
      expect(acked.title).toContain('👌 智爸 已收到');

      const cancelled = createGroupOrderUpdatePushNotification({
        mode: 'notice',
        senderName: '智爸',
        storeName: '今晚不開伙',
        action: 'delete',
        item: { itemName: '確認已收到' },
      });
      expect(cancelled.title).toContain('已取消');
    });

    it('shouldPushFamilyNotice 區分一般與重要留言的推播與橫幅分級', () => {
      const normalNotice = parseNoticeBoardSummary('[📢 家庭留言]\n週六停水記得先裝水');
      const importantNotice = parseNoticeBoardSummary('[📢 家庭留言]\n🚨 重要留言\n今晚不開伙');
      expect(shouldPushFamilyNotice(normalNotice)).toBe(false);
      expect(shouldPushFamilyNotice(importantNotice)).toBe(true);
      expect(shouldPushFamilyNotice(null)).toBe(false);
    });

    it('buildCollaborativeMemoToast 針對六大看板產生正確標題與圖示（家庭留言絕不誤顯示點餐開團）', () => {
      const normalNotice = parseNoticeBoardSummary('[📢 家庭留言]\n今晚不開伙');
      const importantNotice = parseNoticeBoardSummary('[📢 家庭留言]\n🚨 重要留言\n今晚不開伙');

      const noticeInsert = buildCollaborativeMemoToast({
        action: 'insert',
        mode: 'notice',
        actorName: '瑩媽',
        memoTitle: '家庭留言',
        cleanContent: '今晚不開伙',
        noticeInfo: importantNotice,
      });
      expect(noticeInsert.avatar).toBe('🚨');
      expect(noticeInsert.title).toBe('🚨 瑩媽 發佈重要家庭留言！');
      expect(noticeInsert.title).not.toContain('點餐開團');

      const noticeNormalInsert = buildCollaborativeMemoToast({
        action: 'insert',
        mode: 'notice',
        actorName: '瑩媽',
        memoTitle: '家庭留言',
        cleanContent: '今晚不開伙',
        noticeInfo: normalNotice,
      });
      expect(noticeNormalInsert.avatar).toBe('📢');
      expect(noticeNormalInsert.title).toBe('📢 瑩媽 發佈了家庭留言');

      const noticeUpdate = buildCollaborativeMemoToast({
        action: 'update',
        mode: 'notice',
        actorName: '瑩媽',
        memoTitle: '家庭留言',
        cleanContent: '今晚不開伙',
        noticeInfo: importantNotice,
      });
      expect(noticeUpdate.avatar).toBe('🚨');
      expect(noticeUpdate.title).toBe('🚨 瑩媽 更新了重要家庭留言');
      expect(noticeUpdate.title).not.toContain('點餐開團');

      const noticeNormalUpdate = buildCollaborativeMemoToast({
        action: 'update',
        mode: 'notice',
        actorName: '瑩媽',
        memoTitle: '家庭留言',
        cleanContent: '今晚不開伙',
        noticeInfo: normalNotice,
      });
      expect(noticeNormalUpdate.avatar).toBe('📢');
      expect(noticeNormalUpdate.title).toBe('📢 瑩媽 更新了家庭留言');
      expect(noticeNormalUpdate.title).not.toContain('點餐開團');

      const food = buildCollaborativeMemoToast({
        action: 'update',
        mode: 'food',
        actorName: '智爸',
        memoTitle: '50嵐開團',
        cleanContent: '珍奶半糖少冰',
      });
      expect(food.title).toBe('🧋 智爸 更新了點餐開團');

      const grocery = buildCollaborativeMemoToast({
        action: 'insert',
        mode: 'grocery',
        actorName: '瑩媽',
        memoTitle: '全聯採買',
        cleanContent: '鮮奶',
      });
      expect(grocery.title).toBe('🛒 瑩媽 發起了賣場採買！');

      const parcel = buildCollaborativeMemoToast({
        action: 'update',
        mode: 'parcel',
        actorName: '洋洋',
        memoTitle: '蝦皮包裹',
        cleanContent: '7-11 到貨',
      });
      expect(parcel.title).toBe('📦 洋洋 更新了網購包裹清單');

      const chore = buildCollaborativeMemoToast({
        action: 'insert',
        mode: 'chore',
        actorName: '智爸',
        memoTitle: '家事任務',
        cleanContent: '倒垃圾',
      });
      expect(chore.title).toBe('🧹 智爸 發起了任務獎勵！');

      const scholarship = buildCollaborativeMemoToast({
        action: 'update',
        mode: 'chore',
        actorName: '智爸',
        memoTitle: '期中考獎學金',
        cleanContent: '數學 95 分',
        isScholarship: true,
      });
      expect(scholarship.avatar).toBe('🏆');
      expect(scholarship.title).toBe('🏆 智爸 更新了獎學金目標');

      const vote = buildCollaborativeMemoToast({
        action: 'update',
        mode: 'vote',
        actorName: '豆豆',
        memoTitle: '週末晚餐',
        cleanContent: '火鍋 vs 燒肉',
      });
      expect(vote.title).toBe('🗳️ 豆豆 更新了家庭投票');
    });

    it('buildCollaborativeBroadcastToast 針對家庭留言簽收/回覆與各看板異動產生正確文案', () => {
      const ack = buildCollaborativeBroadcastToast({
        kind: 'append',
        mode: 'notice',
        actorName: '智爸',
        item: { memberName: '智爸', itemName: '確認已收到' },
      });
      expect(ack.avatar).toBe('👌');
      expect(ack.title).toBe('👌 智爸 已收到家庭留言');
      expect(ack.toastType).toBe('update');

      const reply = buildCollaborativeBroadcastToast({
        kind: 'append',
        mode: 'notice',
        actorName: '洋洋',
        item: { memberName: '洋洋', itemName: '我晚點順便買飲料' },
      });
      expect(reply.avatar).toBe('💬');
      expect(reply.title).toBe('💬 洋洋 回覆了家庭留言');
      expect(reply.message).toBe('「我晚點順便買飲料」');
      expect(reply.toastType).toBe('insert');

      const groceryAdd = buildCollaborativeBroadcastToast({
        kind: 'append',
        mode: 'grocery',
        actorName: '瑩媽',
        item: { memberName: '瑩媽', itemName: '雞蛋', specs: '1盒', price: 65 },
      });
      expect(groceryAdd.title).toBe('🛒 瑩媽 追加了採買項目！');
      expect(groceryAdd.message).toBe('「瑩媽：雞蛋 (1盒) $65」');

      const parcelUpdate = buildCollaborativeBroadcastToast({
        kind: 'update',
        mode: 'parcel',
        actorName: '洋洋',
        item: { itemName: '藍牙耳機', specs: '已取件' },
      });
      expect(parcelUpdate.title).toBe('📦 洋洋 更正了網購包裹！');

      const choreDelete = buildCollaborativeBroadcastToast({
        kind: 'delete',
        mode: 'chore',
        actorName: '豆豆',
        item: { itemName: '擦桌子' },
      });
      expect(choreDelete.avatar).toBe('🗑️');
      expect(choreDelete.title).toBe('🗑️ 豆豆 取消了任務項目');

      const voteAdd = buildCollaborativeBroadcastToast({
        kind: 'append',
        mode: 'vote',
        actorName: '豆豆',
        item: { itemName: '壽司郎' },
      });
      expect(voteAdd.title).toBe('🗳️ 豆豆 新增了投票提案！');

      const foodAdd = buildCollaborativeBroadcastToast({
        kind: 'append',
        mode: 'food',
        actorName: '智爸',
        item: { memberName: '智爸', itemName: '四季春', specs: '無糖去冰', price: 35 },
      });
      expect(foodAdd.title).toBe('🧋 智爸 報單加一！');
    });
  });
});
