import {
  extractDateFromText,
  offsetDateYmd,
  getItemDueDateBadge,
  computeNextRelayReminderDate,
  analyzeMemoRelaySchedule,
  getSmartMemoRelaySuggestion,
} from '../dateParser';

describe('智慧日期解析引擎 (dateParser)', () => {
  // 固定參考基準日為 2026-11-12 (週四)
  const baseRefDate = new Date(2026, 10, 12, 12, 0, 0); // 10 = 11月

  describe('民國年格式辨識', () => {
    it('能精確辨識使用者截圖真實案例：智116/1/9早28號心臟科', () => {
      const res = extractDateFromText('智116/1/9早28號心臟科', baseRefDate);
      expect(res).not.toBeNull();
      expect(res?.formattedYmd).toBe('2027-01-09');
      expect(res?.year).toBe(2027);
      expect(res?.month).toBe(1);
      expect(res?.day).toBe(9);
      expect(res?.isRocYear).toBe(true);
    });

    it('能辨識：116/1/29洋長庚心智科回診', () => {
      const res = extractDateFromText('116/1/29洋長庚心智科回診', baseRefDate);
      expect(res).not.toBeNull();
      expect(res?.formattedYmd).toBe('2027-01-29');
    });

    it('能辨識慢箋民國年：115/11/8第2次慢箋 與 115/12/6第3次慢箋', () => {
      const res1 = extractDateFromText('115/11/8第2次慢箋', baseRefDate);
      expect(res1?.formattedYmd).toBe('2026-11-08');

      const res2 = extractDateFromText('115/12/6第3次慢箋', baseRefDate);
      expect(res2?.formattedYmd).toBe('2026-12-06');
    });

    it('多重日期出現時，優先抓取最前面的主標題日期 (主事件優先)', () => {
      const note = `智116/1/9早28號心臟科\n115/11/8第2次慢箋\n115/12/6第3次慢箋`;
      const res = extractDateFromText(note, baseRefDate);
      expect(res?.formattedYmd).toBe('2027-01-09');
    });
  });

  describe('月/日簡寫與跨年自動推導', () => {
    it('今年尚未過去的月份採用今年：12/9晚天成回診 ➔ 2026-12-09', () => {
      const res = extractDateFromText('12/9晚天成回診', baseRefDate);
      expect(res?.formattedYmd).toBe('2026-12-09');
    });

    it('近期過去的日期應視為逾期而非明年：基準日11/12時 11/11考歷史 ➔ 2026-11-11 (逾期1天)', () => {
      const res = extractDateFromText('11/11考歷史', baseRefDate);
      expect(res).not.toBeNull();
      expect(res?.formattedYmd).toBe('2026-11-11');
      expect(res?.year).toBe(2026);

      // 驗證倒數標籤為逾期 1 天，絕非還有 364 天
      const badge = getItemDueDateBadge('11/11考歷史', false, baseRefDate);
      expect(badge?.diffDays).toBe(-1);
      expect(badge?.isOverdue).toBe(true);
      expect(badge?.text).toBe('11/11 逾期1天');
    });

    it('今年已過去的遠端月份自動跨至隔年：1/9回診 ➔ 2027-01-09', () => {
      const res = extractDateFromText('1/9回診拿藥', baseRefDate);
      expect(res?.formattedYmd).toBe('2027-01-09');
    });

    it('支援中文月日：12月9號下午回診 ➔ 2026-12-09', () => {
      const res = extractDateFromText('12月9號下午回診', baseRefDate);
      expect(res?.formattedYmd).toBe('2026-12-09');
    });
  });

  describe('相對日期詞', () => {
    it('明天 ➔ 2026-11-13', () => {
      const res = extractDateFromText('明天下午要去銀行換存摺', baseRefDate);
      expect(res?.formattedYmd).toBe('2026-11-13');
    });

    it('後天 ➔ 2026-11-14', () => {
      const res = extractDateFromText('後天記得繳水電費', baseRefDate);
      expect(res?.formattedYmd).toBe('2026-11-14');
    });

    it('時間錨定測試：11/12 寫的「後天」，到了 11/13 看會正確顯示「明天到期」，到了 11/14 顯示「今天到期」，絕不漂移', () => {
      const anchorDate = '2026-11-12'; // 11/12 記的

      // 1. 11/12 當天看：還有 2 天
      const badgeDay1 = getItemDueDateBadge('後天記得繳水電費', false, new Date(2026, 10, 12), false, anchorDate);
      expect(badgeDay1?.formattedYmd).toBe('2026-11-14');
      expect(badgeDay1?.diffDays).toBe(2);
      expect(badgeDay1?.text).toBe('11/14 還有2天');

      // 2. 到了隔天 11/13 看：明天到期 (diffDays: 1)
      const badgeDay2 = getItemDueDateBadge('後天記得繳水電費', false, new Date(2026, 10, 13), false, anchorDate);
      expect(badgeDay2?.formattedYmd).toBe('2026-11-14');
      expect(badgeDay2?.diffDays).toBe(1);
      expect(badgeDay2?.text).toBe('11/14 明天到期');

      // 3. 到了後天 11/14 看：今天到期 (diffDays: 0)
      const badgeDay3 = getItemDueDateBadge('後天記得繳水電費', false, new Date(2026, 10, 14), false, anchorDate);
      expect(badgeDay3?.formattedYmd).toBe('2026-11-14');
      expect(badgeDay3?.diffDays).toBe(0);
      expect(badgeDay3?.text).toBe('11/14 今天到期');

      // 4. 到了大後天 11/15 看：逾期 1 天 (diffDays: -1)
      const badgeDay4 = getItemDueDateBadge('後天記得繳水電費', false, new Date(2026, 10, 15), false, anchorDate);
      expect(badgeDay4?.formattedYmd).toBe('2026-11-14');
      expect(badgeDay4?.diffDays).toBe(-1);
      expect(badgeDay4?.isOverdue).toBe(true);
      expect(badgeDay4?.text).toBe('11/14 逾期1天');
    });

    it('大後天 ➔ 2026-11-15', () => {
      const res = extractDateFromText('大後天全家聚餐', baseRefDate);
      expect(res?.formattedYmd).toBe('2026-11-15');
    });
  });

  describe('防呆與序號排除', () => {
    it('課業課次與生字範圍絕不誤判為日期：2-3生', () => {
      const res = extractDateFromText('2-3生', baseRefDate);
      expect(res).toBeNull();

      const badge = getItemDueDateBadge('2-3生', true, baseRefDate);
      expect(badge).toBeNull();
    });

    it('課業頁數與題號範圍不誤判：1-3題、5-6頁', () => {
      expect(extractDateFromText('1-3題', baseRefDate)).toBeNull();
      expect(extractDateFromText('5-6頁', baseRefDate)).toBeNull();
    });

    it('混合日期與作業範圍能精準抓取日期：11/9佳句1-3 ➔ 2026-11-09', () => {
      const res = extractDateFromText('11/9佳句1-3', baseRefDate);
      expect(res).not.toBeNull();
      expect(res?.formattedYmd).toBe('2026-11-09');
    });

    it('純號碼牌或序號不應誤判為日期：門診抽到28號', () => {
      const res = extractDateFromText('門診抽到28號', baseRefDate);
      expect(res).toBeNull();
    });

    it('純金額不應誤判為日期：買菜 100元', () => {
      const res = extractDateFromText('買菜 100元', baseRefDate);
      expect(res).toBeNull();
    });
  });

  describe('offsetDateYmd 提前天數計算', () => {
    it('提前1天', () => {
      expect(offsetDateYmd('2027-01-09', -1)).toBe('2027-01-08');
    });

    it('提前3天', () => {
      expect(offsetDateYmd('2027-01-09', -3)).toBe('2027-01-06');
    });

    it('跨月提前：2027-01-01 提前1天 ➔ 2026-12-31', () => {
      expect(offsetDateYmd('2027-01-01', -1)).toBe('2026-12-31');
    });
  });

  describe('getItemDueDateBadge 子項目動態彩色倒數標籤', () => {
    it('逾期項目：115/11/8 (基準日 11/12) ➔ 逾期 4 天 (紅標)', () => {
      const badge = getItemDueDateBadge('115/11/8第2次慢箋', false, baseRefDate);
      expect(badge).not.toBeNull();
      expect(badge?.isOverdue).toBe(true);
      expect(badge?.text).toContain('逾期4天');
      expect(badge?.formattedYmd).toBe('2026-11-08');
    });

    it('今天到期項目', () => {
      const badge = getItemDueDateBadge('今天回診拿報告', false, baseRefDate);
      expect(badge).not.toBeNull();
      expect(badge?.text).toContain('今天到期');
    });

    it('未來項目：115/12/6 ➔ 還有 24 天', () => {
      const badge = getItemDueDateBadge('115/12/6第3次慢箋', false, baseRefDate);
      expect(badge).not.toBeNull();
      expect(badge?.isOverdue).toBe(false);
      expect(badge?.text).toContain('還有24天');
      expect(badge?.formattedYmd).toBe('2026-12-06');
    });

    it('已完成打勾項目：標示勾選圖示與原日期', () => {
      const badge = getItemDueDateBadge('115/11/8第2次慢箋', true, baseRefDate);
      expect(badge).not.toBeNull();
      expect(badge?.text).toBe('11/8 ✓');
    });

    it('無日期項目：回傳 null', () => {
      const badge = getItemDueDateBadge('買一公升鮮乳', false, baseRefDate);
      expect(badge).toBeNull();
    });
  });

  describe('computeNextRelayReminderDate 接力式推進提醒', () => {
    const rawNote = `智116/1/9早28號心臟科\n[ ] 115/11/8第2次慢箋\n[ ] 115/12/6第3次慢箋`;

    it('子項目皆未打勾時，提醒最早的第2次慢箋 2026-11-08', () => {
      const nextDate = computeNextRelayReminderDate(rawNote, baseRefDate);
      expect(nextDate).toBe('2026-11-08');
    });

    it('第2次慢箋打勾後，自動推進到第3次慢箋 2026-12-06', () => {
      const noteStep2 = `智116/1/9早28號心臟科\n[x] 115/11/8第2次慢箋\n[ ] 115/12/6第3次慢箋`;
      const nextDate = computeNextRelayReminderDate(noteStep2, baseRefDate);
      expect(nextDate).toBe('2026-12-06');
    });

    it('慢箋全部領完打勾後，自動推進到最終回診看診日 2027-01-09', () => {
      const noteStep3 = `智116/1/9早28號心臟科\n[x] 115/11/8第2次慢箋\n[x] 115/12/6第3次慢箋`;
      const nextDate = computeNextRelayReminderDate(noteStep3, baseRefDate);
      expect(nextDate).toBe('2027-01-09');
    });

    it('支援套用每站提前天數偏移量（提前 1 天與提前 3 天）', () => {
      expect(computeNextRelayReminderDate(rawNote, baseRefDate, undefined, -1)).toBe('2026-11-07');
      expect(computeNextRelayReminderDate(rawNote, baseRefDate, undefined, -3)).toBe('2026-11-05');

      const noteStep3 = `智116/1/9早28號心臟科\n[x] 115/11/8第2次慢箋\n[x] 115/12/6第3次慢箋`;
      expect(computeNextRelayReminderDate(noteStep3, baseRefDate, undefined, -1)).toBe('2027-01-08');
    });
  });

  describe('analyzeMemoRelaySchedule 接力路線與偵測分析', () => {
    it('有帶日期子項目時應依日期由早到晚排序並附帶標題終點站', () => {
      const note = `[💊 慢箋接力] 智116/1/9早28號心臟科\n- [ ] 115/12/6第3次慢箋\n- [ ] 115/11/8第2次慢箋`;
      const schedule = analyzeMemoRelaySchedule(note, baseRefDate);
      expect(schedule.hasDatedChecklistItems).toBe(true);
      expect(schedule.canRelay).toBe(true);
      expect(schedule.pendingStops.map(s => s.ymd)).toEqual(['2026-11-08', '2026-12-06']);
      expect(schedule.pendingStops[0].shortDate).toBe('11/8');
      expect(schedule.headerStop?.ymd).toBe('2027-01-09');
      expect(schedule.nextStop?.ymd).toBe('2026-11-08');
      expect(schedule.nextDateYmd).toBe('2026-11-08');
    });

    it('子項目皆已完成時，nextStop 應推進回主標題站', () => {
      const note = `[💊 慢箋接力] 智116/1/9早28號心臟科\n- [x] 115/11/8第2次慢箋\n- [x] 115/12/6第3次慢箋`;
      const schedule = analyzeMemoRelaySchedule(note, baseRefDate);
      expect(schedule.hasDatedChecklistItems).toBe(true);
      expect(schedule.pendingStops.length).toBe(0);
      expect(schedule.completedStops.length).toBe(2);
      expect(schedule.nextStop?.isHeader).toBe(true);
      expect(schedule.nextDateYmd).toBe('2027-01-09');
    });

    it('僅單一帶日期子項目（無主標題日期或與主標題同日）時，hasDatedChecklistItems 為 true 但 canRelay 為 false', () => {
      const singleNote = '- [ ] 智星辰牙醫116/1/19晚8：30';
      const singleSchedule = analyzeMemoRelaySchedule(singleNote, baseRefDate);
      expect(singleSchedule.hasDatedChecklistItems).toBe(true);
      expect(singleSchedule.canRelay).toBe(false);

      const sameDayNote = '116/1/19 牙醫\n- [ ] 116/1/19 洗牙';
      const sameDaySchedule = analyzeMemoRelaySchedule(sameDayNote, baseRefDate);
      expect(sameDaySchedule.hasDatedChecklistItems).toBe(true);
      expect(sameDaySchedule.canRelay).toBe(false);
    });

    it('純文字記事或子項目不含日期時，hasDatedChecklistItems 與 canRelay 皆應為 false', () => {
      const plainNote = `[📅 行程安排] 12/25 聖誕聚餐`;
      const plainSchedule = analyzeMemoRelaySchedule(plainNote, baseRefDate);
      expect(plainSchedule.hasDatedChecklistItems).toBe(false);
      expect(plainSchedule.canRelay).toBe(false);

      const noDateChecklist = `[🛒 採買清單]\n- [ ] 鮮奶\n- [ ] 雞蛋`;
      const noDateSchedule = analyzeMemoRelaySchedule(noDateChecklist, baseRefDate);
      expect(noDateSchedule.hasDatedChecklistItems).toBe(false);
      expect(noDateSchedule.canRelay).toBe(false);
    });
  });

  describe('getSmartMemoRelaySuggestion 智慧接力引導判斷', () => {
    const clinicNote = [
      '116/6/7晚家醫科34號',
      '- [ ] 116/5/28抽血',
      '- [ ] 明天排頸部超音波門診211/復興大樓3樓1號',
      '- [ ] 排B肝追蹤',
    ].join('\n');
    const clinicAnchor = new Date(2026, 11, 14, 10, 0, 0); // 2026-12-14
    const clinicRef = new Date(2026, 11, 15, 10, 0, 0);    // 2026-12-15

    it('回診多站範例：子項目 12/15 早於主提醒 2027-06-07 時，editor 與 card 皆回傳 earlier_subitem', () => {
      const editorRes = getSmartMemoRelaySuggestion({
        note: clinicNote,
        reminderDate: '2027-06-07',
        isRelayEnabled: false,
        isCompleted: false,
        isGroupOrder: false,
        referenceDate: clinicRef,
        anchorDate: clinicAnchor,
        context: 'editor',
      });
      const cardRes = getSmartMemoRelaySuggestion({
        note: clinicNote,
        reminderDate: '2027-06-07',
        isRelayEnabled: false,
        isCompleted: false,
        isGroupOrder: false,
        referenceDate: clinicRef,
        anchorDate: clinicAnchor,
        context: 'card',
      });

      expect(editorRes).toEqual({
        reason: 'earlier_subitem',
        earliestPendingYmd: '2026-12-15',
        earliestPendingShortDate: '12/15',
        routePreview: '12/15 → 5/28 → 6/7',
        stopCount: 3,
      });
      expect(cardRes).toEqual(editorRes);
    });

    it('兩站子項目但尚未設提醒日：editor 回傳 multi_stop，card 不打擾純備忘回傳 null', () => {
      const twoStopNote = '- [ ] 11/15 預約洗牙\n- [ ] 11/20 回診洗牙';
      const editorRes = getSmartMemoRelaySuggestion({
        note: twoStopNote,
        reminderDate: '',
        referenceDate: baseRefDate,
        context: 'editor',
      });
      const cardRes = getSmartMemoRelaySuggestion({
        note: twoStopNote,
        reminderDate: '',
        referenceDate: baseRefDate,
        context: 'card',
      });

      expect(editorRes?.reason).toBe('multi_stop');
      expect(editorRes?.earliestPendingYmd).toBe('2026-11-15');
      expect(editorRes?.routePreview).toBe('11/15 → 11/20');
      expect(cardRes).toBeNull();
    });

    it('已開啟接力、已辦妥或協作看板時皆應回傳 null', () => {
      expect(
        getSmartMemoRelaySuggestion({
          note: clinicNote,
          reminderDate: '2027-06-07',
          isRelayEnabled: true,
          referenceDate: clinicRef,
          anchorDate: clinicAnchor,
          context: 'card',
        })
      ).toBeNull();

      expect(
        getSmartMemoRelaySuggestion({
          note: clinicNote,
          reminderDate: '2027-06-07',
          isCompleted: true,
          referenceDate: clinicRef,
          anchorDate: clinicAnchor,
          context: 'card',
        })
      ).toBeNull();

      expect(
        getSmartMemoRelaySuggestion({
          note: clinicNote,
          reminderDate: '2027-06-07',
          isGroupOrder: true,
          referenceDate: clinicRef,
          anchorDate: clinicAnchor,
          context: 'editor',
        })
      ).toBeNull();
    });

    it('超過 30 天前的歷史紀錄日期應防護不誤觸', () => {
      const oldHistoryNote = '115/11/20 皮膚科複診\n- [ ] 114/5/10 吃藥起疹子';
      expect(
        getSmartMemoRelaySuggestion({
          note: oldHistoryNote,
          reminderDate: '2026-11-20',
          referenceDate: baseRefDate,
          context: 'editor',
        })
      ).toBeNull();
      expect(
        getSmartMemoRelaySuggestion({
          note: oldHistoryNote,
          reminderDate: '2026-11-20',
          referenceDate: baseRefDate,
          context: 'card',
        })
      ).toBeNull();
    });

    it('固定提醒日已經早於或等於最早子項目時，card 回傳 null，多站時 editor 仍回傳 multi_stop', () => {
      const cardRes = getSmartMemoRelaySuggestion({
        note: clinicNote,
        reminderDate: '2026-12-15',
        referenceDate: clinicRef,
        anchorDate: clinicAnchor,
        context: 'card',
      });
      const editorRes = getSmartMemoRelaySuggestion({
        note: clinicNote,
        reminderDate: '2026-12-15',
        referenceDate: clinicRef,
        anchorDate: clinicAnchor,
        context: 'editor',
      });
      expect(cardRes).toBeNull();
      expect(editorRes?.reason).toBe('multi_stop');
    });

    it('僅單一帶日期子項目且無主文日期與提醒日時，editor 與 card 皆回傳 null', () => {
      const singleStopNote = '買菜備忘\n- [ ] 11/15 買蘋果';
      expect(
        getSmartMemoRelaySuggestion({
          note: singleStopNote,
          reminderDate: '',
          referenceDate: baseRefDate,
          context: 'editor',
        })
      ).toBeNull();
      expect(
        getSmartMemoRelaySuggestion({
          note: singleStopNote,
          reminderDate: '',
          referenceDate: baseRefDate,
          context: 'card',
        })
      ).toBeNull();
    });

    it('僅單一帶日期子項目且固定提醒日較晚時，editor 與 card 皆不應提示多站接力', () => {
      const singleStopNote = '- [ ] 11/15 買蘋果';
      expect(
        getSmartMemoRelaySuggestion({
          note: singleStopNote,
          reminderDate: '2026-11-20',
          referenceDate: baseRefDate,
          context: 'editor',
        })
      ).toBeNull();
      expect(
        getSmartMemoRelaySuggestion({
          note: singleStopNote,
          reminderDate: '2026-11-20',
          referenceDate: baseRefDate,
          context: 'card',
        })
      ).toBeNull();
    });
  });
});
