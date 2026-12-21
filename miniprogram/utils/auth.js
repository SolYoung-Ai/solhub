const api = require('./api');

const TOKEN_KEY = api.TOKEN_KEY;
const USER_KEY = 'solhub_user';

function getToken() {
  try {
    return wx.getStorageSync(TOKEN_KEY) || '';
  } catch (e) {
    return '';
  }
}

function getCachedUser() {
  try {
    return wx.getStorageSync(USER_KEY) || null;
  } catch (e) {
    return null;
  }
}

function saveUser(user) {
  try {
    if (user) wx.setStorageSync(USER_KEY, user);
  } catch (e) {
    /* 忽略 */
  }
}

function setSession(token, user) {
  try {
    if (token) wx.setStorageSync(TOKEN_KEY, token);
  } catch (e) {
    /* 忽略 */
  }
  saveUser(user);
}

function clearSession() {
  try {
    wx.removeStorageSync(TOKEN_KEY);
    wx.removeStorageSync(USER_KEY);
  } catch (e) {
    /* 忽略 */
  }
}

/** 拉当前登录用户：401 时自动清掉失效 token 并返回 null */
function fetchMe() {
  if (!getToken()) return Promise.resolve(null);
  return api
    .get('/me', { timeout: 12000 })
    .then((res) => {
      const user = res && res.user ? res.user : null;
      if (user) saveUser(user);
      return user;
    })
    .catch((err) => {
      if (err && err.statusCode === 401) {
        clearSession();
        return null;
      }
      throw err;
    });
}

/** 邮箱 + 密码登录（与网站同一套账号） */
function login(email, password) {
  return api
    .post('/auth/login', { email, password }, { timeout: 15000 })
    .then((res) => {
      if (!res || !res.token) throw new Error('登录失败，请稍后重试');
      setSession(res.token, res.user || null);
      return fetchMe().catch(() => res.user || null);
    });
}

function logout() {
  return api
    .post('/auth/logout', {}, { timeout: 8000 })
    .catch(() => ({}))
    .then(() => {
      clearSession();
    });
}

/** 发送邮箱验证码：purpose = register | verify | change | reset */
function sendCode(email, purpose) {
  return api.post('/auth/send-code', { email, purpose }, { timeout: 15000 });
}

/** 邮箱注册（成功即登录） */
function register(email, password, opts) {
  const o = opts || {};
  return api
    .post(
      '/auth/register',
      {
        email,
        password,
        displayName: o.displayName || '',
        handle: o.handle || '',
        code: o.code || '',
        ref: o.ref || '',
      },
      { timeout: 15000 }
    )
    .then((res) => {
      if (!res || !res.token) throw new Error('注册失败，请稍后重试');
      setSession(res.token, res.user || null);
      return fetchMe().catch(() => res.user || null);
    });
}

/** 找回密码：校验验证码并重置密码（不保存返回的新会话，让用户重新登录） */
function resetPassword(email, code, newPassword) {
  return api.post('/auth/reset-password', { email, code, newPassword }, { timeout: 15000 });
}

/** 验证当前登录邮箱 */
function verifyEmail(code) {
  return api.post('/auth/verify-email', { code }, { timeout: 15000 }).then((res) => {
    const cached = getCachedUser();
    if (cached) saveUser(Object.assign({}, cached, { emailVerified: true }));
    return res;
  });
}

/** 更换登录邮箱：先验证新邮箱验证码 */
function changeEmail(newEmail, code) {
  return api.post('/auth/change-email', { newEmail, code }, { timeout: 15000 }).then((res) => {
    const cached = getCachedUser();
    if (cached) saveUser(Object.assign({}, cached, { email: res.email || newEmail, emailVerified: true }));
    return res;
  });
}

/** 修改密码：成功后服务端会返回新的当前设备会话令牌 */
function changePassword(currentPassword, newPassword) {
  return api.post('/auth/change-password', { currentPassword, newPassword }, { timeout: 15000 }).then((res) => {
    if (res && res.token) {
      try {
        wx.setStorageSync(TOKEN_KEY, res.token);
      } catch (e) {
        /* 忽略 */
      }
    }
    return res;
  });
}

/** 更新公开资料（头像/昵称/用户名/简介/所在地/网站/联系方式/封面） */
function updateProfile(payload) {
  return api.put('/profile', payload, { timeout: 15000 }).then((res) => {
    const cached = getCachedUser();
    if (cached) {
      const next = Object.assign({}, cached);
      ['displayName', 'bio', 'location', 'website', 'contact', 'cover', 'handle'].forEach((k) => {
        if (typeof payload[k] === 'string') next[k] = res[k] !== undefined ? res[k] : payload[k];
      });
      if (res.handle) {
        next.handle = res.handle;
        next.login = res.handle;
      }
      saveUser(next);
    }
    return res;
  });
}

module.exports = {
  getToken,
  getCachedUser,
  saveUser,
  setSession,
  clearSession,
  fetchMe,
  login,
  logout,
  sendCode,
  register,
  resetPassword,
  verifyEmail,
  changeEmail,
  changePassword,
  updateProfile,
};
