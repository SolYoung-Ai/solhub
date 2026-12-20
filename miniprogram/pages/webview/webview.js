Page({
  data: {
    url: '',
    error: '',
  },

  onLoad(options) {
    const raw = (options && options.url) || '';
    let url = '';
    try {
      url = decodeURIComponent(raw);
    } catch (e) {
      url = '';
    }
    const title = options && options.title ? decodeURIComponent(options.title) : '';
    if (title) wx.setNavigationBarTitle({ title });
    if (!/^https:\/\/solhub\.work(\/|$)/i.test(url)) {
      this.setData({ error: '只支持打开 solhub.work 站点内的页面' });
      return;
    }
    this.setData({ url });
  },
});
