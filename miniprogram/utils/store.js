/**
 * 数据缓存与本地收藏：
 * - 目录 / 开发者名录 5 分钟内直接走内存/本地缓存，下拉刷新强制拉新
 * - 收藏保存在本地（小程序里没有账号级收藏接口）
 */
const api = require('./api');
const fmt = require('./format');

const CATALOG_KEY = 'solhub_catalog_v1';
const CREATORS_KEY = 'solhub_creators_v1';
const FAVS_KEY = 'solhub_favs';
const TTL = 5 * 60 * 1000;

let catalogMem = null;
let catalogAt = 0;
let catalogInflight = null;

let creatorsMem = null;
let creatorsAt = 0;
let creatorsInflight = null;

function readStorage(key) {
  try {
    return wx.getStorageSync(key) || null;
  } catch (e) {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    wx.setStorageSync(key, value);
  } catch (e) {
    /* 存储满了就算了，不影响页面使用 */
  }
}

function getCatalog(force) {
  const now = Date.now();
  if (!force && catalogMem && now - catalogAt < TTL) return Promise.resolve(catalogMem);
  if (!force && catalogInflight) return catalogInflight;

  if (!force) {
    const cached = readStorage(CATALOG_KEY);
    if (cached && Array.isArray(cached.items) && cached.items.length >= 20 && now - (cached.at || 0) < TTL) {
      catalogMem = cached.items;
      catalogAt = cached.at || 0;
      return Promise.resolve(catalogMem);
    }
  }

  catalogInflight = api
    .get('/catalog', { timeout: 20000 })
    .then((res) => {
      const items = Array.isArray(res.products)
        ? res.products.map(fmt.normalizeProduct).filter((p) => p.slug && p.name)
        : [];
      if (items.length >= 20) {
        catalogMem = items;
        catalogAt = Date.now();
        writeStorage(CATALOG_KEY, { at: catalogAt, items });
      }
      return items.length ? items : catalogMem || [];
    })
    .catch((err) => {
      const cached = readStorage(CATALOG_KEY);
      if (cached && Array.isArray(cached.items) && cached.items.length) {
        catalogMem = cached.items;
        catalogAt = cached.at || 0;
        return catalogMem;
      }
      throw err;
    })
    .then(
      (val) => {
        catalogInflight = null;
        return val;
      },
      (err) => {
        catalogInflight = null;
        throw err;
      }
    );
  return catalogInflight;
}

function getCreators(force) {
  const now = Date.now();
  if (!force && creatorsMem && now - creatorsAt < TTL) return Promise.resolve(creatorsMem);
  if (!force && creatorsInflight) return creatorsInflight;

  if (!force) {
    const cached = readStorage(CREATORS_KEY);
    if (cached && cached.data && Array.isArray(cached.data.creators) && now - (cached.at || 0) < TTL) {
      creatorsMem = cached.data;
      creatorsAt = cached.at || 0;
      return Promise.resolve(creatorsMem);
    }
  }

  creatorsInflight = api
    .get('/creators?limit=200', { timeout: 20000 })
    .then((res) => {
      const data = {
        total: Number(res.total) || 0,
        counts: res.counts || { all: 0, verified: 0, products: 0 },
        creators: Array.isArray(res.creators) ? res.creators.map(fmt.normalizeCreator) : [],
      };
      if (data.creators.length) {
        creatorsMem = data;
        creatorsAt = Date.now();
        writeStorage(CREATORS_KEY, { at: creatorsAt, data });
      }
      return data;
    })
    .catch((err) => {
      const cached = readStorage(CREATORS_KEY);
      if (cached && cached.data && Array.isArray(cached.data.creators) && cached.data.creators.length) {
        creatorsMem = cached.data;
        creatorsAt = cached.at || 0;
        return creatorsMem;
      }
      throw err;
    })
    .then(
      (val) => {
        creatorsInflight = null;
        return val;
      },
      (err) => {
        creatorsInflight = null;
        throw err;
      }
    );
  return creatorsInflight;
}

function getFavorites() {
  const list = readStorage(FAVS_KEY);
  return Array.isArray(list) ? list.filter((s) => typeof s === 'string' && s) : [];
}

function isFavorite(slug) {
  return getFavorites().indexOf(slug) >= 0;
}

function toggleFavorite(slug) {
  const list = getFavorites();
  const idx = list.indexOf(slug);
  let on = false;
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.unshift(slug);
    on = true;
  }
  writeStorage(FAVS_KEY, list.slice(0, 200));
  return on;
}

module.exports = {
  getCatalog,
  getCreators,
  getFavorites,
  isFavorite,
  toggleFavorite,
};
