const auth = require('../../utils/auth');

Page({
  data: {
    email: '',
    password: '',
    showPassword: false,
    busy: false,
    error: '',
    notFound: false,
  },

  onEmail(e) {
    this.setData({ email: e.detail.value, error: '', notFound: false });
  },

  onPassword(e) {
    this.setData({ password: e.detail.value, error: '', notFound: false });
  },

  toggleShowPassword() {
    this.setData({ showPassword: !this.data.showPassword });
  },

  submit() {
    if (this.data.busy) return;
    const email = String(this.data.email || '').trim().toLowerCase();
    const password = String(this.data.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      this.setData({ error: '请输入正确的邮箱地址' });
      return;
    }
    if (password.length < 8) {
      this.setData({ error: '密码至少 8 位' });
      return;
    }
    this.setData({ busy: true, error: '', notFound: false });
    auth
      .login(email, password)
      .then(() => {
        this.setData({ busy: false });
        wx.showToast({ title: '登录成功', icon: 'success', duration: 700 });
        setTimeout(() => {
          const pages = getCurrentPages();
          if (pages.length > 1) wx.navigateBack();
          else wx.switchTab({ url: '/pages/mine/mine' });
        }, 500);
      })
      .catch((err) => {
        const code = err && err.code;
        this.setData({
          busy: false,
          error: (err && err.message) || '登录失败，请稍后重试',
          notFound: code === 'account_not_found',
        });
      });
  },

  goRegister() {
    wx.navigateTo({
      url: '/pages/webview/webview?url=' + encodeURIComponent('https://solhub.work/login/'),
    });
  },

  goForgot() {
    wx.navigateTo({
      url: '/pages/webview/webview?url=' + encodeURIComponent('https://solhub.work/forgot-password/'),
    });
  },
});
