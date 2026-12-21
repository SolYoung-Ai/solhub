const store = require('../../utils/store');

Page({
  data: {
    loading: true,
    error: '',
    product: null,
    fav: false,
  },

  onLoad(options) {
    this.slug = decodeURIComponent((options && options.slug) || '');
    this.load();
  },

  onShow() {
    if (this.slug) this.setData({ fav: store.isFavorite(this.slug) });
  },

  load() {
    if (!this.slug) {
      this.setData({ loading: false, error: '缺少产品参数' });
      return;
    }
    this.setData({ loading: true, error: '' });
    store
      .getCatalog(false)
      .then((list) => {
        const hit = list.find((x) => x.slug === this.slug);
        if (hit) return hit;
        return store.getCatalog(true).then((fresh) => fresh.find((x) => x.slug === this.slug));
      })
      .then((p) => {
        if (!p) {
          this.setData({ loading: false, error: '没有找到这个产品，可能已下线' });
          return;
        }
        wx.setNavigationBarTitle({ title: p.name });
        this.setData({ loading: false, product: p, fav: store.isFavorite(p.slug) });
      })
      .catch((err) => {
        this.setData({ loading: false, error: (err && err.message) || '加载失败，请稍后重试' });
      });
  },

  onRetry() {
    this.load();
  },

  toggleFav() {
    if (!this.slug) return;
    const on = store.toggleFavorite(this.slug);
    this.setData({ fav: on });
    wx.showToast({ title: on ? '已收藏' : '已取消收藏', icon: 'none' });
  },

  copyUrl() {
    const p = this.data.product;
    if (!p || !p.url) return;
    wx.setClipboardData({
      data: p.url,
      success() {
        wx.showToast({ title: '官网链接已复制', icon: 'none' });
      },
    });
  },

  openWeb() {
    const p = this.data.product;
    if (!p) return;
    const url = 'https://solhub.work/products/' + encodeURIComponent(p.slug) + '/';
    wx.setClipboardData({
      data: url,
      success() {
        wx.showToast({ title: '网页版链接已复制', icon: 'none' });
      },
    });
  },

  onShareAppMessage() {
    const p = this.data.product;
    if (!p) return { title: 'SolHub · 独立产品与在线工具', path: '/pages/discover/discover' };
    return {
      title: p.name + ' · ' + (p.shortDesc || 'SolHub'),
      path: '/pages/detail/detail?slug=' + encodeURIComponent(p.slug),
    };
  },
});
