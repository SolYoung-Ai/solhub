const api = require('../../utils/api');
const auth = require('../../utils/auth');
const fmt = require('../../utils/format');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HANDLE_RE = /^[a-z][a-z0-9_]{2,19}$/;

const COVERS = [
  { key: 'aurora', name: '极光', cls: 'cover-aurora' },
  { key: 'ocean', name: '海洋', cls: 'cover-ocean' },
  { key: 'forest', name: '森林', cls: 'cover-forest' },
  { key: 'violet', name: '紫罗兰', cls: 'cover-violet' },
  { key: 'sunset', name: '日落', cls: 'cover-sunset' },
  { key: 'slate', name: '岩灰', cls: 'cover-slate' },
];

Page({
  data: {
    checking: true,
    loggedIn: false,
    user: null,
    avatarPreview: '',
    avatarChanged: false,
    covers: COVERS,
    profile: {
      displayName: '',
      handle: '',
      bio: '',
      location: '',
      website: '',
      contact: '',
      cover: 'aurora',
    },
    saving: false,
    profileError: '',
    profileOk: '',

    verifyOpen: false,
    verifyCode: '',
    verifySending: false,
    verifyCooldown: 0,
    verifyBusy: false,
    verifyError: '',
    verifyOk: '',

    changeOpen: false,
    newEmail: '',
    changeCode: '',
    changeSending: false,
    changeCooldown: 0,
    changeBusy: false,
    changeError: '',
    changeOk: '',

    pwOpen: false,
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
    pwBusy: false,
    pwError: '',
    pwOk: '',
  },

  onShow() {
    this.loadAccount();
  },

  onUnload() {
    this.stopTimer('verifyTimer');
    this.stopTimer('changeTimer');
  },

  stopTimer(name) {
    if (this[name]) {
      clearInterval(this[name]);
      this[name] = null;
    }
  },

  startCooldown(timerName, field, sec) {
    const total = Math.max(1, Number(sec) || 60);
    this.stopTimer(timerName);
    this.setData({ [field]: total });
    this[timerName] = setInterval(() => {
      const next = this.data[field] - 1;
      if (next <= 0) {
        this.stopTimer(timerName);
        this.setData({ [field]: 0 });
      } else {
        this.setData({ [field]: next });
      }
    }, 1000);
  },

  loadAccount() {
    if (!auth.getToken()) {
      this.setData({ checking: false, loggedIn: false, user: null });
      return;
    }
    this.setData({ checking: true });
    auth
      .fetchMe()
      .then((me) => {
        if (!me) {
          this.setData({ checking: false, loggedIn: false, user: null });
          return;
        }
        return api
          .get('/profile', { timeout: 12000 })
          .catch(() => ({}))
          .then((prof) => {
            const p = prof || {};
            const handle = p.handle || me.handle || me.login || '';
            const displayName = p.displayName || me.displayName || '';
            const avatar = fmt.assetUrl(p.avatar || me.avatar);
            const emailVerified =
              typeof p.emailVerified === 'boolean' ? p.emailVerified : !!me.emailVerified;
            this.setData({
              checking: false,
              loggedIn: true,
              user: {
                name: displayName || handle || '我',
                initial: (displayName || handle || '我').slice(0, 1).toUpperCase(),
                handle,
                email: p.email || me.email || '',
                emailVerified,
                avatar,
              },
              avatarPreview: avatar,
              avatarChanged: false,
              profile: {
                displayName,
                handle,
                bio: p.bio || me.bio || '',
                location: p.location || me.location || '',
                website: p.website || me.website || '',
                contact: p.contact || me.contact || '',
                cover: p.cover || me.cover || 'aurora',
              },
            });
          });
      })
      .catch((err) => {
        this.setData({
          checking: false,
          profileError: (err && err.message) || '加载失败，请稍后重试',
        });
      });
  },

  /* ---------- 基本资料 ---------- */
  onProfileField(e) {
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    this.setData({
      ['profile.' + field]: e.detail.value || '',
      profileError: '',
      profileOk: '',
    });
  },

  selectCover(e) {
    const key = e.currentTarget.dataset.key;
    if (!key) return;
    this.setData({ 'profile.cover': key, profileError: '', profileOk: '' });
  },

  chooseAvatar() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: (res) => {
        const file = (res.tempFiles || [])[0];
        if (!file || !file.tempFilePath) return;
        const src = file.tempFilePath;
        wx.compressImage({
          src,
          quality: 60,
          success: (r) => this.readAvatarFile(r.tempFilePath || src),
          fail: () => this.readAvatarFile(src),
        });
      },
    });
  },

  readAvatarFile(filePath) {
    const m = /\.(\w+)$/.exec(filePath || '');
    const ext = (m && m[1] ? m[1] : 'jpg').toLowerCase();
    const mime =
      ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success: (res) => {
        const dataUrl = 'data:' + mime + ';base64,' + res.data;
        if (dataUrl.length > 200000) {
          wx.showToast({ title: '头像图片太大，请换一张更小的', icon: 'none' });
          return;
        }
        this.setData({ avatarPreview: dataUrl, avatarChanged: true, profileError: '', profileOk: '' });
      },
      fail: () => {
        wx.showToast({ title: '图片读取失败，请重试', icon: 'none' });
      },
    });
  },

  saveProfile() {
    if (this.data.saving) return;
    const p = this.data.profile;
    const displayName = String(p.displayName || '').trim();
    const handle = String(p.handle || '').trim().toLowerCase();
    const bio = String(p.bio || '').trim();
    const location = String(p.location || '').trim();
    const website = String(p.website || '').trim();
    const contact = String(p.contact || '').trim();

    if (!handle) {
      this.setData({ profileError: '请输入用户名', profileOk: '' });
      return;
    }
    if (!HANDLE_RE.test(handle)) {
      this.setData({
        profileError: '用户名需 3–20 位，字母开头，只能是小写字母、数字或下划线',
        profileOk: '',
      });
      return;
    }
    if (displayName.length > 40) {
      this.setData({ profileError: '昵称请控制在 40 字以内', profileOk: '' });
      return;
    }
    if (bio.length > 200) {
      this.setData({ profileError: '简介请控制在 200 字以内', profileOk: '' });
      return;
    }
    if (location.length > 40) {
      this.setData({ profileError: '所在地请控制在 40 字以内', profileOk: '' });
      return;
    }
    if (website && !/^https?:\/\/\S+$/i.test(website)) {
      this.setData({ profileError: '个人网站需以 http:// 或 https:// 开头', profileOk: '' });
      return;
    }
    if (contact.length > 200) {
      this.setData({ profileError: '联系方式请控制在 200 字以内', profileOk: '' });
      return;
    }

    const payload = {
      displayName,
      handle,
      bio,
      location,
      website,
      contact,
      cover: p.cover || 'aurora',
    };
    if (this.data.avatarChanged) payload.avatar = this.data.avatarPreview;

    this.setData({ saving: true, profileError: '', profileOk: '' });
    auth
      .updateProfile(payload)
      .then((res) => {
        const nextHandle = (res && res.handle) || handle;
        const nextName = displayName || nextHandle;
        this.setData({
          saving: false,
          avatarChanged: false,
          profile: Object.assign({}, this.data.profile, { handle: nextHandle, displayName }),
          user: Object.assign({}, this.data.user, {
            name: nextName,
            initial: nextName.slice(0, 1).toUpperCase(),
            handle: nextHandle,
          }),
          profileOk: '资料已保存',
        });
        wx.showToast({ title: '已保存', icon: 'success', duration: 800 });
      })
      .catch((err) => {
        this.setData({
          saving: false,
          profileError: (err && err.message) || '保存失败，请稍后重试',
        });
      });
  },

  /* ---------- 邮箱验证 ---------- */
  toggleVerify() {
    this.setData({
      verifyOpen: !this.data.verifyOpen,
      verifyError: '',
      verifyOk: '',
    });
  },

  onVerifyCode(e) {
    this.setData({ verifyCode: e.detail.value || '', verifyError: '' });
  },

  sendVerifyCode() {
    const email = (this.data.user && this.data.user.email) || '';
    if (!email) return;
    if (this.data.verifySending || this.data.verifyCooldown > 0) return;
    this.setData({ verifySending: true, verifyError: '', verifyOk: '' });
    auth
      .sendCode(email, 'verify')
      .then((res) => {
        this.setData({
          verifySending: false,
          verifyOk: '验证码已发送至 ' + email + '，请查收邮箱（含垃圾箱）。',
        });
        this.startCooldown('verifyTimer', 'verifyCooldown', (res && res.cooldown) || 60);
      })
      .catch((err) => {
        this.setData({
          verifySending: false,
          verifyError: (err && err.message) || '验证码发送失败，请稍后重试',
        });
      });
  },

  submitVerify() {
    if (this.data.verifyBusy) return;
    const code = String(this.data.verifyCode || '').trim();
    if (code.length !== 6) {
      this.setData({ verifyError: '请输入 6 位验证码' });
      return;
    }
    this.setData({ verifyBusy: true, verifyError: '', verifyOk: '' });
    auth
      .verifyEmail(code)
      .then(() => {
        this.stopTimer('verifyTimer');
        this.setData({
          verifyBusy: false,
          verifyOpen: false,
          verifyCode: '',
          verifyCooldown: 0,
          verifyOk: '邮箱验证完成',
          user: Object.assign({}, this.data.user, { emailVerified: true }),
        });
        wx.showToast({ title: '邮箱已验证', icon: 'success', duration: 800 });
      })
      .catch((err) => {
        this.setData({
          verifyBusy: false,
          verifyError: (err && err.message) || '验证失败，请稍后重试',
        });
      });
  },

  /* ---------- 更换邮箱 ---------- */
  toggleChange() {
    this.setData({
      changeOpen: !this.data.changeOpen,
      newEmail: '',
      changeCode: '',
      changeError: '',
      changeOk: '',
    });
  },

  onChangeField(e) {
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    this.setData({ [field]: e.detail.value || '', changeError: '' });
  },

  sendChangeCode() {
    const newEmail = String(this.data.newEmail || '').trim().toLowerCase();
    if (!EMAIL_RE.test(newEmail)) {
      this.setData({ changeError: '请输入正确的新邮箱地址' });
      return;
    }
    if (this.data.changeSending || this.data.changeCooldown > 0) return;
    this.setData({ changeSending: true, changeError: '', changeOk: '' });
    auth
      .sendCode(newEmail, 'change')
      .then((res) => {
        this.setData({
          changeSending: false,
          changeOk: '验证码已发送至 ' + newEmail + '，请查收邮箱（含垃圾箱）。',
        });
        this.startCooldown('changeTimer', 'changeCooldown', (res && res.cooldown) || 60);
      })
      .catch((err) => {
        this.setData({
          changeSending: false,
          changeError: (err && err.message) || '验证码发送失败，请稍后重试',
        });
      });
  },

  submitChange() {
    if (this.data.changeBusy) return;
    const newEmail = String(this.data.newEmail || '').trim().toLowerCase();
    const code = String(this.data.changeCode || '').trim();
    if (!EMAIL_RE.test(newEmail)) {
      this.setData({ changeError: '请输入正确的新邮箱地址' });
      return;
    }
    if (code.length !== 6) {
      this.setData({ changeError: '请输入 6 位验证码' });
      return;
    }
    this.setData({ changeBusy: true, changeError: '', changeOk: '' });
    auth
      .changeEmail(newEmail, code)
      .then((res) => {
        const email = (res && res.email) || newEmail;
        this.stopTimer('changeTimer');
        this.setData({
          changeBusy: false,
          changeOpen: false,
          newEmail: '',
          changeCode: '',
          changeCooldown: 0,
          changeOk: '邮箱已更换，旧邮箱会收到一条变更通知',
          user: Object.assign({}, this.data.user, { email, emailVerified: true }),
        });
        wx.showToast({ title: '邮箱已更换', icon: 'success', duration: 800 });
      })
      .catch((err) => {
        this.setData({
          changeBusy: false,
          changeError: (err && err.message) || '更换邮箱失败，请稍后重试',
        });
      });
  },

  /* ---------- 修改密码 ---------- */
  togglePw() {
    this.setData({
      pwOpen: !this.data.pwOpen,
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
      pwError: '',
      pwOk: '',
    });
  },

  onPwField(e) {
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    this.setData({ [field]: e.detail.value || '', pwError: '' });
  },

  submitPw() {
    if (this.data.pwBusy) return;
    const currentPassword = String(this.data.currentPassword || '');
    const newPassword = String(this.data.newPassword || '');
    const confirmPassword = String(this.data.confirmPassword || '');
    if (!currentPassword) {
      this.setData({ pwError: '请输入当前密码' });
      return;
    }
    if (newPassword.length < 8) {
      this.setData({ pwError: '新密码至少 8 位' });
      return;
    }
    if (currentPassword === newPassword) {
      this.setData({ pwError: '新密码不能与当前密码相同' });
      return;
    }
    if (newPassword !== confirmPassword) {
      this.setData({ pwError: '两次输入的新密码不一致' });
      return;
    }
    this.setData({ pwBusy: true, pwError: '', pwOk: '' });
    auth
      .changePassword(currentPassword, newPassword)
      .then(() => {
        this.setData({
          pwBusy: false,
          pwOpen: false,
          currentPassword: '',
          newPassword: '',
          confirmPassword: '',
          pwOk: '密码已修改，其它设备已退出登录',
        });
        wx.showToast({ title: '密码已修改', icon: 'success', duration: 800 });
      })
      .catch((err) => {
        this.setData({
          pwBusy: false,
          pwError: (err && err.message) || '修改密码失败，请稍后重试',
        });
      });
  },

  goLogin() {
    wx.navigateTo({ url: '/pages/login/login' });
  },
});
