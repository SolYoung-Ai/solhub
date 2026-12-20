const store = require('../../utils/store');

const app = getApp();

const GROUP_ORDER = ['ai', 'design', 'create', 'dev', 'work', 'utility', 'fun', 'personal'];
const GROUP_LABELS = {
  ai: 'AI',
  design: '设计',
  create: '创作',
  dev: '开发',
  work: '效率',
  utility: '在线工具',
  fun: '娱乐',
  personal: '个人与增长',
};
const PAGE_SIZE = 20;

Page({
  data: {
    loading: true,
    error: '',
    keyword: '',
    kind: 'all',
    group: 'all',
    maker: 'all',
    kindTabs: [],
    groups: [],
    makers: [
      { key: 'all', label: '全部' },
      { key: 'indie', label: '独立开发者' },
      { key: 'company', label: '平台工具' },
    ],
    shown: [],
    filteredCount: 0,
    hasMore: false,
  },

  onLoad() {
    this.all = [];
    this.filtered = [];
    this.limit = PAGE_SIZE;
    this.load(false);
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1 });
    }
    const pending = app.globalData.pendingSearch;
    if (pending !== null && pending !== undefined) {
      app.globalData.pendingSearch = null;
      this.limit = PAGE_SIZE;
      this.setData(
        {
          keyword: String(pending || ''),
          kind: 'all',
          group: 'all',
          maker: 'all',
        },
        () => {
          if (this.all.length) this.applyFilters();
        }
      );
    }
  },

  load(force) {
    this.setData({ error: '' });
    return store
      .getCatalog(force)
      .then((list) => {
        this.all = list || [];
        const kindCounts = { all: this.all.length, site: 0, tool: 0 };
        const groupCounts = {};
        this.all.forEach((p) => {
          if (p.kind === 'tool') kindCounts.tool += 1;
          else kindCounts.site += 1;
          if (p.group) groupCounts[p.group] = (groupCounts[p.group] || 0) + 1;
        });
        const kindTabs = [
          { key: 'all', label: '全部', count: kindCounts.all },
          { key: 'site', label: '产品', count: kindCounts.site },
          { key: 'tool', label: '工具', count: kindCounts.tool },
        ];
        const groups = [{ key: 'all', label: '全部方向', count: this.all.length }];
        GROUP_ORDER.forEach((g) => {
          const count = groupCounts[g] || 0;
          if (!count) return;
          const sample = this.all.find((p) => p.group === g && p.groupName);
          groups.push({ key: g, label: (sample && sample.groupName) || GROUP_LABELS[g] || g, count });
        });
        this.setData({ loading: false, kindTabs, groups }, () => {
          this.applyFilters();
        });
      })
      .catch((err) => {
        this.setData({
          loading: false,
          error: (err && err.message) || '加载失败，请下拉重试',
        });
      });
  },

  applyFilters() {
    const { keyword, kind, group, maker } = this.data;
    const kw = String(keyword || '').trim().toLowerCase();
    const filtered = this.all.filter((p) => {
      if (kind !== 'all' && p.kind !== kind) return false;
      if (group !== 'all' && p.group !== group) return false;
      if (maker !== 'all' && p.makerType !== maker) return false;
      if (kw) {
        const hay = [p.name, p.categoryName, p.groupName, p.shortDesc, p.tags.join(' ')]
          .join(' ')
          .toLowerCase();
        if (hay.indexOf(kw) < 0) return false;
      }
      return true;
    });
    /* 稳定排序：日期新的在前，同一天保留目录原始顺序 */
    const sorted = filtered
      .map((p, i) => ({ p, i }))
      .sort(
        (a, b) =>
          String(b.p.publishedAt || '').localeCompare(String(a.p.publishedAt || '')) || a.i - b.i
      )
      .map((x) => x.p);
    this.filtered = sorted;
    this.setData({
      shown: sorted.slice(0, this.limit),
      filteredCount: sorted.length,
      hasMore: sorted.length > this.limit,
    });
  },

  resetAndFilter(patch) {
    this.limit = PAGE_SIZE;
    this.setData(patch, () => this.applyFilters());
  },

  onPullDownRefresh() {
    this.load(true).then(
      () => wx.stopPullDownRefresh(),
      () => wx.stopPullDownRefresh()
    );
  },

  onReachBottom() {
    if (!this.data.hasMore) return;
    this.limit += PAGE_SIZE;
    this.setData({
      shown: this.filtered.slice(0, this.limit),
      hasMore: this.filtered.length > this.limit,
    });
  },

  onRetry() {
    this.setData({ loading: true });
    this.load(true);
  },

  onKeyword(e) {
    this.resetAndFilter({ keyword: e.detail.value });
  },

  clearKeyword() {
    this.resetAndFilter({ keyword: '' });
  },

  onKind(e) {
    this.resetAndFilter({ kind: e.currentTarget.dataset.value });
  },

  onGroup(e) {
    this.resetAndFilter({ group: e.currentTarget.dataset.value });
  },

  onMaker(e) {
    this.resetAndFilter({ maker: e.currentTarget.dataset.value });
  },

  openProduct(e) {
    const slug = e.currentTarget.dataset.slug;
    if (!slug) return;
    wx.navigateTo({ url: '/pages/detail/detail?slug=' + encodeURIComponent(slug) });
  },

  onShareAppMessage() {
    return {
      title: 'SolHub · 全部独立产品与免费在线工具',
      path: '/pages/products/products',
    };
  },
});
