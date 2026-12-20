const api = require('../../utils/api');
const auth = require('../../utils/auth');
const fmt = require('../../utils/format');
const store = require('../../utils/store');

const TAB_LABELS = {
  products: '我的产品',
  tools: '托管工具',
  following: '我的关注',
  followers: '我的粉丝',
};

Page({
  data: {
    checking: true,
    loggedIn: false,
    loadingData: false,
    error: '',
    user: null,
    counts: { products: 0, tools: 0, following: 0, followers: 0 },
    tabs: [],
    activeTab: 'products',
    activeTabTitle: '我的产品',
    products: [],
    tools: [],
    following: [],
    followers: [],
    peopleList: [],
    favorites: [],
    loadingPeople: false,
  },

  onLoad() {
    this.peopleLoaded = {};
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 3 });
    }
    this.loadFavorites();
    this.refresh();
  },

  onPullDownRefresh() {
    this.refresh().then(
      () => wx.stopPullDownRefresh(),
      () => wx.stopPullDownRefresh()
    );
  },

  buildTabs(counts) {
    return [
      { key: 'products', label: '产品', count: counts.products },
      { key: 'tools', label: '托管工具', count: counts.tools },
      { key: 'following', label: '关注', count: counts.following },
      { key: 'followers', label: '粉丝', count: counts.followers },
    ];
  },

  refresh() {
    if (!auth.getToken()) {
      this.setData({ checking: false, loggedIn: false, user: null, error: '' });
      return Promise.resolve();
    }
    this.setData({ loadingData: true, error: '' });
    return auth
      .fetchMe()
      .then((me) => {
        if (!me) {
          this.setData({ checking: false, loadingData: false, loggedIn: false });
          return;
        }
        const login = me.login || me.handle || '';
        return Promise.all([
          api.get('/users/' + encodeURIComponent(login), { timeout: 12000 }).catch(() => null),
          api.get('/my-products', { timeout: 12000 }).catch(() => ({ products: [] })),
          api.get('/hosted/mine', { timeout: 12000 }).catch(() => ({ tools: [] })),
          api.get('/quota', { timeout: 12000 }).catch(() => null),
        ]).then((arr) => {
          const profileRes = arr[0] || {};
          const products = (arr[1] && arr[1].products) || [];
          const tools = ((arr[2] && arr[2].tools) || []).map(fmt.normalizeHostedTool);
          const quota = arr[3] && arr[3].owned ? arr[3] : null;
          const name = me.displayName || me.handle || login || '我';
          const user = {
            name,
            initial: name.slice(0, 1).toUpperCase(),
            handle: me.handle || login,
            login,
            email: me.email || '',
            avatar: fmt.assetUrl(me.avatar),
            coverClass: fmt.coverClass(me.cover),
          };
          const counts = {
            products: quota ? Number(quota.communityCount) || 0 : products.length,
            tools: quota ? Number(quota.hostedCount) || 0 : tools.length,
            following: Number(profileRes.followingCount) || 0,
            followers: Number(profileRes.followerCount) || 0,
          };
          this.peopleLoaded = {};
          this.setData({
            checking: false,
            loadingData: false,
            loggedIn: true,
            user,
            counts,
            tabs: this.buildTabs(counts),
            products: products.map(fmt.normalizeMyProduct),
            tools,
          });
          if (this.data.activeTab === 'following' || this.data.activeTab === 'followers') {
            this.loadPeople(this.data.activeTab);
          }
        });
      })
      .catch((err) => {
        this.setData({
          checking: false,
          loadingData: false,
          error: (err && err.message) || '加载失败，请下拉重试',
        });
      });
  },

  loadFavorites() {
    const slugs = store.getFavorites();
    if (!slugs.length) {
      this.setData({ favorites: [] });
      return;
    }
    store
      .getCatalog(false)
      .then((list) => {
        const map = {};
        list.forEach((p) => {
          map[p.slug] = p;
        });
        const favorites = slugs
          .map((s) => map[s])
          .filter(Boolean)
          .map((p) => ({
            slug: p.slug,
            name: p.name,
            initial: p.initial,
            icon: p.icon,
            shortDesc: p.shortDesc,
            categoryName: p.categoryName,
            dayText: p.dayText,
          }));
        this.setData({ favorites });
      })
      .catch(() => {
        this.setData({ favorites: [] });
      });
  },

  onTab(e) {
    const key = e.currentTarget.dataset.value;
    if (!key || key === this.data.activeTab) return;
    const patch = { activeTab: key, activeTabTitle: TAB_LABELS[key] || '' };
    if (key === 'following' || key === 'followers') {
      patch.peopleList = this.data[key] || [];
    }
    this.setData(patch);
    if (key === 'following' || key === 'followers') this.loadPeople(key);
  },

  loadPeople(kind) {
    if (!this.data.user) return;
    if (this.peopleLoaded && this.peopleLoaded[kind]) return;
    this.peopleLoaded = this.peopleLoaded || {};
    this.peopleLoaded[kind] = true;
    this.setData({ loadingPeople: true });
    const handle = this.data.user.login || this.data.user.handle;
    api
      .get('/users/' + encodeURIComponent(handle) + '/' + kind, { timeout: 12000 })
      .then((res) => {
        const users = (Array.isArray(res.users) ? res.users : []).map((u) => {
          const name = u.name || u.login || '';
          return {
            login: u.login || '',
            name,
            initial: name.slice(0, 1).toUpperCase(),
            avatar: fmt.assetUrl(u.avatar),
            bio: u.bio || '',
            verified: !!u.verified,
          };
        });
        const patch = { loadingPeople: false };
        patch[kind] = users;
        if (this.data.activeTab === kind) patch.peopleList = users;
        this.setData(patch);
      })
      .catch(() => {
        delete this.peopleLoaded[kind];
        this.setData({ loadingPeople: false });
      });
  },

  goLogin() {
    wx.navigateTo({ url: '/pages/login/login' });
  },

  goRegister() {
    wx.navigateTo({
      url: '/pages/webview/webview?url=' + encodeURIComponent('https://solhub.work/login/'),
    });
  },

  goSubmit() {
    wx.navigateTo({
      url: '/pages/webview/webview?url=' + encodeURIComponent('https://solhub.work/submit/'),
    });
  },

  editProfile() {
    wx.navigateTo({
      url: '/pages/webview/webview?url=' + encodeURIComponent('https://solhub.work/account/'),
    });
  },

  openProfile() {
    const handle = this.data.user && (this.data.user.login || this.data.user.handle);
    if (!handle) return;
    wx.navigateTo({ url: '/pages/profile/profile?u=' + encodeURIComponent(handle) });
  },

  openCreator(e) {
    const login = e.currentTarget.dataset.login;
    if (!login) return;
    wx.navigateTo({ url: '/pages/profile/profile?u=' + encodeURIComponent(login) });
  },

  openProduct(e) {
    const slug = e.currentTarget.dataset.slug;
    if (!slug) return;
    wx.navigateTo({ url: '/pages/detail/detail?slug=' + encodeURIComponent(slug) });
  },

  goProducts() {
    wx.switchTab({ url: '/pages/products/products' });
  },

  logout() {
    wx.showModal({
      title: '退出登录',
      content: '确定退出当前账号吗？',
      confirmText: '退出',
      confirmColor: '#d96a24',
      success: (res) => {
        if (!res.confirm) return;
        auth.logout().then(() => {
          this.peopleLoaded = {};
          this.setData({
            loggedIn: false,
            user: null,
            products: [],
            tools: [],
            following: [],
            followers: [],
            peopleList: [],
            counts: { products: 0, tools: 0, following: 0, followers: 0 },
            tabs: [],
            activeTab: 'products',
            activeTabTitle: '我的产品',
          });
          wx.showToast({ title: '已退出登录', icon: 'none' });
        });
      },
    });
  },

  onShareAppMessage() {
    const u = this.data.user;
    if (this.data.loggedIn && u && (u.login || u.handle)) {
      return {
        title: u.name + ' 的 SolHub 主页',
        path: '/pages/profile/profile?u=' + encodeURIComponent(u.login || u.handle),
      };
    }
    return {
      title: 'SolHub · 探索独立开发者产品与免费在线工具',
      path: '/pages/discover/discover',
    };
  },
});
