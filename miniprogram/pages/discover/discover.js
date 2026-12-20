const store = require('../../utils/store');

const app = getApp();

Page({
  data: {
    loading: true,
    error: '',
    keyword: '',
    newest: [],
    total: 0,
    indieTotal: 0,
  },

  onLoad() {
    this.load(false);
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 0 });
    }
    const pending = app.globalData.pendingSlug;
    if (pending) {
      app.globalData.pendingSlug = '';
      wx.navigateTo({ url: '/pages/detail/detail?slug=' + encodeURIComponent(pending) });
    }
  },

  load(force) {
    this.setData({ error: '' });
    return store
      .getCatalog(force)
      .then((list) => {
        const sorted = list
          .slice()
          .map((p, i) => ({ p, i }))
          .sort(
            (a, b) =>
              String(b.p.publishedAt || '').localeCompare(String(a.p.publishedAt || '')) ||
              b.p.rank - a.p.rank ||
              b.i - a.i
          )
          .map((x) => x.p);
        const indieTotal = list.filter((p) => p.makerType === 'indie').length;
        this.setData({
          loading: false,
          newest: sorted.slice(0, 10),
          total: list.length,
          indieTotal,
        });
      })
      .catch((err) => {
        this.setData({
          loading: false,
          error: (err && err.message) || '加载失败，请下拉重试',
        });
      });
  },

  onPullDownRefresh() {
    this.load(true).then(
      () => wx.stopPullDownRefresh(),
      () => wx.stopPullDownRefresh()
    );
  },

  onRetry() {
    this.setData({ loading: true });
    this.load(true);
  },

  onKeyword(e) {
    this.setData({ keyword: e.detail.value });
  },

  onSearchConfirm(e) {
    const kw = String((e && e.detail && e.detail.value) || this.data.keyword || '').trim();
    app.globalData.pendingSearch = kw;
    wx.switchTab({ url: '/pages/products/products' });
  },

  goProducts() {
    app.globalData.pendingSearch = '';
    wx.switchTab({ url: '/pages/products/products' });
  },

  goCreators() {
    wx.switchTab({ url: '/pages/creators/creators' });
  },

  goSubmit() {
    wx.navigateTo({
      url: '/pages/webview/webview?url=' + encodeURIComponent('https://solhub.work/submit/'),
    });
  },

  openProduct(e) {
    const slug = e.currentTarget.dataset.slug;
    if (!slug) return;
    wx.navigateTo({ url: '/pages/detail/detail?slug=' + encodeURIComponent(slug) });
  },

  onShareAppMessage() {
    return {
      title: 'SolHub · 探索独立开发者正在创造的产品与免费在线工具',
      path: '/pages/discover/discover',
    };
  },
});
