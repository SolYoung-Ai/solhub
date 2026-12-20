const { ORIGIN } = require('./api');

/** 相对路径资源补全为官网绝对地址；空值或非法值返回空串 */
function assetUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.indexOf('//') === 0) return 'https:' + s;
  if (s.charAt(0) === '/') return ORIGIN + s;
  return '';
}

function monthText(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月';
}

const COVERS = ['aurora', 'ocean', 'forest', 'violet', 'sunset', 'slate'];
function coverClass(key) {
  const k = String(key || '');
  return 'cover-' + (COVERS.indexOf(k) >= 0 ? k : 'aurora');
}

/** 把 /catalog 的原始条目整理成页面直接可用的结构 */
function normalizeProduct(raw) {
  const p = raw || {};
  const kind = p.kind === 'tool' ? 'tool' : p.kind === 'site' ? 'site' : p.kind || 'site';
  const tags = Array.isArray(p.tags)
    ? p.tags.map((t) => String(t || '').trim()).filter(Boolean)
    : [];
  const publishedAt = String(p.published_at || p.publishedAt || '').slice(0, 10);
  const makerType = p.maker_type === 'company' ? 'company' : 'indie';
  const name = String(p.name || p.slug || '未命名');
  const shortDesc = String(p.short_desc || p.shortDescription || '').trim();
  const desc = String(p.description || '').trim() || shortDesc;
  return {
    slug: String(p.slug || ''),
    name,
    initial: name.slice(0, 1).toUpperCase(),
    shortDesc,
    desc,
    paragraphs: desc.split(/\n+/).map((s) => s.trim()).filter(Boolean),
    url: String(p.url || p.websiteUrl || ''),
    icon: assetUrl(p.icon),
    category: String(p.category || ''),
    categoryName: String(p.category_name || p.categoryName || p.category || ''),
    group: String(p.category_group || p.categoryGroup || ''),
    groupName: String(p.category_group_name || p.categoryGroupName || ''),
    tags,
    tagsText: tags.slice(0, 3).join(' · '),
    kind,
    kindText: kind === 'tool' ? '网页工具' : '网站',
    makerType,
    makerText: makerType === 'company' ? '平台工具' : '独立开发者',
    publishedAt,
    dayText: publishedAt ? publishedAt.slice(5) : '',
    developer: String(p.developer || ''),
    curator: p.curator === true,
    verified: (p.verification_status || p.verificationStatus || '') === 'verified',
    rank: Number(p.sort_rank) || 0,
  };
}

/** 我的产品（/my-products 返回字段是驼峰命名） */
function normalizeMyProduct(raw) {
  const p = raw || {};
  const name = String(p.name || p.slug || '未命名');
  const publishedAt = String(p.publishedAt || p.published_at || '').slice(0, 10);
  return {
    slug: String(p.slug || ''),
    name,
    initial: name.slice(0, 1).toUpperCase(),
    shortDesc: String(p.shortDescription || p.short_desc || '').trim(),
    icon: assetUrl(p.icon),
    dayText: publishedAt ? publishedAt.slice(5) : '',
    verified: (p.verificationStatus || p.verification_status || 'verified') === 'verified',
    hidden: !!p.hidden,
  };
}

/** 托管工具（/hosted/mine，字段随历史版本略有差异，做兼容兜底） */
function normalizeHostedTool(raw) {
  const t = raw || {};
  const name = String(t.name || t.title || t.slug || t.id || '未命名工具');
  return {
    id: String(t.id || ''),
    name,
    initial: name.slice(0, 1).toUpperCase(),
    desc: String(t.tagline || t.shortDescription || t.description || t.desc || '').trim(),
    icon: assetUrl(t.icon || t.logo || ''),
    at: String(t.createdAt || t.at || ''),
  };
}

/** 开发者名录（/creators） */
function normalizeCreator(raw) {
  const c = raw || {};
  const name = String(c.name || c.login || '');
  return {
    login: String(c.login || ''),
    name,
    initial: name.slice(0, 1).toUpperCase(),
    avatar: assetUrl(c.avatar),
    bio: String(c.bio || ''),
    website: String(c.website || ''),
    location: String(c.location || ''),
    joinedAt: String(c.joinedAt || ''),
    joinedText: monthText(c.joinedAt),
    verified: !!c.verified,
    official: !!c.official,
    productCount: Number(c.productCount) || 0,
  };
}

/** 公共主页用户（/users/<login>） */
function normalizeProfileUser(raw) {
  const u = raw || {};
  const name = String(u.name || u.displayName || u.login || '');
  return {
    login: String(u.login || ''),
    handle: String(u.handle || u.login || ''),
    name,
    initial: name.slice(0, 1).toUpperCase(),
    avatar: assetUrl(u.avatar),
    bio: String(u.bio || ''),
    website: String(u.website || ''),
    location: String(u.location || ''),
    joinedAt: String(u.joinedAt || ''),
    joinedText: monthText(u.joinedAt),
    verified: !!u.verified,
    official: !!u.official,
    cover: coverClass(u.cover),
  };
}

module.exports = {
  ORIGIN,
  assetUrl,
  monthText,
  coverClass,
  normalizeProduct,
  normalizeMyProduct,
  normalizeHostedTool,
  normalizeCreator,
  normalizeProfileUser,
};
