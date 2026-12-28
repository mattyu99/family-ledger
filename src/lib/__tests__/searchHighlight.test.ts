import {
  extractMemoMatchSnippet,
  extractSingleLineMatchSnippet,
  splitTextByHighlight,
} from '../searchHighlight';

describe('searchHighlight', () => {
  describe('splitTextByHighlight', () => {
    it('支援不分大小寫切分高亮片段', () => {
      const segs = splitTextByHighlight('全聯 PXPay 買鮮奶與 pxpay 回饋', 'pxpay');
      expect(segs).toEqual([
        { text: '全聯 ', matched: false },
        { text: 'PXPay', matched: true },
        { text: ' 買鮮奶與 ', matched: false },
        { text: 'pxpay', matched: true },
        { text: ' 回饋', matched: false },
      ]);
    });

    it('安全跳脫正則特殊字元不拋錯', () => {
      const segs = splitTextByHighlight('優惠價 $100 (1)+回饋', '$100 (1)+');
      expect(segs).toEqual([
        { text: '優惠價 ', matched: false },
        { text: '$100 (1)+', matched: true },
        { text: '回饋', matched: false },
      ]);
    });

    it('空關鍵字或無命中回傳單一未高亮片段', () => {
      expect(splitTextByHighlight('台灣中油直營站', '')).toEqual([
        { text: '台灣中油直營站', matched: false },
      ]);
      expect(splitTextByHighlight('台灣中油直營站', '鮮奶')).toEqual([
        { text: '台灣中油直營站', matched: false },
      ]);
    });
  });

  describe('extractSingleLineMatchSnippet', () => {
    it('長發票明細後段命中時自動截取關鍵字前 8 字並加上省略號', () => {
      const longNote = '雞蛋一盒、吐司兩包、青菜一把、豆漿無糖、優格原味、光泉全脂鮮奶兩瓶、衛生紙';
      const snippet = extractSingleLineMatchSnippet(longNote, '鮮奶', 8);
      expect(snippet).toBe('…格原味、光泉全脂鮮奶兩瓶、衛生紙');
    });

    it('命中位置在前段時直接保留原文不加省略號', () => {
      const note = '買鮮奶與麵包';
      expect(extractSingleLineMatchSnippet(note, '鮮奶', 8)).toBe(note);
    });

    it('未命中時回傳 null', () => {
      expect(extractSingleLineMatchSnippet('全家晚餐聚餐', '鮮奶', 8)).toBeNull();
    });
  });

  describe('extractMemoMatchSnippet', () => {
    it('摘錄記事第 3 行子清單命中片段，並剝除中繼標籤、UUID 與方框前綴', () => {
      const rawNote =
        '[memo|done:11111111-1111-4111-8111-111111111111][remind:2026-12-28] [🩺 健康用藥] 媽媽慢箋領藥\n- [ ] 攜帶健保卡與處方箋\n- [ ] 確認降血壓藥剩餘數量是否足夠';
      const snippet = extractMemoMatchSnippet(rawNote, '血壓藥', '媽媽慢箋領藥');
      expect(snippet).toBe('🔍 確認降血壓藥剩餘數量是否足夠');
      expect(snippet).not.toContain('memo|');
      expect(snippet).not.toContain('11111111');
      expect(snippet).not.toContain('[ ]');
    });

    it('標題已包含關鍵字時回傳 null 避免重複覆寫副標題', () => {
      const rawNote = '[🩺 健康用藥] 媽媽慢箋領藥\n- [ ] 攜帶健保卡';
      expect(extractMemoMatchSnippet(rawNote, '慢箋', '媽媽慢箋領藥')).toBeNull();
    });

    it('空關鍵字或未命中回傳 null', () => {
      expect(extractMemoMatchSnippet('攜帶健保卡', '')).toBeNull();
      expect(extractMemoMatchSnippet('攜帶健保卡', '鮮奶')).toBeNull();
    });
  });
});
