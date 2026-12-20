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

module.exports = {
  getToken,
  getCachedUser,
  saveUser,
  setSession,
  clearSession,
  fetchMe,
  login,
  logout,
};
