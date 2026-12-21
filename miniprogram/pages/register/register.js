const auth = require('../../utils/auth');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HANDLE_RE = /^[a-z][a-z0-9_]{2,19}$/;

Page({
  data: {
    email: '',
    code: '',
    password: '',
    displayName: '',
    handle: '',
    busy: false,
    sending: false,
    cooldown: 0,
    notice: '',
    error: '',
  },

  onLoad(options) {
    const email = options && options.email ? decodeURIComponent(options.email) : '';
    if (email) this.setData({ email });
  },

  onUnload() {
    this.stopTimer();
  },

  stopTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  },

  startCooldown(sec) {
    const total = Math.max(1, Number(sec) || 60);
    this.stopTimer();
    this.setData({ cooldown: total });
    this.timer = setInterval(() => {
      const next = this.data.cooldown - 1;
      if (next <= 0) {
        this.stopTimer();
        this.setData({ cooldown: 0 });
      } else {
        this.setData({ cooldown: next });
      }
    }, 1000);
  },

  onField(e) {
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    let value = e.detail.value || '';
    if (field === 'handle') value = String(value).toLowerCase();
    const patch = { error: '' };
    patch[field] = value;
    if (field === 'email') patch.notice = '';
    this.setData(patch);
  },

  sendCode() {
    const email = String(this.data.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      this.setData({ error: '请输入正确的邮箱地址' });
      return;
    }
    if (this.data.sending || this.data.cooldown > 0) return;
    this.setData({ sending: true, error: '', notice: '' });
    auth
      .sendCode(email, 'register')
      .then((res) => {
        this.setData({
          sending: false,
          notice: '验证码已发送至 ' + email + '，请查收邮箱（含垃圾箱）。',
        });
        this.startCooldown((res && res.cooldown) || 60);
      })
      .catch((err) => {
        this.setData({
          sending: false,
          error: (err && err.message) || '验证码发送失败，请稍后重试',
        });
      });
  },

  submit() {
    if (this.data.busy) return;
    const email = String(this.data.email || '').trim().toLowerCase();
    const password = String(this.data.password || '');
    const code = String(this.data.code || '').trim();
    const displayName = String(this.data.displayName || '').trim();
    const handle = String(this.data.handle || '').trim().toLowerCase();

    if (!EMAIL_RE.test(email)) {
      this.setData({ error: '请输入正确的邮箱地址' });
      return;
    }
    if (password.length < 8) {
      this.setData({ error: '密码至少 8 位' });
      return;
    }
    if (handle && !HANDLE_RE.test(handle)) {
      this.setData({ error: '用户名需 3–20 位，字母开头，只能是小写字母、数字或下划线' });
      return;
    }
    if (code && !/^\d{6}$/.test(code)) {
      this.setData({ error: '请输入完整的 6 位验证码，或清空该栏跳过验证' });
      return;
    }

    this.setData({ busy: true, error: '', notice: '' });
    auth
      .register(email, password, { displayName, handle, code })
      .then(() => {
        this.setData({ busy: false });
        wx.showToast({ title: '注册成功', icon: 'success', duration: 700 });
        setTimeout(() => {
          wx.switchTab({ url: '/pages/mine/mine' });
        }, 600);
      })
      .catch((err) => {
        this.setData({
          busy: false,
          error: (err && err.message) || '注册失败，请稍后重试',
        });
      });
  },

  goLogin() {
    wx.redirectTo({ url: '/pages/login/login' });
  },
});
