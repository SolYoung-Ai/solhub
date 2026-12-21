const api = require('../../utils/api');
const auth = require('../../utils/auth');

/* 与网站 src/data/product-categories.ts 保持一致的 24 个分类 */
const CATEGORIES = [
  { slug: 'ai-chat', name: 'AI 对话与搜索' },
  { slug: 'ai-agent', name: 'AI 智能体' },
  { slug: 'ai-create', name: 'AI 生成' },
  { slug: 'design-inspiration', name: '灵感与画廊' },
  { slug: 'design-ui', name: '组件与模板' },
  { slug: 'design-assets', name: '素材与图标' },
  { slug: 'design-motion', name: '动效与着色器' },
  { slug: 'design-tool', name: '做图工具' },
  { slug: 'create-video', name: '视频与影像' },
  { slug: 'create-audio', name: '音频与音乐' },
  { slug: 'create-practice', name: '练习与参考' },
  { slug: 'dev-env', name: '环境与托管' },
  { slug: 'dev-code', name: '代码与质量' },
  { slug: 'work-docs', name: '文档与文件' },
  { slug: 'work-write', name: '写作与翻译' },
  { slug: 'work-flow', name: '协作与个人管理' },
  { slug: 'util-net', name: '网络与安全' },
  { slug: 'util-calc', name: '计算器' },
  { slug: 'util-social', name: '社交账号工具' },
  { slug: 'fun-explore', name: '探索与地图' },
  { slug: 'fun-play', name: '游戏与互动' },
  { slug: 'fun-test', name: '测试与测评' },
  { slug: 'personal-site', name: '个人主页' },
  { slug: 'personal-growth', name: '增长与营销' },
];

const CATEGORY_NAMES = CATEGORIES.map((c) => c.name);

Page({
  data: {
    checking: true,
    loggedIn: false,
    user: null,
    quota: null,
    emailVerified: false,
    categories: CATEGORIES,
    categoryNames: CATEGORY_NAMES,
    categoryIndex: 0,
    categoryName: CATEGORIES[0].name,
    name: '',
    websiteUrl: '',
    shortDescription: '',
    description: '',
    tags: '',
    developerName: '',
    iconUrl: '',
    busy: false,
    error: '',
    errorCode: '',
    success: false,
    successMsg: '',
    createdSlug: '',
    createdName: '',
  },

  onShow() {
    this.refreshAccount();
  },

  refreshAccount() {
    if (!auth.getToken()) {
      this.setData({ checking: false, loggedIn: false, user: null, quota: null, emailVerified: false });
      return;
    }
    if (!this.data.loggedIn) this.setData({ checking: true });
    auth
      .fetchMe()
      .then((me) => {
        if (!me) {
          this.setData({ checking: false, loggedIn: false, user: null, quota: null, emailVerified: false });
          return;
        }
        const patch = {
          checking: false,
          loggedIn: true,
          user: {
            name: me.displayName || me.handle || me.login || '我',
            handle: me.handle || me.login || '',
          },
          emailVerified: !!me.emailVerified,
        };
        if (!String(this.data.developerName || '').trim()) {
          patch.developerName = me.displayName || me.handle || me.login || '';
        }
        this.setData(patch);
        return api
          .get('/quota', { timeout: 12000 })
          .then((res) => {
            if (res && res.ok) {
              this.setData({
                quota: res,
                emailVerified: typeof res.emailVerified === 'boolean' ? res.emailVerified : this.data.emailVerified,
              });
            }
          })
          .catch(() => {});
      })
      .catch((err) => {
        this.setData({
          checking: false,
          error: (err && err.message) || '加载失败，请下拉重试',
        });
      });
  },

  onField(e) {
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    const patch = { error: '', errorCode: '' };
    patch[field] = e.detail.value || '';
    this.setData(patch);
  },

  onCategory(e) {
    const idx = Number(e.detail.value) || 0;
    const cat = CATEGORIES[idx] || CATEGORIES[0];
    this.setData({ categoryIndex: idx, categoryName: cat.name });
  },

  validate() {
    const name = String(this.data.name || '').trim();
    const websiteUrl = String(this.data.websiteUrl || '').trim();
    const shortDescription = String(this.data.shortDescription || '').trim();
    const description = String(this.data.description || '').trim();
    const developerName = String(this.data.developerName || '').trim();
    const iconUrl = String(this.data.iconUrl || '').trim();
    const tags = String(this.data.tags || '')
      .split(/[,，]/)
      .map((t) => t.trim())
      .filter(Boolean);

    if (!name) return '请输入产品名称';
    if (name.length > 80) return '产品名称请控制在 80 字以内';
    if (!websiteUrl) return '请输入产品官网 URL';
    if (!/^https?:\/\/\S+$/i.test(websiteUrl)) return '官网 URL 需以 http:// 或 https:// 开头';
    if (!shortDescription) return '请输入一句话介绍';
    if (shortDescription.length > 200) return '一句话介绍请控制在 200 字以内';
    if (!description) return '请输入详细描述';
    if (description.length > 2000) return '详细描述请控制在 2000 字以内';
    if (tags.length === 0) return '至少填写一个标签（用逗号分隔）';
    if (tags.length > 8) return '标签最多 8 个';
    if (!developerName) return '请输入作者 / 团队名称';
    if (developerName.length > 80) return '作者 / 团队名称请控制在 80 字以内';
    if (iconUrl && !/^https?:\/\/\S+$/i.test(iconUrl)) return '图标链接需以 http:// 或 https:// 开头';

    return {
      payload: {
        name,
        websiteUrl,
        shortDescription,
        description,
        category: (CATEGORIES[this.data.categoryIndex] || CATEGORIES[0]).slug,
        tags,
        developerName,
        iconUrl: iconUrl || undefined,
      },
    };
  },

  submit() {
    if (this.data.busy) return;
    if (!this.data.loggedIn) {
      wx.navigateTo({ url: '/pages/login/login' });
      return;
    }
    if (!this.data.emailVerified) {
      this.setData({
        error: '提交产品前需要先验证邮箱，去「账号设置」完成邮箱验证后再回来提交。',
        errorCode: 'email_unverified',
      });
      return;
    }
    const checked = this.validate();
    if (typeof checked === 'string') {
      this.setData({ error: checked, errorCode: '' });
      return;
    }

    this.setData({ busy: true, error: '', errorCode: '' });
    api
      .post('/publish', checked.payload, { timeout: 30000 })
      .then((res) => {
        const p = (res && res.product) || {};
        this.setData({
          busy: false,
          success: true,
          successMsg: (res && res.message) || '发布成功！产品已自动收录上线。',
          createdSlug: p.slug || '',
          createdName: p.name || checked.payload.name,
        });
        wx.showToast({ title: '发布成功', icon: 'success', duration: 900 });
      })
      .catch((err) => {
        const code = (err && err.code) || '';
        if (err && err.statusCode === 401) {
          auth.clearSession();
          this.setData({
            busy: false,
            loggedIn: false,
            user: null,
            error: '登录已过期，请重新登录',
          });
          return;
        }
        this.setData({
          busy: false,
          error: (err && err.message) || '提交失败，请稍后重试',
          errorCode: code,
        });
      });
  },

  goVerifyEmail() {
    wx.navigateTo({ url: '/pages/account/account' });
  },

  goLogin() {
    wx.navigateTo({ url: '/pages/login/login' });
  },

  goRegister() {
    wx.navigateTo({ url: '/pages/register/register' });
  },

  openCreated() {
    if (!this.data.createdSlug) return;
    wx.navigateTo({ url: '/pages/detail/detail?slug=' + encodeURIComponent(this.data.createdSlug) });
  },

  backMine() {
    wx.switchTab({ url: '/pages/mine/mine' });
  },

  submitAnother() {
    this.setData({
      success: false,
      successMsg: '',
      createdSlug: '',
      createdName: '',
      name: '',
      websiteUrl: '',
      shortDescription: '',
      description: '',
      tags: '',
      iconUrl: '',
      error: '',
      errorCode: '',
    });
  },
});
