/**
 * 接口层：全部走官网同源 /api（与网站共用 Worker）。
 * 登录后把 token 放进 X-Solhub-Session 头（与网站移动端同一套鉴权）。
 */
const ORIGIN = 'https://solhub.work';
const BASE = ORIGIN + '/api';
const TOKEN_KEY = 'solhub_token';

function authHeader(extra) {
  const header = Object.assign({ 'Content-Type': 'application/json' }, extra || {});
  try {
    const token = wx.getStorageSync(TOKEN_KEY);
    if (token) header['X-Solhub-Session'] = token;
  } catch (e) {
    /* 忽略存储异常 */
  }
  return header;
}

function request(path, opts) {
  const options = opts || {};
  const method = options.method || 'GET';
  const url = /^https?:\/\//i.test(path) ? path : BASE + path;
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method,
      data: options.data,
      header: authHeader(options.header),
      timeout: options.timeout || 15000,
      success(res) {
        const body = res.data;
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(body || {});
          return;
        }
        const err = new Error((body && body.error) || '请求失败（' + res.statusCode + '）');
        err.statusCode = res.statusCode;
        err.code = body && body.code;
        err.body = body;
        reject(err);
      },
      fail() {
        const err = new Error('网络不稳定，请稍后重试');
        err.network = true;
        reject(err);
      },
    });
  });
}

function get(path, opts) {
  return request(path, Object.assign({}, opts, { method: 'GET' }));
}

function post(path, data, opts) {
  return request(path, Object.assign({}, opts, { method: 'POST', data }));
}

function put(path, data, opts) {
  return request(path, Object.assign({}, opts, { method: 'PUT', data }));
}

module.exports = { ORIGIN, BASE, TOKEN_KEY, request, get, post, put };
