const api = require('../../utils/api');
const fmt = require('../../utils/format');
const auth = require('../../utils/auth');

Page({
  data: {
    loading: true,
    error: '',
    handle: '',
    user: null,
    coverClass: 'cover-aurora',
    products: [],
    followerCount: 0,
    followingCount: 0,
    productCount: 0,
    isFollowing: false,
    isSelf: false,
    followBusy: false,
  },

  onLoad(options) {
    this.handle = decodeURIComponent((options && (options.u || options.h)) || '');
    this.load();
  },

  load() {
    if (!this.handle) {
      this.setData({ loading: false, error: '缺少用户参数' });
      return;
    }
    this.setData({ loading: true, error: '' });
    api
      .get('/users/' + encodeURIComponent(this.handle), { timeout: 15000 })
      .then((res) => {
        const rawUser = (res && res.user) || {};
        const user = fmt.normalizeProfileUser(rawUser);
        const login = user.login || this.handle;
        wx.setNavigationBarTitle({ title: user.name || '@' + login });
        const products = (Array.isArray(res.products) ? res.products : []).map((p) => {
          const item = fmt.normalizeMyProduct(p);
          if (!item.shortDesc) {
            item.shortDesc = String(p.desc || p.description || p.tagline || '').slice(0, 180);
          }
          return item;
        });
        const me = auth.getCachedUser();
        const myLogin = me ? me.login || me.handle : '';
        this.setData({
          loading: false,
          handle: login,
          user,
          coverClass: user.cover,
          products,
          followerCount: Number(res.followerCount) || 0,
          followingCount: Number(res.followingCount) || 0,
          productCount: Number(res.productCount) || products.length,
          isFollowing: !!res.isFollowing,
          isSelf: !!res.isSelf || (!!myLogin && myLogin === login),
        });
      })
      .catch((err) => {
        this.setData({
          loading: false,
          error: (err && err.statusCode === 404 ? '用户不存在' : err && err.message) || '加载失败，请稍后重试',
        });
      });
  },

  onRetry() {
    this.load();
  },

  toggleFollow() {
    if (this.data.isSelf) return;
    if (!auth.getToken()) {
      wx.navigateTo({ url: '/pages/login/login' });
      return;
    }
    if (this.data.followBusy) return;
    this.setData({ followBusy: true });
    api
      .post('/users/' + encodeURIComponent(this.handle) + '/follow', {})
      .then((res) => {
        this.setData({
          followBusy: false,
          isFollowing: !!res.following,
          followerCount:
            typeof res.followerCount === 'number' ? res.followerCount : this.data.followerCount,
        });
        wx.showToast({ title: res.following ? '已关注' : '已取消关注', icon: 'none' });
      })
      .catch((err) => {
        this.setData({ followBusy: false });
        wx.showToast({ title: (err && err.message) || '操作失败', icon: 'none' });
      });
  },

  copyWebsite() {
    const url = this.data.user && this.data.user.website;
    if (!url) return;
    wx.setClipboardData({
      data: url,
      success() {
        wx.showToast({ title: '官网链接已复制', icon: 'none' });
      },
    });
  },

  openProduct(e) {
    const slug = e.currentTarget.dataset.slug;
    if (!slug) return;
    wx.navigateTo({ url: '/pages/detail/detail?slug=' + encodeURIComponent(slug) });
  },

  onShareAppMessage() {
    const u = this.data.user;
    return {
      title: u ? u.name + ' 的 SolHub 主页' : 'SolHub 开发者主页',
      path: '/pages/profile/profile?u=' + encodeURIComponent(this.handle || ''),
    };
  },
});
