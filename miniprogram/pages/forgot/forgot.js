const auth = require('../../utils/auth');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Page({
  data: {
    email: '',
    code: '',
    password: '',
    confirmPassword: '',
    sending: false,
    cooldown: 0,
    busy: false,
    notice: '',
    error: '',
    done: false,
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
    const patch = { error: '' };
    patch[field] = e.detail.value || '';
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
      .sendCode(email, 'reset')
      .then((res) => {
        this.setData({
          sending: false,
          notice: '如果该邮箱已注册，验证码已发送至 ' + email + '，请查收邮箱（含垃圾箱）。',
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
    const code = String(this.data.code || '').trim();
    const password = String(this.data.password || '');
    const confirmPassword = String(this.data.confirmPassword || '');

    if (!EMAIL_RE.test(email)) {
      this.setData({ error: '请输入正确的邮箱地址' });
      return;
    }
    if (code.length !== 6) {
      this.setData({ error: '请输入 6 位验证码' });
      return;
    }
    if (password.length < 8) {
      this.setData({ error: '密码至少 8 位' });
      return;
    }
    if (password !== confirmPassword) {
      this.setData({ error: '两次输入的新密码不一致' });
      return;
    }

    this.setData({ busy: true, error: '', notice: '' });
    auth
      .resetPassword(email, code, password)
      .then(() => {
        this.setData({ busy: false, done: true, code: '', password: '', confirmPassword: '' });
      })
      .catch((err) => {
        this.setData({
          busy: false,
          error: (err && err.message) || '重置密码失败，请稍后重试',
        });
      });
  },

  goLogin() {
    wx.redirectTo({ url: '/pages/login/login' });
  },
});
