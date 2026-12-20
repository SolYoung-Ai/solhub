const api = require('./utils/api');

App({
  globalData: {
    /** 扫码进来待打开的产品 slug（/mp/scene 返回后填入） */
    pendingSlug: '',
    /** 发现页跳产品页时携带的搜索词（null 表示无需处理） */
    pendingSearch: null,
    _sceneHandled: '',
  },

  onLaunch() {
    this.handleScene(arguments[0]);
  },

  onShow(options) {
    this.handleScene(options);
  },

  /** 小程序码 scene → 产品 slug：/mp/scene 换取后直接进入产品详情 */
  handleScene(options) {
    const query = (options && options.query) || {};
    const scene = query.scene ? decodeURIComponent(query.scene) : '';
    const slug = query.slug ? String(query.slug) : '';
    if (slug && slug !== this.globalData._sceneHandled) {
      this.globalData._sceneHandled = slug;
      setTimeout(() => {
        wx.navigateTo({
          url: '/pages/detail/detail?slug=' + encodeURIComponent(slug),
          fail: () => { this.globalData.pendingSlug = slug; },
        });
      }, 300);
      return;
    }
    if (!scene || scene === this.globalData._sceneHandled) return;
    this.globalData._sceneHandled = scene;
    api
      .get('/mp/scene?code=' + encodeURIComponent(scene), { timeout: 10000 })
      .then((res) => {
        const target = res && res.slug;
        if (!target) return;
        setTimeout(() => {
          wx.navigateTo({
            url: '/pages/detail/detail?slug=' + encodeURIComponent(target),
            fail: () => { this.globalData.pendingSlug = target; },
          });
        }, 300);
      })
      .catch(() => {
        /* 码失效或网络失败：留在发现页即可 */
      });
  },
});
