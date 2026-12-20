const store = require('../../utils/store');

Page({
  data: {
    loading: true,
    error: '',
    keyword: '',
    filter: 'all',
    tabs: [],
    list: [],
    shownCount: 0,
  },

  onLoad() {
    this.all = [];
    this.load(false);
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 2 });
    }
  },

  load(force) {
    this.setData({ error: '' });
    return store
      .getCreators(force)
      .then((data) => {
        this.all = data.creators || [];
        const counts = data.counts || {};
        const total = Number(data.total) || this.all.length;
        const tabs = [
          { key: 'all', label: '全部', count: Number(counts.all) || total },
          {
            key: 'verified',
            label: '已认证',
            count:
              typeof counts.verified === 'number'
                ? counts.verified
                : this.all.filter((c) => c.verified).length,
          },
          {
            key: 'products',
            label: '有产品',
            count:
              typeof counts.products === 'number'
                ? counts.products
                : this.all.filter((c) => c.productCount > 0).length,
          },
        ];
        this.setData({ loading: false, tabs }, () => this.applyFilters());
      })
      .catch((err) => {
        this.setData({
          loading: false,
          error: (err && err.message) || '加载失败，请下拉重试',
        });
      });
  },

  applyFilters() {
    const kw = String(this.data.keyword || '').trim().toLowerCase();
    const filter = this.data.filter;
    const list = this.all.filter((c) => {
      if (filter === 'verified' && !c.verified) return false;
      if (filter === 'products' && !(c.productCount > 0)) return false;
      if (kw) {
        const hay = [c.name, c.login, c.bio, c.website].join(' ').toLowerCase();
        if (hay.indexOf(kw) < 0) return false;
      }
      return true;
    });
    this.setData({ list, shownCount: list.length });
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
    this.setData({ keyword: e.detail.value }, () => this.applyFilters());
  },

  clearKeyword() {
    this.setData({ keyword: '' }, () => this.applyFilters());
  },

  onTab(e) {
    this.setData({ filter: e.currentTarget.dataset.value }, () => this.applyFilters());
  },

  openCreator(e) {
    const login = e.currentTarget.dataset.login;
    if (!login) return;
    wx.navigateTo({ url: '/pages/profile/profile?u=' + encodeURIComponent(login) });
  },

  onShareAppMessage() {
    return {
      title: 'SolHub 开发者 · 正在创造独立产品的人',
      path: '/pages/creators/creators',
    };
  },
});
