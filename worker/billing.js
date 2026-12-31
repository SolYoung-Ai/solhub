const LEDGER_MAX = 200;
const REDEEM_INDEX_MAX = 300;
const REDEEM_INDEX = "redeem:index";
const SPONSOR_STATS_KEY = "sponsor:stats:v1";
const SPONSOR_STATS_DEDUPE_MS = 10 * 60 * 1000;
const SPONSOR_STATS_MAX = 200;

/* 产品点击 / 收藏统计、站内通知、AI 每日额度与 AI 次卡剩余次数的存储。
   这些数据共同特点是「每次用户动作都会变一次」——放 KV 会把免费 1000 写/天打满，
   改放全局账务 DO：强一致、不占 KV 写入额度，读取不落 KV。 */
const PRODUCT_STATS_KEY = "stats:product:v1";
const PRODUCT_CLICK_DEDUPE_MS = 10 * 60 * 1000;
const PRODUCT_CLICKS_MAX = 400;
const PRODUCT_FAVS_MAX = 400;
const PRODUCT_FAVS_SEEN_MAX = 8000;
const PRODUCT_FAVS_VOTES_MAX = 20000;

const NOTIF_STORE_PREFIX = "notif:";
const NOTIF_MAX = 50;
const NOTIF_TTL_MS = 60 * 60 * 24 * 90;

const AI_QUOTA_KEY_PREFIX = "aiq:";
const AI_QUOTA_KINDS = new Set(["chat", "ai"]);
const AI_QUOTA_USERS_MAX = 5000;
const AI10_STORE_PREFIX = "ai10:";
const SESSION_INDEX_PREFIX = "sessidx:";
const SESSION_INDEX_TTL_MS = 30 * 24 * 3600 * 1000;
const REWARD_STATE_PREFIX = "rewardstate:";
const ANALYTICS_KEY = "analytics:daily:v1";
const ANALYTICS_KEEP_DAYS = 120;
const GIFT_MAIL_STATE_KEY = "mail:gift:new-year-2027:v1";
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const UID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeProductCounts(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value)) {
    const n = Math.floor(Number(raw));
    if (/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(key) && Number.isFinite(n) && n > 0) out[key] = n;
  }
  return out;
}

function normalizeTimeMap(value, now = Date.now(), maxAgeMs = 0) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value)) {
    if (!key || key.length > 220) continue;
    const t = Number(raw);
    if (!Number.isFinite(t) || t <= 0) continue;
    if (maxAgeMs > 0 && now - t >= maxAgeMs) continue;
    out[key] = t;
  }
  return out;
}

function normalizeNotifItems(raw, now = Date.now()) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(raw)) return out;
  for (const n of raw) {
    if (!n || typeof n !== "object" || !n.id) continue;
    const id = String(n.id).slice(0, 80);
    if (!id || seen.has(id)) continue;
    const at = String(n.at || "");
    const t = Date.parse(at);
    if (Number.isFinite(t) && now - t > NOTIF_TTL_MS) continue;
    seen.add(id);
    const giftId = String(n.giftId || "").trim().slice(0, 80);
    out.push({
      id,
      type: String(n.type || "system").slice(0, 24),
      title: String(n.title || "").slice(0, 80),
      body: String(n.body || "").slice(0, 160),
      href: String(n.href || "").slice(0, 240),
      at: Number.isFinite(t) ? new Date(t).toISOString() : new Date(now).toISOString(),
      read: !!n.read,
      ...(giftId
        ? {
            giftId,
            giftPoints: Math.max(0, Math.floor(numberOrZero(n.giftPoints))),
            claimed: !!n.claimed,
            ...(n.claimedAt ? { claimedAt: String(n.claimedAt).slice(0, 40) } : {}),
            ...(n.giftExpiresAt ? { giftExpiresAt: String(n.giftExpiresAt).slice(0, 40) } : {}),
          }
        : {}),
    });
    if (out.length >= NOTIF_MAX) break;
  }
  return out;
}

function normalizeAiQuota(value) {
  const state = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const users = {};
  if (state.users && typeof state.users === "object" && !Array.isArray(state.users)) {
    for (const [sid, raw] of Object.entries(state.users)) {
      const n = Math.floor(Number(raw));
      if (sid && sid.length <= 160 && Number.isFinite(n) && n > 0) users[sid] = n;
    }
  }
  return { day: String(state.day || ""), users, all: Math.max(0, Math.floor(numberOrZero(state.all))) };
}

function normalizeAnalyticsState(raw) {
  const state = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const days = {};
  if (state.days && typeof state.days === "object" && !Array.isArray(state.days)) {
    for (const [day, val] of Object.entries(state.days)) {
      if (!DAY_RE.test(day) || !val || typeof val !== "object" || Array.isArray(val)) continue;
      const numOrNull = (v) => {
        if (v == null || v === "") return null;
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(0, n) : null;
      };
      const visitors = numOrNull(val.visitors);
      const requests = numOrNull(val.requests);
      const cachedPercent = numOrNull(val.cachedPercent);
      const signups = Math.max(0, Math.floor(numberOrZero(val.signups)));
      days[day] = {
        visitors: visitors == null ? null : Math.floor(visitors),
        requests: requests == null ? null : Math.floor(requests),
        cachedPercent: cachedPercent == null ? null : Math.round(cachedPercent * 10) / 10,
        signups,
      };
    }
  }
  return {
    days,
    updatedAt: String(state.updatedAt || ""),
    signupsSeededAt: String(state.signupsSeededAt || ""),
    trafficBackfillAt: String(state.trafficBackfillAt || ""),
  };
}

function pruneAnalyticsState(state) {
  const keys = Object.keys(state.days).sort();
  if (keys.length <= ANALYTICS_KEEP_DAYS) return state;
  const keep = {};
  for (const key of keys.slice(-ANALYTICS_KEEP_DAYS)) keep[key] = state.days[key];
  state.days = keep;
  return state;
}

function pruneTimeEntries(map, max) {
  const entries = Object.entries(map && typeof map === "object" ? map : {});
  if (entries.length <= max) return Object.fromEntries(entries);
  entries.sort((a, b) => Number(a[1]) - Number(b[1]));
  return Object.fromEntries(entries.slice(entries.length - max));
}

function pruneAiQuotaUsers(state) {
  const ids = Object.keys(state.users);
  if (ids.length <= AI_QUOTA_USERS_MAX) return;
  ids.sort((a, b) => (Number(state.users[b]) || 0) - (Number(state.users[a]) || 0));
  const keep = new Set(ids.slice(0, AI_QUOTA_USERS_MAX));
  for (const id of ids) if (!keep.has(id)) delete state.users[id];
}

class BillingError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra || null;
  }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function requiredText(value, name) {
  const text = String(value ?? "").trim();
  if (!text) throw new BillingError(400, "INVALID_ARGUMENT", `${name} is required`);
  return text;
}

function requiredNumber(value, name) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new BillingError(400, "INVALID_ARGUMENT", `${name} must be a finite number`);
  }
  return number;
}

function nonNegativeNumber(value, name) {
  const number = requiredNumber(value, name);
  if (number < 0) throw new BillingError(400, "INVALID_ARGUMENT", `${name} must not be negative`);
  return number;
}

function numberOrZero(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function sponsorCountMap(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value)) {
    const n = Math.floor(Number(raw));
    if (/^[a-z0-9_-]{3,64}$/.test(key) && Number.isFinite(n) && n > 0) out[key] = n;
  }
  return out;
}

function sponsorTimeMap(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value)) {
    const t = Number(raw);
    if (key.length <= 160 && Number.isFinite(t) && t > 0) out[key] = t;
  }
  return out;
}

function normalizeSponsorStats(raw) {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  /* 只保留点击统计；历史曝光字段（imp/di）不再读取，下次写入点击时自然清掉 */
  return {
    clk: sponsorCountMap(value.clk),
    dc: sponsorTimeMap(value.dc),
  };
}

function pruneSponsorStats(state, now = Date.now()) {
  for (const key of Object.keys(state.dc)) {
    if (now - Number(state.dc[key]) >= SPONSOR_STATS_DEDUPE_MS) delete state.dc[key];
  }
  const ids = Object.keys(state.clk);
  if (ids.length <= SPONSOR_STATS_MAX) return;
  ids.sort((a, b) => (Number(state.clk[b]) || 0) - (Number(state.clk[a]) || 0));
  const keep = new Set(ids.slice(0, SPONSOR_STATS_MAX));
  for (const id of Object.keys(state.clk)) if (!keep.has(id)) delete state.clk[id];
  for (const key of Object.keys(state.dc)) {
    const id = key.split(":")[0];
    if (!keep.has(id)) delete state.dc[key];
  }
}

function normalizeWallet(value) {
  const wallet = value && typeof value === "object" ? value : {};
  const balance = numberOrZero(wallet.balance);
  const normalized = {
    balance,
    spent: numberOrZero(wallet.spent),
    earned: wallet.earned == null ? balance : numberOrZero(wallet.earned),
  };
  if (wallet.updatedAt) normalized.updatedAt = String(wallet.updatedAt);
  return normalized;
}

function ledgerTime(entry) {
  const raw = entry.at ?? entry.createdAt ?? entry.timestamp;
  const time = typeof raw === "number" ? raw : Date.parse(String(raw || ""));
  return Number.isFinite(time) ? time : 0;
}

function normalizeLedger(...groups) {
  const ids = new Set();
  const serialized = new Set();
  const rows = [];
  let order = 0;

  for (const group of groups) {
    if (!Array.isArray(group)) continue;
    for (const raw of group) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const entry = { ...raw };
      const id = entry.id == null || entry.id === "" ? "" : String(entry.id);
      const content = JSON.stringify(entry);
      if ((id && ids.has(id)) || serialized.has(content)) continue;
      if (id) ids.add(id);
      serialized.add(content);
      rows.push({ entry, time: ledgerTime(entry), order: order++ });
    }
  }

  rows.sort((a, b) => b.time - a.time || a.order - b.order);
  return rows.slice(0, LEDGER_MAX).map((row) => row.entry);
}

async function ensureAccount(storage, uid, legacy) {
  const walletKey = `wallet:${uid}`;
  const ledgerKey = `ledger:${uid}`;
  const existing = await storage.get(walletKey);
  if (existing != null) {
    return {
      wallet: normalizeWallet(existing),
      ledger: normalizeLedger(await storage.get(ledgerKey)),
    };
  }

  const sources = legacy && Array.isArray(legacy.sources) ? legacy.sources : [];
  let selected = null;
  for (const source of sources) {
    if (!source || !source.wallet || typeof source.wallet !== "object") continue;
    const candidate = normalizeWallet(source.wallet);
    if (selected && (
      selected.balance !== candidate.balance
      || selected.spent !== candidate.spent
      || selected.earned !== candidate.earned
    )) {
      throw new BillingError(409, "WALLET_CONFLICT", "legacy wallets disagree");
    }
    if (!selected) selected = candidate;
  }

  const wallet = selected || normalizeWallet(null);
  const ledger = normalizeLedger(...sources.map((source) => source && source.ledger));
  await storage.put(walletKey, wallet);
  await storage.put(ledgerKey, ledger);
  return { wallet, ledger };
}

async function applyPoints(storage, uid, account, amount, entry, options = {}) {
  const at = new Date().toISOString();
  const previous = normalizeWallet(account.wallet);
  const wallet = {
    balance: previous.balance + amount,
    spent: previous.spent + (options.trackSpend === false ? 0 : Math.max(0, -amount)),
    earned: previous.earned + Math.max(0, amount),
    updatedAt: at,
  };
  const ledgerEntry = {
    ...(entry || {}),
    id: crypto.randomUUID(),
    at,
    amount,
  };
  const ledger = normalizeLedger([ledgerEntry], account.ledger);

  await storage.put(`wallet:${uid}`, wallet);
  await storage.put(`ledger:${uid}`, ledger);
  account.wallet = wallet;
  account.ledger = ledger;
  return { wallet, ledgerEntry };
}

function adjustEntry(value, amount) {
  const entry = value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
  entry.type = String(entry.type || "adjust");
  entry.ref = String(entry.ref || "");
  entry.note = String(entry.note || (amount < 0 ? "积分扣减" : "积分调整"));
  return entry;
}

function normalizeCode(value) {
  return String(value ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

function normalizeRedeemRecord(value, fallbackCode = "") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const code = normalizeCode(value.code || fallbackCode);
  const points = Number(value.points);
  if (!code || !Number.isFinite(points) || points < 0) return null;
  return { ...value, code, points, used: Boolean(value.used) };
}

function redeemTime(record) {
  const raw = record.createdAt;
  const time = typeof raw === "number" ? raw : Date.parse(String(raw || ""));
  return Number.isFinite(time) ? time : 0;
}

function buildRedeemIndex(records) {
  const byCode = new Map();
  let order = 0;
  const rows = [];
  for (const record of records) {
    if (!record || !record.code) continue;
    if (byCode.has(record.code)) {
      const previous = byCode.get(record.code);
      previous.record = record;
      continue;
    }
    const row = { record, order: order++ };
    byCode.set(record.code, row);
    rows.push(row);
  }
  rows.sort((a, b) => redeemTime(b.record) - redeemTime(a.record) || a.order - b.order);
  return rows.slice(0, REDEEM_INDEX_MAX).map((row) => row.record);
}

async function readRedeemIndex(storage) {
  const raw = await storage.get(REDEEM_INDEX);
  if (!Array.isArray(raw)) return [];
  return raw.map((record) => normalizeRedeemRecord(record)).filter(Boolean);
}

async function importLegacyRedeem(storage, legacyRecords, indexRecords) {
  if (!Array.isArray(legacyRecords)) return;
  for (const raw of legacyRecords) {
    const record = normalizeRedeemRecord(raw);
    if (!record) continue;
    const key = `redeem:${record.code}`;
    const existing = await storage.get(key);
    if (existing != null) {
      const normalized = normalizeRedeemRecord(existing);
      if (normalized) indexRecords.push(normalized);
      continue;
    }
    await storage.put(key, record);
    indexRecords.push(record);
  }
}

function legacyGrant(value, captureId, fallbackUid) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const uid = String(value.uid || value.sid || fallbackUid || "").trim();
  const points = Number(value.points);
  if (!uid || !Number.isFinite(points)) return null;
  const originalTxn = String(value.txn || "").trim();
  if (originalTxn !== captureId) {
    throw new BillingError(409, "PAYMENT_CONFLICT", "legacy grant belongs to another transaction");
  }
  return {
    uid,
    sid: uid,
    points,
    txn: captureId,
    at: String(value.at || new Date().toISOString()),
  };
}

export class SolHubBilling {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    if (request.method !== "POST") {
      return json(
        { ok: false, error: "method not allowed", code: "METHOD_NOT_ALLOWED" },
        405,
        { Allow: "POST" },
      );
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid json", code: "INVALID_JSON" }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ ok: false, error: "invalid json body", code: "INVALID_JSON" }, 400);
    }

    try {
      const action = String(body.action || "").trim();
      if (!action) throw new BillingError(400, "ACTION_REQUIRED", "action is required");
      const result = await this.ctx.storage.transaction(
        () => this.dispatch(action, body, this.ctx.storage),
      );
      return json(result);
    } catch (error) {
      if (error instanceof BillingError) {
        return json(
          { ok: false, error: error.message, code: error.code, ...(error.extra || {}) },
          error.status,
        );
      }
      return json({ ok: false, error: "internal error", code: "INTERNAL_ERROR" }, 500);
    }
  }

  async dispatch(action, body, storage) {
    switch (action) {
      case "snapshot": return this.snapshot(body, storage);
      case "walletList": return this.walletList(body, storage);
      case "adjust": return this.adjust(body, storage);
      case "paypalState": return this.paypalState(body, storage);
      case "paypalGrant": return this.paypalGrant(body, storage);
      case "paypalRefund": return this.paypalRefund(body, storage);
      case "opcpayState": return this.opcpayState(body, storage);
      case "opcpayBegin": return this.opcpayBegin(body, storage);
      case "opcpayDeliver": return this.opcpayDeliver(body, storage);
      case "opcpayFail": return this.opcpayFail(body, storage);
      case "redeemCreate": return this.redeemCreate(body, storage);
      case "redeemList": return this.redeemList(body, storage);
      case "redeem": return this.redeem(body, storage);
      case "bountyClaim": return this.bountyClaim(body, storage);
      case "bountyClose": return this.bountyClose(body, storage);
      case "cardClaim": return this.cardClaim(body, storage);
      case "loginAttempt": return this.loginAttempt(body, storage);
      case "loginSuccess": return this.loginSuccess(body, storage);
      case "purgeAccount": return this.purgeAccount(body, storage);
      case "budget": return this.budget(body, storage);
      case "sponsorClick": return this.sponsorClick(body, storage);
      case "sponsorStats": return this.sponsorStats(body, storage);
      case "productClick": return this.productClick(body, storage);
      case "productFav": return this.productFav(body, storage);
      case "productClicksGet": return this.productClicksGet(body, storage);
      case "productFavsGet": return this.productFavsGet(body, storage);
      case "productFavRemoveUser": return this.productFavRemoveUser(body, storage);
      case "notifList": return this.notifList(body, storage);
      case "notifPush": return this.notifPush(body, storage);
      case "notifRead": return this.notifRead(body, storage);
      case "notifGiftClaimed": return this.notifGiftClaimed(body, storage);
      case "notifBroadcastGift": return this.notifBroadcastGift(body, storage);
      case "aiQuotaRead": return this.aiQuotaRead(body, storage);
      case "aiQuotaTake": return this.aiQuotaTake(body, storage);
      case "aiQuotaRollback": return this.aiQuotaRollback(body, storage);
      case "ai10Get": return this.ai10Get(body, storage);
      case "ai10Set": return this.ai10Set(body, storage);
      case "sessionIndexAdd": return this.sessionIndexAdd(body, storage);
      case "sessionIndexList": return this.sessionIndexList(body, storage);
      case "sessionIndexRemove": return this.sessionIndexRemove(body, storage);
      case "sessionIndexClear": return this.sessionIndexClear(body, storage);
      case "rewardStateGet": return this.rewardStateGet(body, storage);
      case "rewardInvSet": return this.rewardInvSet(body, storage);
      case "rewardClaimsSet": return this.rewardClaimsSet(body, storage);
      case "rewardStateClear": return this.rewardStateClear(body, storage);
      case "analyticsGet": return this.analyticsGet(body, storage);
      case "analyticsSignup": return this.analyticsSignup(body, storage);
      case "analyticsMergeTraffic": return this.analyticsMergeTraffic(body, storage);
      case "analyticsSeedSignups": return this.analyticsSeedSignups(body, storage);
      case "mailGiftGet": return this.mailGiftGet(body, storage);
      case "mailGiftSet": return this.mailGiftSet(body, storage);
      case "vcodeClaim": return this.vcodeClaim(body, storage);
      case "vcodeRelease": return this.vcodeRelease(body, storage);
      default: throw new BillingError(404, "UNKNOWN_ACTION", "unknown action");
    }
  }

  async snapshot(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    const account = await ensureAccount(storage, uid, body.legacy);
    return { ok: true, wallet: account.wallet, ledger: account.ledger };
  }

  /** 管理后台批量查余额：只读已有 wallet 键，不新建账户、不写流水 */
  async walletList(body, storage = this.ctx.storage) {
    const list = Array.isArray(body.uids) ? body.uids : [];
    const wallets = {};
    for (const raw of list.slice(0, 200)) {
      const uid = String(raw || "").trim().toLowerCase();
      if (!uid || uid.length > 128) continue;
      const wallet = await storage.get(`wallet:${uid}`);
      wallets[uid] = wallet ? numberOrZero(wallet.balance) : 0;
    }
    return { ok: true, wallets };
  }

  async adjust(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    const amount = requiredNumber(body.amount, "amount");
    const entry = adjustEntry(body.entry, amount);
    const opId = String(body.opId ?? "").trim();
    const opKey = opId ? `op:${uid}:${opId}` : "";

    if (opKey) {
      const previous = await storage.get(opKey);
      if (previous) {
        if (
          Number(previous.amount) !== amount
          || String(previous.ref || "") !== entry.ref
          || String(previous.type || "") !== entry.type
        ) {
          throw new BillingError(409, "OP_CONFLICT", "operation id was used with different parameters");
        }
        const account = await ensureAccount(storage, uid, body.legacy);
        return {
          ok: true,
          wallet: previous.wallet || account.wallet,
          applied: numberOrZero(previous.applied),
          dup: true,
        };
      }
    }

    const account = await ensureAccount(storage, uid, body.legacy);
    let applied = amount;
    if (amount < 0 && body.clamp) {
      applied = -Math.min(-amount, Math.max(0, account.wallet.balance));
    } else if (amount < 0 && account.wallet.balance + amount < 0) {
      throw new BillingError(402, "INSUFFICIENT_POINTS", "insufficient points");
    }

    const { wallet } = await applyPoints(storage, uid, account, applied, entry);
    if (opKey) {
      await storage.put(opKey, {
        amount,
        applied,
        type: entry.type,
        ref: entry.ref,
        wallet,
        at: new Date().toISOString(),
      });
    }
    return { ok: true, wallet, applied, dup: false };
  }

  async paypalState(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    const txn = requiredText(body.txn, "txn");
    const account = await ensureAccount(storage, uid, body.legacy);
    const grant = await storage.get(`pp:grant:${txn}`);
    if (grant && String(grant.uid || grant.sid || "") !== uid) {
      throw new BillingError(409, "PAYMENT_CONFLICT", "transaction belongs to another account");
    }
    return {
      ok: true,
      wallet: account.wallet,
      grant: grant ? { uid, points: numberOrZero(grant.points), txn } : null,
    };
  }

  async paypalGrant(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    const points = nonNegativeNumber(body.points, "points");
    const txn = requiredText(body.txn, "txn");
    const key = `pp:grant:${txn}`;
    const previous = await storage.get(key);

    if (previous) {
      const owner = String(previous.uid || previous.sid || "");
      if (owner !== uid || Number(previous.points) !== points) {
        throw new BillingError(409, "PAYMENT_CONFLICT", "transaction was granted with different parameters");
      }
      const account = await ensureAccount(storage, owner, body.legacy);
      return { ok: true, wallet: account.wallet, dup: true };
    }

    const account = await ensureAccount(storage, uid, body.legacy);
    const grant = { uid, sid: uid, points, txn, at: new Date().toISOString() };
    if (body.legacyGrant != null) {
      const imported = legacyGrant(body.legacyGrant, txn, uid);
      if (!imported || imported.uid !== uid || imported.points !== points) {
        throw new BillingError(409, "PAYMENT_CONFLICT", "legacy grant has different parameters");
      }
      await storage.put(key, grant);
      return { ok: true, wallet: account.wallet, dup: true };
    }

    const note = String(body.note || `PayPal 充值 ${points} 积分`);
    const { wallet } = await applyPoints(storage, uid, account, points, {
      type: "recharge",
      note,
      ref: `paypal:${txn}`,
    });
    await storage.put(key, grant);
    return { ok: true, wallet, dup: false };
  }

  async paypalRefund(body, storage = this.ctx.storage) {
    const captureId = requiredText(body.captureId, "captureId");
    const refundKey = `pp:refund:${captureId}`;
    const previous = await storage.get(refundKey);
    if (previous) {
      const uid = requiredText(previous.uid || previous.sid, "uid");
      const account = await ensureAccount(storage, uid, body.legacy);
      return {
        ok: true,
        handled: true,
        uid,
        points: numberOrZero(previous.points),
        txn: String(previous.txn || captureId),
        dup: true,
        wallet: account.wallet,
      };
    }

    const grantKey = `pp:grant:${captureId}`;
    let grant = await storage.get(grantKey);
    if (!grant) {
      grant = legacyGrant(body.legacyGrant, captureId, body.uid);
      if (grant) await storage.put(grantKey, grant);
    }
    if (!grant) {
      if (String(body.uid ?? "").trim()) {
        await ensureAccount(storage, requiredText(body.uid, "uid"), body.legacy);
      }
      return { ok: true, handled: false };
    }

    const uid = String(grant.uid || grant.sid || "").trim();
    if (!uid) {
      if (String(body.uid ?? "").trim()) {
        await ensureAccount(storage, requiredText(body.uid, "uid"), body.legacy);
      }
      return { ok: true, handled: false };
    }
    const account = await ensureAccount(storage, uid, body.legacy);
    const grantPoints = Math.abs(numberOrZero(grant.points));
    const deducted = Math.min(grantPoints, Math.max(0, account.wallet.balance));
    const points = deducted === 0 ? 0 : -deducted;
    let wallet = account.wallet;
    if (points !== 0) {
      ({ wallet } = await applyPoints(storage, uid, account, points, {
        type: "refund",
        note: `PayPal 退款扣回 ${numberOrZero(grant.points)} 积分`,
        ref: `paypal:refund:${captureId}`,
      }, { trackSpend: false }));
    }
    await storage.put(refundKey, {
      uid,
      sid: uid,
      points,
      txn: captureId,
      grantPoints: numberOrZero(grant.points),
      wallet,
      at: new Date().toISOString(),
    });
    return { ok: true, handled: true, uid, points, txn: captureId, dup: false, wallet };
  }

  async opcpayState(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    const account = await ensureAccount(storage, uid, body.legacy);
    const key = `opcpay:pending:${uid}`;
    const migratedKey = `opcpay:migrated:${uid}`;
    let pending = await storage.get(key);
    const migrated = await storage.get(migratedKey);
    if (pending == null && !migrated && body.legacyPending && typeof body.legacyPending === "object") {
      pending = { ...body.legacyPending };
      await storage.put(key, pending);
    }
    if (!migrated) await storage.put(migratedKey, true);
    return { ok: true, pending: pending ?? null, wallet: account.wallet };
  }

  async opcpayBegin(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    const idem = requiredText(body.idem, "idem");
    const amount = nonNegativeNumber(body.amount, "amount");
    const account = await ensureAccount(storage, uid, body.legacy);
    const key = `opcpay:pending:${uid}`;
    const previous = await storage.get(key);
    if (previous != null) return { ok: true, pending: previous, created: false, wallet: account.wallet };

    const pending = { stage: "consume", idem, amount };
    await storage.put(key, pending);
    return { ok: true, pending, created: true, wallet: account.wallet };
  }

  async opcpayDeliver(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    const idem = requiredText(body.idem, "idem");
    const amount = nonNegativeNumber(body.amount, "amount");
    const account = await ensureAccount(storage, uid, body.legacy);
    const deliveryKey = `opcpay:delivery:${idem}`;
    const pendingKey = `opcpay:pending:${uid}`;
    const previous = await storage.get(deliveryKey);
    const ref = `opcpay:${idem}`;
    const inLedger = account.ledger.some((entry) => String(entry.ref || "") === ref);

    if (previous) {
      if (String(previous.uid || "") !== uid || Number(previous.amount) !== amount) {
        throw new BillingError(409, "PAYMENT_CONFLICT", "delivery id was used with different parameters");
      }
      await storage.delete(pendingKey);
      return { ok: true, wallet: account.wallet, added: amount, dup: true };
    }
    if (inLedger) {
      const legacyEntry = account.ledger.find((entry) => String(entry.ref || "") === ref);
      if (Number(legacyEntry.amount) !== amount) {
        throw new BillingError(409, "PAYMENT_CONFLICT", "legacy delivery has a different amount");
      }
      await storage.delete(pendingKey);
      return { ok: true, wallet: account.wallet, added: amount, dup: true };
    }

    const { wallet } = await applyPoints(storage, uid, account, amount, {
      type: "recharge",
      note: `支付宝充值 ${amount} 积分`,
      ref,
    });
    await storage.put(deliveryKey, { uid, idem, amount, at: new Date().toISOString() });
    await storage.delete(pendingKey);
    return { ok: true, wallet, added: amount, dup: false };
  }

  async opcpayFail(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    const idem = requiredText(body.idem, "idem");
    await ensureAccount(storage, uid, body.legacy);
    const key = `opcpay:pending:${uid}`;
    const pending = await storage.get(key);
    if (pending && String(pending.idem || "") === idem) await storage.delete(key);
    return { ok: true };
  }

  async redeemCreate(body, storage = this.ctx.storage) {
    if (!Array.isArray(body.records)) {
      throw new BillingError(400, "INVALID_ARGUMENT", "records must be an array");
    }
    const records = body.records.map((raw) => {
      const record = normalizeRedeemRecord(raw);
      if (!record) throw new BillingError(400, "INVALID_ARGUMENT", "invalid redeem record");
      return record;
    });
    const batchCodes = new Set();
    for (const record of records) {
      if (batchCodes.has(record.code)) {
        throw new BillingError(409, "REDEEM_CONFLICT", "duplicate redeem code in batch");
      }
      batchCodes.add(record.code);
    }

    const indexRecords = await readRedeemIndex(storage);
    await importLegacyRedeem(storage, body.legacyRecords, indexRecords);
    for (const record of records) {
      if (await storage.get(`redeem:${record.code}`) != null) {
        throw new BillingError(409, "REDEEM_CONFLICT", "redeem code already exists");
      }
    }
    for (const record of records) {
      await storage.put(`redeem:${record.code}`, record);
      indexRecords.push(record);
    }
    await storage.put(REDEEM_INDEX, buildRedeemIndex(indexRecords));
    return { ok: true, codes: records };
  }

  async redeemList(body, storage = this.ctx.storage) {
    const indexRecords = await readRedeemIndex(storage);
    await importLegacyRedeem(storage, body.legacyRecords, indexRecords);
    const codes = buildRedeemIndex(indexRecords);
    await storage.put(REDEEM_INDEX, codes);
    return { ok: true, codes };
  }

  /**
   * 悬赏托管状态：剩余名额 + 已领奖反馈。
   * 以前完全靠 KV 整表读改写，并发/缓存会让同一条反馈重复发奖，或 1 个名额发出 N 份；
   * 挪进 DO 事务后「名额扣减 + 单反馈幂等 + 发积分」一次原子提交。
   * 老悬赏首次进入时用调用方传来的 KV 快照初始化，后面的判断只认 DO。
   */
  async bountyStateRead(storage, body) {
    const bountyId = requiredText(body.bountyId, "bountyId");
    const key = `bounty:${bountyId}`;
    let state = await storage.get(key);
    const unit = Math.max(0, numberOrZero(body.unit));
    if (!state || typeof state !== "object") {
      const slots = Math.max(0, Math.min(100, Math.floor(numberOrZero(body.slots))));
      const rawRemaining = body.remaining == null ? slots : Math.floor(numberOrZero(body.remaining));
      const claimed = {};
      if (Array.isArray(body.acceptedReplies)) {
        for (const id of body.acceptedReplies) {
          if (id) claimed[String(id)] = true;
        }
      }
      /* 剩余名额不能超过「总名额 − 已采纳数」：KV 快照陈旧时也不会多放名额 */
      const remaining = Math.max(0, Math.min(slots, rawRemaining, slots - Object.keys(claimed).length));
      const total = slots * unit;
      const walletPaid = body.walletPaid == null
        ? total
        : Math.max(0, Math.min(total, numberOrZero(body.walletPaid)));
      const paidOut = Math.max(0, numberOrZero(body.paidOut));
      state = { slots, remaining, claimed, closed: false, unit, walletPaid, paidOut };
      await storage.put(key, state);
    } else if (state.walletPaid == null || state.paidOut == null || state.unit == null) {
      /* 兼容旧状态：缺字段时补齐，避免退款把权益卡面值当现金退给用户 */
      const slots = Math.max(0, Math.floor(numberOrZero(state.slots)));
      const total = slots * unit;
      if (state.unit == null) state.unit = unit;
      if (state.walletPaid == null) {
        state.walletPaid = body.walletPaid == null
          ? total
          : Math.max(0, Math.min(total, numberOrZero(body.walletPaid)));
      }
      if (state.paidOut == null) state.paidOut = Math.max(0, numberOrZero(body.paidOut));
      await storage.put(key, state);
    }
    return { bountyId, key, state };
  }

  async bountyClaim(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    const replyId = requiredText(body.replyId, "replyId");
    const payout = requiredNumber(body.payout, "payout");
    if (payout <= 0) throw new BillingError(400, "INVALID_ARGUMENT", "payout must be positive");
    const { key, state, bountyId } = await this.bountyStateRead(storage, body);
    if (state.closed) throw new BillingError(409, "BOUNTY_CLOSED", "悬赏已结束");
    if (state.claimed && state.claimed[replyId]) {
      throw new BillingError(409, "BOUNTY_ALREADY_PAID", "这条反馈的奖励已经发放过了");
    }
    if ((Number(state.remaining) || 0) <= 0) {
      throw new BillingError(409, "BOUNTY_NO_SLOTS", "悬赏名额已经用完");
    }
    const account = await ensureAccount(storage, uid, body.legacy);
    const { wallet } = await applyPoints(storage, uid, account, payout, {
      type: "bounty_reward",
      note: String(body.note || "悬赏反馈被采纳").slice(0, 80),
      ref: String(body.ref || bountyId || ""),
    });
    state.remaining = Math.max(0, Number(state.remaining) - 1);
    state.paidOut = Math.max(0, numberOrZero(state.paidOut)) + payout;
    state.claimed = { ...(state.claimed || {}), [replyId]: new Date().toISOString() };
    await storage.put(key, state);
    return { ok: true, wallet, payout, remaining: state.remaining };
  }

  async bountyClose(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    const unit = nonNegativeNumber(body.unit, "unit");
    const { key, state, bountyId } = await this.bountyStateRead(storage, body);
    if (state.closed) {
      return { ok: true, closed: true, dup: true, refund: 0, remaining: 0, wallet: null };
    }
    const remaining = Math.max(0, Math.floor(numberOrZero(state.remaining)));
    const closeUnit = numberOrZero(state.unit) || unit;
    const grossRemaining = Math.max(0, Math.floor(remaining * closeUnit));
    /* 只能退「实际从钱包扣掉、且尚未赔付出去」的现金部分：
       用权益卡抵掉的托管额不能折成积分退回，否则等于把卡套现。 */
    const cashLeft = Math.max(0, numberOrZero(state.walletPaid) - numberOrZero(state.paidOut));
    const refund = Math.max(0, Math.min(grossRemaining, cashLeft));
    let wallet = null;
    if (refund > 0) {
      const account = await ensureAccount(storage, uid, body.legacy);
      const applied = await applyPoints(storage, uid, account, refund, {
        type: "bounty_refund",
        note: String(body.note || "悬赏退回剩余托管").slice(0, 80),
        ref: String(body.ref || bountyId || ""),
      });
      wallet = applied.wallet;
    }
    state.closed = true;
    state.remaining = 0;
    await storage.put(key, state);
    return { ok: true, closed: true, dup: false, refund, remaining: 0, wallet };
  }

  /** 权益卡一次性消费占位：同一张卡并发使用时只有一个请求能占成功 */
  async cardClaim(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    const cardId = requiredText(body.cardId, "cardId");
    const key = `card:use:${uid}:${cardId}`;
    const prev = await storage.get(key);
    if (prev) return { ok: true, claimed: false };
    await storage.put(key, { at: new Date().toISOString() });
    return { ok: true, claimed: true };
  }

  /**
   * 登录失败限流（全局强一致）：
   * 原实现用 Cache API，按机房独立计数，攻击者切机房就能放大尝试次数。
   * 每次尝试先原子占一次额度，密码正确时再退回；失败保留计数，
   * 单账号 15 分钟 8 次、单 IP 15 分钟 40 次。
   */
  async loginAttempt(body, storage = this.ctx.storage) {
    const email = requiredText(body.email, "email").toLowerCase();
    const ip = String(body.ip || "").trim().slice(0, 64);
    const windowMs = Math.max(60, Number(body.windowSec) || 900) * 1000;
    const acctMax = Math.max(1, Math.floor(Number(body.acctMax) || 8));
    const ipMax = Math.max(1, Math.floor(Number(body.ipMax) || 40));
    const now = Date.now();
    const acctKey = `login:acct:${email}`;
    const ipKey = ip ? `login:ip:${ip}` : "";
    const [a0, i0] = await Promise.all([
      storage.get(acctKey),
      ipKey ? storage.get(ipKey) : Promise.resolve(null),
    ]);
    const read = (rec) => {
      const t = rec && Number(rec.t) ? Number(rec.t) : 0;
      const fresh = t > 0 && now - t < windowMs;
      return { n: fresh ? Math.max(0, Math.floor(numberOrZero(rec.n))) : 0, t: fresh ? t : now };
    };
    const acct = read(a0);
    const ipRec = read(i0);
    if (acct.n >= acctMax) {
      return { ok: true, blocked: true, scope: "account", retryAfter: Math.max(1, Math.ceil((acct.t + windowMs - now) / 1000)) };
    }
    if (ipKey && ipRec.n >= ipMax) {
      return { ok: true, blocked: true, scope: "ip", retryAfter: Math.max(1, Math.ceil((ipRec.t + windowMs - now) / 1000)) };
    }
    await storage.put(acctKey, { n: acct.n + 1, t: acct.t });
    if (ipKey) await storage.put(ipKey, { n: ipRec.n + 1, t: ipRec.t });
    return { ok: true, blocked: false };
  }

  /** 登录成功：清掉账号失败计数，并退回本次为成功尝试占用的 IP 计数 */
  async loginSuccess(body, storage = this.ctx.storage) {
    const email = String(body.email || "").trim().toLowerCase();
    const ip = String(body.ip || "").trim().slice(0, 64);
    if (email) await storage.delete(`login:acct:${email}`);
    if (ip) {
      const key = `login:ip:${ip}`;
      const rec = await storage.get(key);
      if (rec) {
        const n = Math.max(0, Math.floor(numberOrZero(rec.n)) - 1);
        if (n <= 0) await storage.delete(key);
        else await storage.put(key, { ...rec, n });
      }
    }
    return { ok: true };
  }

  /** 注销账号：删除钱包、流水、待支付记录与操作幂等标记（财务数据按账号清除） */
  async purgeAccount(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    for (const key of [
      `wallet:${uid}`,
      `ledger:${uid}`,
      `opcpay:pending:${uid}`,
      `opcpay:migrated:${uid}`,
      `${NOTIF_STORE_PREFIX}${uid}`,
    ]) {
      await storage.delete(key);
    }
    if (typeof storage.list === "function") {
      for (const prefix of [`op:${uid}:`, `card:use:${uid}:`]) {
        try {
          const page = await storage.list({ prefix });
          const keys = page && typeof page.keys === "function" ? [...page.keys()] : [];
          for (const key of keys) await storage.delete(String(key));
        } catch { /* 老/测试存储不支持 list，忽略 */ }
      }
    }
    return { ok: true };
  }

  /** 通用全局原子限流桶：注册 / 邮箱验证等按 IP、设备跨机房一致计数 */

  /** 赞助卡点击：按 adId + 访客摘要 10 分钟去重 */
  async sponsorClick(body, storage = this.ctx.storage) {
    const id = String(body.id || "").trim().toLowerCase();
    const visitor = String(body.visitor || "").trim().slice(0, 80);
    if (!/^[a-z0-9_-]{3,64}$/.test(id) || !visitor) return { ok: true, counted: 0 };
    const now = Date.now();
    const state = normalizeSponsorStats(await storage.get(SPONSOR_STATS_KEY));
    const key = `${id}:${visitor}`;
    const prev = Number(state.dc[key]) || 0;
    if (prev > 0 && now - prev < SPONSOR_STATS_DEDUPE_MS) return { ok: true, counted: 0 };
    state.dc[key] = now;
    state.clk[id] = (Number(state.clk[id]) || 0) + 1;
    pruneSponsorStats(state, now);
    await storage.put(SPONSOR_STATS_KEY, state);
    return { ok: true, counted: 1, count: state.clk[id] };
  }

  async sponsorStats(body, storage = this.ctx.storage) {
    const state = normalizeSponsorStats(await storage.get(SPONSOR_STATS_KEY));
    return { ok: true, clk: state.clk };
  }

  /* ---------------- 产品点击 / 收藏（不占 KV 写入） ---------------- */
  async loadProductStats(body, storage) {
    const existing = await storage.get(PRODUCT_STATS_KEY);
    if (existing && typeof existing === "object" && !Array.isArray(existing) && existing.v === 1) {
      const state = {
        v: 1,
        clicks: {
          c: normalizeProductCounts(existing.clicks && existing.clicks.c),
          d: normalizeTimeMap(existing.clicks && existing.clicks.d, Date.now(), PRODUCT_CLICK_DEDUPE_MS),
        },
        favs: {
          c: normalizeProductCounts(existing.favs && existing.favs.c),
          d: normalizeTimeMap(existing.favs && existing.favs.d),
          v: normalizeProductCounts(existing.favs && existing.favs.v),
          u: existing.favs && existing.favs.u && typeof existing.favs.u === "object" ? { ...existing.favs.u } : {},
        },
      };
      return { migrated: true, state };
    }
    if (!body || body.legacy == null) return { migrated: false, state: null };
    const legacy = body.legacy && typeof body.legacy === "object" ? body.legacy : {};
    const clickRec = legacy.clicks && typeof legacy.clicks === "object" ? legacy.clicks : {};
    const favRec = legacy.favs && typeof legacy.favs === "object" ? legacy.favs : {};
    const votes = {};
    for (const raw of Array.isArray(legacy.votes) ? legacy.votes : []) {
      const key = String(raw || "").trim();
      if (key && key.length <= 220) votes[key] = 1;
    }
    const state = {
      v: 1,
      clicks: {
        c: normalizeProductCounts(clickRec.c),
        d: normalizeTimeMap(clickRec.d, Date.now(), PRODUCT_CLICK_DEDUPE_MS),
      },
      favs: {
        c: normalizeProductCounts(favRec.c),
        d: normalizeTimeMap(favRec.d),
        v: normalizeProductCounts(favRec.v),
        u: votes,
      },
    };
    return { migrated: true, state };
  }

  async productClick(body, storage = this.ctx.storage) {
    const slug = requiredText(body.slug, "slug").toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(slug)) throw new BillingError(400, "INVALID_ARGUMENT", "invalid slug");
    const visitor = String(body.visitor || "").trim().slice(0, 80);
    if (!visitor) return { ok: true, migrated: true, counted: 0, count: 0 };
    const loaded = await this.loadProductStats(body, storage);
    if (!loaded.migrated) return { ok: true, migrated: false, counted: 0, count: 0 };
    const state = loaded.state;
    const now = Date.now();
    const stamp = `${slug}:${visitor}`;
    const prev = Number(state.clicks.d[stamp]) || 0;
    if (prev > 0 && now - prev < PRODUCT_CLICK_DEDUPE_MS) {
      return { ok: true, migrated: true, counted: 0, count: Number(state.clicks.c[slug]) || 0 };
    }
    state.clicks.d[stamp] = now;
    state.clicks.c[slug] = (Number(state.clicks.c[slug]) || 0) + 1;
    state.clicks.d = normalizeTimeMap(state.clicks.d, now, PRODUCT_CLICK_DEDUPE_MS);
    const entries = Object.entries(state.clicks.c);
    if (entries.length > PRODUCT_CLICKS_MAX) {
      entries.sort((a, b) => b[1] - a[1]);
      const kept = new Set(entries.slice(0, PRODUCT_CLICKS_MAX).map(([k]) => k));
      const top = {};
      for (const [k, v] of entries.slice(0, PRODUCT_CLICKS_MAX)) top[k] = v;
      state.clicks.c = top;
      for (const key of Object.keys(state.clicks.d)) {
        const s = key.slice(0, key.indexOf(":"));
        if (!kept.has(s)) delete state.clicks.d[key];
      }
    }
    await storage.put(PRODUCT_STATS_KEY, state);
    return { ok: true, migrated: true, counted: 1, count: Number(state.clicks.c[slug]) || 0 };
  }

  async productFav(body, storage = this.ctx.storage) {
    const slug = requiredText(body.slug, "slug").toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(slug)) throw new BillingError(400, "INVALID_ARGUMENT", "invalid slug");
    const on = body.on !== false;
    const visitor = String(body.visitor || "").trim().slice(0, 80);
    const uid = String(body.uid || "").trim().toLowerCase();
    const verifiedUid = UID_RE.test(uid) ? uid : "";
    const loaded = await this.loadProductStats(body, storage);
    if (!loaded.migrated) return { ok: true, migrated: false, counted: 0, count: 0, acctDelta: 0 };
    const state = loaded.state;
    const now = Date.now();
    const favs = state.favs;
    const cur = Number(favs.c[slug]) || 0;

    let anonDelta = 0;
    if (visitor) {
      const stamp = `${slug}:${visitor}`;
      if (on) {
        if (!favs.d[stamp]) {
          favs.d[stamp] = now;
          favs.c[slug] = cur + 1;
          anonDelta = 1;
        }
      } else if (favs.d[stamp]) {
        delete favs.d[stamp];
        favs.c[slug] = Math.max(0, (Number(favs.c[slug]) || 0) - 1);
        anonDelta = -1;
      }
    }

    let acctDelta = 0;
    let fanUid = "";
    if (verifiedUid) {
      const ukey = `${verifiedUid}:${slug}`;
      if (on) {
        if (!favs.u[ukey]) {
          favs.u[ukey] = now;
          acctDelta = 1;
          fanUid = verifiedUid;
        }
      } else if (favs.u[ukey]) {
        delete favs.u[ukey];
        acctDelta = -1;
      }
    }

    if (!anonDelta && !acctDelta) {
      return { ok: true, migrated: true, counted: 0, count: Number(favs.c[slug]) || 0, acctDelta: 0 };
    }

    if (acctDelta) favs.v[slug] = Math.max(0, (Number(favs.v[slug]) || 0) + acctDelta);
    if (Object.keys(favs.c).length > PRODUCT_FAVS_MAX) {
      const top = Object.entries(favs.c).sort((a, b) => b[1] - a[1]).slice(0, PRODUCT_FAVS_MAX);
      favs.c = {};
      for (const [k, v] of top) favs.c[k] = v;
    }
    if (Object.keys(favs.v).length > PRODUCT_FAVS_MAX) {
      const top = Object.entries(favs.v).sort((a, b) => b[1] - a[1]).slice(0, PRODUCT_FAVS_MAX);
      favs.v = {};
      for (const [k, v] of top) favs.v[k] = v;
    }
    favs.d = pruneTimeEntries(favs.d, PRODUCT_FAVS_SEEN_MAX);
    favs.u = pruneTimeEntries(favs.u, PRODUCT_FAVS_VOTES_MAX);

    await storage.put(PRODUCT_STATS_KEY, state);
    return {
      ok: true,
      migrated: true,
      counted: 1,
      count: Number(favs.c[slug]) || 0,
      acctDelta,
      uid: fanUid,
    };
  }

  async productClicksGet(body, storage = this.ctx.storage) {
    const loaded = await this.loadProductStats(body, storage);
    if (!loaded.migrated) return { ok: true, migrated: false, clicks: {} };
    return { ok: true, migrated: true, clicks: loaded.state.clicks.c };
  }

  async productFavsGet(body, storage = this.ctx.storage) {
    const loaded = await this.loadProductStats(body, storage);
    if (!loaded.migrated) return { ok: true, migrated: false, favs: {}, verified: {} };
    return {
      ok: true,
      migrated: true,
      favs: loaded.state.favs.c,
      verified: loaded.state.favs.v,
    };
  }

  async productFavRemoveUser(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid").toLowerCase();
    const loaded = await this.loadProductStats(body, storage);
    if (!loaded.migrated) return { ok: true, migrated: true, removed: 0 };
    const state = loaded.state;
    const favs = state.favs;
    const prefix = `${uid}:`;
    let removed = 0;
    for (const key of Object.keys(favs.u)) {
      if (!key.startsWith(prefix)) continue;
      const slug = key.slice(prefix.length);
      delete favs.u[key];
      if (slug) favs.v[slug] = Math.max(0, (Number(favs.v[slug]) || 0) - 1);
      removed += 1;
    }
    if (removed) await storage.put(PRODUCT_STATS_KEY, state);
    return { ok: true, migrated: true, removed };
  }

  /* ---------------- 站内通知（不占 KV 写入） ---------------- */
  async notifList(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid").toLowerCase();
    const key = `${NOTIF_STORE_PREFIX}${uid}`;
    const raw = await storage.get(key);
    if (raw && typeof raw === "object") {
      const items = normalizeNotifItems(raw.items);
      return { ok: true, migrated: true, items };
    }
    if (body.legacy == null) return { ok: true, migrated: false, items: [] };
    const items = normalizeNotifItems(body.legacy);
    await storage.put(key, { items });
    return { ok: true, migrated: true, items };
  }

  async notifPush(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid").toLowerCase();
    const item = body.item && typeof body.item === "object" ? body.item : {};
    const title = String(item.title || "").slice(0, 80);
    if (!title) return { ok: true, migrated: true, items: [] };
    const key = `${NOTIF_STORE_PREFIX}${uid}`;
    const raw = await storage.get(key);
    let items;
    if (raw && typeof raw === "object") {
      items = normalizeNotifItems(raw.items);
    } else if (body.legacy != null) {
      items = normalizeNotifItems(body.legacy);
    } else {
      return { ok: true, migrated: false, items: [] };
    }
    const giftId = String(item.giftId || "").trim().slice(0, 80);
    const entry = {
      id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      type: String(item.type || "system").slice(0, 24),
      title,
      body: String(item.body || "").slice(0, 160),
      href: String(item.href || "").slice(0, 240),
      at: new Date().toISOString(),
      read: false,
      ...(giftId
        ? {
            giftId,
            giftPoints: Math.max(0, Math.floor(numberOrZero(item.giftPoints))),
            claimed: false,
            ...(item.giftExpiresAt ? { giftExpiresAt: String(item.giftExpiresAt).slice(0, 40) } : {}),
          }
        : {}),
    };
    items = [entry, ...items].slice(0, NOTIF_MAX);
    await storage.put(key, { items });
    return { ok: true, migrated: true, items };
  }

  async notifRead(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid").toLowerCase();
    const id = String(body.id || "").trim();
    const all = !!body.all || !id;
    const key = `${NOTIF_STORE_PREFIX}${uid}`;
    const raw = await storage.get(key);
    let items;
    if (raw && typeof raw === "object") {
      items = normalizeNotifItems(raw.items);
    } else if (body.legacy != null) {
      items = normalizeNotifItems(body.legacy);
    } else {
      return { ok: true, migrated: false, unread: 0 };
    }
    let changed = false;
    const next = items.map((n) => {
      if (!n || n.read) return n;
      if (all || n.id === id) {
        changed = true;
        return { ...n, read: true };
      }
      return n;
    });
    if (changed || !raw) await storage.put(key, { items: next });
    return { ok: true, migrated: true, unread: next.filter((n) => !n.read).length };
  }

  async notifGiftClaimed(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid").toLowerCase();
    const giftId = String(body.giftId || "").trim().slice(0, 80);
    if (!giftId) return { ok: true, updated: 0 };
    const key = `${NOTIF_STORE_PREFIX}${uid}`;
    const raw = await storage.get(key);
    if (!raw || typeof raw !== "object") return { ok: true, updated: 0 };
    const items = normalizeNotifItems(raw.items);
    const at = new Date().toISOString();
    let updated = 0;
    const next = items.map((n) => {
      if (!n || n.giftId !== giftId || n.claimed) return n;
      updated += 1;
      return { ...n, claimed: true, claimedAt: at, read: true };
    });
    if (updated) await storage.put(key, { items: next });
    return { ok: true, updated };
  }

  async notifBroadcastGift(body, storage = this.ctx.storage) {
    const item = body.item && typeof body.item === "object" ? body.item : {};
    const title = String(item.title || "").slice(0, 80);
    if (!title) throw new BillingError(400, "INVALID_ARGUMENT", "title required");
    const giftId = String(item.giftId || "").trim().slice(0, 80);
    const giftPoints = Math.max(0, Math.floor(numberOrZero(item.giftPoints)));
    const giftExpiresAt = String(item.giftExpiresAt || "").slice(0, 40);
    const recipients = Array.isArray(body.recipients) ? body.recipients : [];
    let added = 0;
    let updated = 0;
    for (const rec of recipients) {
      if (!rec || typeof rec !== "object") continue;
      const uid = String(rec.uid || "").trim().toLowerCase();
      if (!uid || uid.length > 80) continue;
      const key = `${NOTIF_STORE_PREFIX}${uid}`;
      const raw = await storage.get(key);
      let items;
      if (raw && typeof raw === "object") items = normalizeNotifItems(raw.items);
      else if (rec.legacy != null) items = normalizeNotifItems(rec.legacy);
      else items = [];
      const idx = items.findIndex((n) => n && n.giftId && n.giftId === giftId);
      if (idx >= 0) {
        items[idx] = {
          ...items[idx],
          type: String(item.type || "gift").slice(0, 24),
          title,
          body: String(item.body || "").slice(0, 160),
          href: String(item.href || "").slice(0, 240),
          giftId,
          giftPoints,
          ...(giftExpiresAt ? { giftExpiresAt } : {}),
        };
        updated += 1;
      } else {
        const entry = {
          id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
          type: String(item.type || "gift").slice(0, 24),
          title,
          body: String(item.body || "").slice(0, 160),
          href: String(item.href || "").slice(0, 240),
          at: new Date().toISOString(),
          read: false,
          ...(giftId
            ? {
                giftId,
                giftPoints,
                claimed: false,
                ...(giftExpiresAt ? { giftExpiresAt } : {}),
              }
            : {}),
        };
        items = [entry, ...items].slice(0, NOTIF_MAX);
        added += 1;
      }
      await storage.put(key, { items });
    }
    return { ok: true, added, updated, total: added + updated };
  }

  /* ---------------- AI 每日额度 / AI 对话次卡 ---------------- */
  async aiQuotaRead(body, storage = this.ctx.storage) {
    const kind = String(body.kind || "").trim();
    if (!AI_QUOTA_KINDS.has(kind)) throw new BillingError(400, "INVALID_ARGUMENT", "invalid kind");
    const day = requiredText(body.day, "day");
    const sid = requiredText(body.sid, "sid").toLowerCase();
    const freeLimit = Math.max(0, Math.floor(numberOrZero(body.freeLimit)));
    const siteCap = Math.max(0, Math.floor(numberOrZero(body.siteCap)));
    const state = normalizeAiQuota(await storage.get(`${AI_QUOTA_KEY_PREFIX}${kind}`));
    const sameDay = state.day === day;
    const usedFree = sameDay ? Math.max(0, Math.floor(numberOrZero(state.users[sid]))) : 0;
    const usedAll = sameDay ? state.all : 0;
    return {
      ok: true,
      usedFree,
      usedAll,
      freeLeft: Math.max(0, freeLimit - usedFree),
      siteFull: siteCap > 0 && usedAll >= siteCap,
    };
  }

  async aiQuotaTake(body, storage = this.ctx.storage) {
    const kind = String(body.kind || "").trim();
    if (!AI_QUOTA_KINDS.has(kind)) throw new BillingError(400, "INVALID_ARGUMENT", "invalid kind");
    const day = requiredText(body.day, "day");
    const sid = requiredText(body.sid, "sid").toLowerCase();
    const freeLimit = Math.max(0, Math.floor(numberOrZero(body.freeLimit)));
    const siteCap = Math.max(0, Math.floor(numberOrZero(body.siteCap)));
    const free = body.free === true;
    const key = `${AI_QUOTA_KEY_PREFIX}${kind}`;
    const prev = normalizeAiQuota(await storage.get(key));
    const state = prev.day === day ? prev : { day, users: {}, all: 0 };
    const usedFree = Math.max(0, Math.floor(numberOrZero(state.users[sid])));
    if (siteCap > 0 && state.all >= siteCap) {
      return { ok: true, allowed: false, reason: "site", usedFree, usedAll: state.all, freeLeft: Math.max(0, freeLimit - usedFree) };
    }
    if (free && usedFree >= freeLimit) {
      return { ok: true, allowed: false, reason: "free_exhausted", usedFree, usedAll: state.all, freeLeft: 0 };
    }
    if (free) state.users[sid] = usedFree + 1;
    state.all += 1;
    pruneAiQuotaUsers(state);
    await storage.put(key, state);
    const nextFree = free ? usedFree + 1 : usedFree;
    return {
      ok: true,
      allowed: true,
      usedFree: nextFree,
      usedAll: state.all,
      freeLeft: Math.max(0, freeLimit - nextFree),
    };
  }

  async aiQuotaRollback(body, storage = this.ctx.storage) {
    const kind = String(body.kind || "").trim();
    if (!AI_QUOTA_KINDS.has(kind)) throw new BillingError(400, "INVALID_ARGUMENT", "invalid kind");
    const day = requiredText(body.day, "day");
    const sid = requiredText(body.sid, "sid").toLowerCase();
    const free = body.free === true;
    const key = `${AI_QUOTA_KEY_PREFIX}${kind}`;
    const prev = normalizeAiQuota(await storage.get(key));
    if (prev.day !== day) return { ok: true, usedFree: 0, usedAll: 0 };
    if (free) {
      const used = Math.max(0, Math.floor(numberOrZero(prev.users[sid])) - 1);
      if (used > 0) prev.users[sid] = used;
      else delete prev.users[sid];
    }
    prev.all = Math.max(0, prev.all - 1);
    await storage.put(key, prev);
    return { ok: true, usedFree: Math.max(0, Math.floor(numberOrZero(prev.users[sid]))), usedAll: prev.all };
  }

  async ai10Get(body, storage = this.ctx.storage) {
    const sid = requiredText(body.sid, "sid").toLowerCase();
    const raw = await storage.get(`${AI10_STORE_PREFIX}${sid}`);
    if (raw == null) return { ok: true, present: false, left: 0 };
    const left = Math.max(0, Math.floor(numberOrZero(raw)));
    return { ok: true, present: true, left };
  }

  async ai10Set(body, storage = this.ctx.storage) {
    const sid = requiredText(body.sid, "sid").toLowerCase();
    const left = Math.max(0, Math.floor(numberOrZero(body.left)));
    await storage.put(`${AI10_STORE_PREFIX}${sid}`, left);
    return { ok: true, left };
  }

  /* ---------------- 登录设备索引（替代每次登录写 usess:* KV） ---------------- */
  async sessionIndexAdd(body, storage = this.ctx.storage) {
    const email = requiredText(body.email, "email").toLowerCase();
    const id = requiredText(body.id, "id");
    const at = String(body.at || new Date().toISOString());
    const ua = String(body.ua || "").slice(0, 180);
    const key = `${SESSION_INDEX_PREFIX}${email}`;
    const now = Date.now();
    const raw = await storage.get(key);
    const list = Array.isArray(raw)
      ? raw.filter((x) => x && x.id && x.id !== id && now - Date.parse(x.c || "") < SESSION_INDEX_TTL_MS)
      : [];
    list.unshift({ id, c: at, ua });
    await storage.put(key, list.slice(0, 100));
    return { ok: true };
  }

  async sessionIndexList(body, storage = this.ctx.storage) {
    const email = requiredText(body.email, "email").toLowerCase();
    const raw = await storage.get(`${SESSION_INDEX_PREFIX}${email}`);
    const now = Date.now();
    const sessions = Array.isArray(raw)
      ? raw.filter((x) => x && x.id && now - Date.parse(x.c || "") < SESSION_INDEX_TTL_MS)
      : [];
    return { ok: true, sessions };
  }

  async sessionIndexRemove(body, storage = this.ctx.storage) {
    const email = requiredText(body.email, "email").toLowerCase();
    const id = requiredText(body.id, "id");
    const key = `${SESSION_INDEX_PREFIX}${email}`;
    const raw = await storage.get(key);
    if (!Array.isArray(raw)) return { ok: true, removed: false };
    const next = raw.filter((x) => x && x.id !== id);
    if (next.length === raw.length) return { ok: true, removed: false };
    if (next.length) await storage.put(key, next);
    else await storage.delete(key);
    return { ok: true, removed: true };
  }

  async sessionIndexClear(body, storage = this.ctx.storage) {
    const email = requiredText(body.email, "email").toLowerCase();
    await storage.delete(`${SESSION_INDEX_PREFIX}${email}`);
    return { ok: true };
  }

  /* ---------------- 权益卡背包 / 任务领取记录（合并到同一个 DO 状态，不写 KV） ---------------- */
  async rewardStateGet(body, storage = this.ctx.storage) {
    const sid = requiredText(body.sid, "sid").toLowerCase();
    const key = `${REWARD_STATE_PREFIX}${sid}`;
    const raw = await storage.get(key);
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      return {
        ok: true,
        migrated: true,
        cards: Array.isArray(raw.cards) ? raw.cards : [],
        history: Array.isArray(raw.history) ? raw.history : [],
        claims: raw.claims && typeof raw.claims === "object" && !Array.isArray(raw.claims) ? raw.claims : {},
      };
    }
    if (body.legacy == null) return { ok: true, migrated: false, cards: [], history: [], claims: {} };
    const legacy = body.legacy && typeof body.legacy === "object" ? body.legacy : {};
    const inv = legacy.inv && typeof legacy.inv === "object" ? legacy.inv : {};
    const state = {
      cards: Array.isArray(inv.cards) ? inv.cards : [],
      history: Array.isArray(inv.history) ? inv.history : [],
      claims: legacy.claims && typeof legacy.claims === "object" && !Array.isArray(legacy.claims) ? legacy.claims : {},
    };
    await storage.put(key, state);
    return { ok: true, migrated: true, ...state };
  }

  async rewardInvSet(body, storage = this.ctx.storage) {
    const sid = requiredText(body.sid, "sid").toLowerCase();
    const key = `${REWARD_STATE_PREFIX}${sid}`;
    const raw = await storage.get(key);
    const prev = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const state = {
      cards: Array.isArray(body.cards) ? body.cards : [],
      history: Array.isArray(body.history) ? body.history : [],
      claims: prev.claims && typeof prev.claims === "object" && !Array.isArray(prev.claims) ? prev.claims : {},
    };
    await storage.put(key, state);
    return { ok: true, ...state };
  }

  async rewardClaimsSet(body, storage = this.ctx.storage) {
    const sid = requiredText(body.sid, "sid").toLowerCase();
    const key = `${REWARD_STATE_PREFIX}${sid}`;
    const raw = await storage.get(key);
    const prev = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const state = {
      cards: Array.isArray(prev.cards) ? prev.cards : [],
      history: Array.isArray(prev.history) ? prev.history : [],
      claims: body.claims && typeof body.claims === "object" && !Array.isArray(body.claims) ? body.claims : {},
    };
    await storage.put(key, state);
    return { ok: true, ...state };
  }

  async rewardStateClear(body, storage = this.ctx.storage) {
    const sid = requiredText(body.sid, "sid").toLowerCase();
    await storage.delete(`${REWARD_STATE_PREFIX}${sid}`);
    return { ok: true };
  }

  /* ---------------- 管理后台：每日访客 / 注册仪表盘（只写 DO，不占 KV） ---------------- */
  async analyticsGet(body, storage = this.ctx.storage) {
    const state = normalizeAnalyticsState(await storage.get(ANALYTICS_KEY));
    return {
      ok: true,
      updatedAt: state.updatedAt,
      days: state.days,
      signupsSeededAt: state.signupsSeededAt,
      trafficBackfillAt: state.trafficBackfillAt,
    };
  }

  async analyticsSignup(body, storage = this.ctx.storage) {
    const day = String(body.day || "").trim();
    if (!DAY_RE.test(day)) throw new BillingError(400, "INVALID_ARGUMENT", "invalid day");
    const state = normalizeAnalyticsState(await storage.get(ANALYTICS_KEY));
    const entry = state.days[day] || { visitors: null, requests: null, cachedPercent: null, signups: 0 };
    entry.signups = Math.max(0, Math.floor(numberOrZero(entry.signups))) + 1;
    state.days[day] = entry;
    state.updatedAt = new Date().toISOString();
    pruneAnalyticsState(state);
    await storage.put(ANALYTICS_KEY, state);
    return { ok: true, day, signups: entry.signups };
  }

  async analyticsMergeTraffic(body, storage = this.ctx.storage) {
    const state = normalizeAnalyticsState(await storage.get(ANALYTICS_KEY));
    const entries = Array.isArray(body.entries) ? body.entries : [];
    let updated = 0;
    for (const item of entries) {
      if (!item || typeof item !== "object") continue;
      const day = String(item.date || "").trim();
      if (!DAY_RE.test(day)) continue;
      const entry = state.days[day] || { visitors: null, requests: null, cachedPercent: null, signups: 0 };
      const visitors = Number(item.visitors);
      const requests = Number(item.requests);
      const cachedPercent = Number(item.cachedPercent);
      if (Number.isFinite(visitors)) entry.visitors = Math.max(0, Math.floor(visitors));
      if (Number.isFinite(requests)) entry.requests = Math.max(0, Math.floor(requests));
      if (Number.isFinite(cachedPercent)) entry.cachedPercent = Math.round(cachedPercent * 10) / 10;
      state.days[day] = entry;
      updated += 1;
    }
    if (body.markBackfill) state.trafficBackfillAt = new Date().toISOString();
    state.updatedAt = new Date().toISOString();
    pruneAnalyticsState(state);
    await storage.put(ANALYTICS_KEY, state);
    return { ok: true, updated, trafficBackfillAt: state.trafficBackfillAt };
  }

  async analyticsSeedSignups(body, storage = this.ctx.storage) {
    const state = normalizeAnalyticsState(await storage.get(ANALYTICS_KEY));
    const counts = body.counts && typeof body.counts === "object" && !Array.isArray(body.counts) ? body.counts : {};
    let seeded = 0;
    for (const [day, raw] of Object.entries(counts)) {
      if (!DAY_RE.test(day)) continue;
      const n = Math.max(0, Math.floor(numberOrZero(raw)));
      const entry = state.days[day] || { visitors: null, requests: null, cachedPercent: null, signups: 0 };
      entry.signups = Math.max(Math.floor(numberOrZero(entry.signups)), n);
      state.days[day] = entry;
      seeded += 1;
    }
    state.signupsSeededAt = String(body.seededAt || new Date().toISOString());
    state.updatedAt = new Date().toISOString();
    pruneAnalyticsState(state);
    await storage.put(ANALYTICS_KEY, state);
    return { ok: true, seeded, signupsSeededAt: state.signupsSeededAt };
  }

  /* 新年礼物群发邮件进度（存 DO，避免 KV 写入） */
  async mailGiftGet(body, storage = this.ctx.storage) {
    const raw = await storage.get(GIFT_MAIL_STATE_KEY);
    const state = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    return { ok: true, state: { sent: state.sent || {}, failed: state.failed || {}, updatedAt: state.updatedAt || "" } };
  }

  async mailGiftSet(body, storage = this.ctx.storage) {
    const incoming = body.state && typeof body.state === "object" && !Array.isArray(body.state) ? body.state : {};
    const state = {
      sent: incoming.sent && typeof incoming.sent === "object" && !Array.isArray(incoming.sent) ? incoming.sent : {},
      failed: incoming.failed && typeof incoming.failed === "object" && !Array.isArray(incoming.failed) ? incoming.failed : {},
      updatedAt: new Date().toISOString(),
    };
    await storage.put(GIFT_MAIL_STATE_KEY, state);
    return { ok: true };
  }

  async budget(body, storage = this.ctx.storage) {
    const key = requiredText(body.key, "key");
    const windowMs = Math.max(1000, Number(body.windowSec) || 3600) * 1000;
    const max = Math.max(1, Math.floor(Number(body.max) || 1));
    const now = Date.now();
    const storageKey = `gate:${key}`;
    const prev = await storage.get(storageKey);
    const fresh = prev && Number(prev.t) > 0 && now - Number(prev.t) < windowMs;
    const n = fresh ? Math.max(0, Math.floor(numberOrZero(prev.n))) : 0;
    if (n >= max) {
      const start = fresh ? Number(prev.t) : now;
      return {
        ok: true,
        allowed: false,
        retryAfter: Math.max(1, Math.ceil((start + windowMs - now) / 1000)),
      };
    }
    await storage.put(storageKey, { n: n + 1, t: fresh ? Number(prev.t) : now });
    return { ok: true, allowed: true };
  }

  async vcodeClaim(body, storage = this.ctx.storage) {
    const day = requiredText(body.day, "day");
    const dailyBudget = nonNegativeNumber(body.dailyBudget, "dailyBudget");
    const totalBudget = nonNegativeNumber(body.totalBudget, "totalBudget");
    const previous = (await storage.get("vcode:quota")) || {};
    const usedDay = previous.d === day ? Math.max(0, numberOrZero(previous.day)) : 0;
    const total = Math.max(0, numberOrZero(previous.total));
    if (usedDay >= dailyBudget) {
      throw new BillingError(429, "VCODE_DAILY_LIMIT", "今日验证码发送额度已用尽，请明天再试");
    }
    if (total >= totalBudget) {
      throw new BillingError(429, "VCODE_TOTAL_LIMIT", "免费发信额度即将用尽，验证码发送已暂停，请联系管理员");
    }
    const next = { d: day, day: usedDay + 1, total: total + 1 };
    await storage.put("vcode:quota", next);
    return { ok: true, day: next.day, total: next.total };
  }

  async vcodeRelease(body, storage = this.ctx.storage) {
    const day = requiredText(body.day, "day");
    const previous = (await storage.get("vcode:quota")) || {};
    const sameDay = previous.d === day;
    const usedDay = sameDay ? Math.max(0, numberOrZero(previous.day) - 1) : 0;
    const total = Math.max(0, numberOrZero(previous.total) - 1);
    const next = { d: sameDay ? previous.d : day, day: usedDay, total };
    await storage.put("vcode:quota", next);
    return { ok: true, day: next.day, total: next.total };
  }

  async redeem(body, storage = this.ctx.storage) {
    const uid = requiredText(body.uid, "uid");
    const code = normalizeCode(requiredText(body.code, "code"));
    const key = `redeem:${code}`;
    const stored = await storage.get(key);
    let record = normalizeRedeemRecord(stored);

    if (stored == null && body.legacyCode) {
      record = normalizeRedeemRecord(body.legacyCode, code);
      if (record && record.code === code) {
        await storage.put(key, record);
        const indexRecords = await readRedeemIndex(storage);
        indexRecords.push(record);
        await storage.put(REDEEM_INDEX, buildRedeemIndex(indexRecords));
      } else {
        record = null;
      }
    }
    if (!record) throw new BillingError(404, "REDEEM_NOT_FOUND", "redeem code not found");
    if (record.used) {
      throw new BillingError(409, "REDEEM_USED", "redeem code was already used", { used: true });
    }

    const account = await ensureAccount(storage, uid, body.legacy);
    const at = new Date().toISOString();
    const usedRecord = { ...record, used: true, usedBy: uid, usedAt: at };
    await storage.put(key, usedRecord);
    const indexRecords = await readRedeemIndex(storage);
    indexRecords.push(usedRecord);
    await storage.put(REDEEM_INDEX, buildRedeemIndex(indexRecords));

    const { wallet } = await applyPoints(storage, uid, account, record.points, {
      type: "redeem",
      note: `兑换码 ${code}`,
      ref: code,
    });
    await storage.put(`op:${uid}:redeem:${code}`, {
      amount: record.points,
      applied: record.points,
      type: "redeem",
      ref: code,
      wallet,
      at,
    });
    return { ok: true, wallet, points: record.points, code };
  }
}
