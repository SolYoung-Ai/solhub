const LEDGER_MAX = 200;
const REDEEM_INDEX_MAX = 300;
const REDEEM_INDEX = "redeem:index";
const SPONSOR_STATS_KEY = "sponsor:stats:v1";
const SPONSOR_STATS_DEDUPE_MS = 10 * 60 * 1000;
const SPONSOR_STATS_MAX = 200;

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
  return {
    imp: sponsorCountMap(value.imp),
    clk: sponsorCountMap(value.clk),
    di: sponsorTimeMap(value.di),
    dc: sponsorTimeMap(value.dc),
  };
}

function pruneSponsorStats(state, now = Date.now()) {
  for (const key of Object.keys(state.di)) {
    if (now - Number(state.di[key]) >= SPONSOR_STATS_DEDUPE_MS) delete state.di[key];
  }
  for (const key of Object.keys(state.dc)) {
    if (now - Number(state.dc[key]) >= SPONSOR_STATS_DEDUPE_MS) delete state.dc[key];
  }
  const ids = [...new Set([...Object.keys(state.imp), ...Object.keys(state.clk)])];
  if (ids.length <= SPONSOR_STATS_MAX) return;
  ids.sort((a, b) =>
    ((Number(state.imp[b]) || 0) + (Number(state.clk[b]) || 0))
    - ((Number(state.imp[a]) || 0) + (Number(state.clk[a]) || 0)),
  );
  const keep = new Set(ids.slice(0, SPONSOR_STATS_MAX));
  for (const map of [state.imp, state.clk]) {
    for (const id of Object.keys(map)) if (!keep.has(id)) delete map[id];
  }
  for (const map of [state.di, state.dc]) {
    for (const key of Object.keys(map)) {
      const id = key.split(":")[0];
      if (!keep.has(id)) delete map[key];
    }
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
      case "sponsorImpression": return this.sponsorImpression(body, storage);
      case "sponsorClick": return this.sponsorClick(body, storage);
      case "sponsorStats": return this.sponsorStats(body, storage);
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
  /** 赞助卡曝光：按 adId + 访客摘要 10 分钟去重，可一次上报当前页多张卡 */
  async sponsorImpression(body, storage = this.ctx.storage) {
    const visitor = String(body.visitor || "").trim().slice(0, 80);
    const rawIds = Array.isArray(body.ids) ? body.ids : body.id ? [body.id] : [];
    const ids = [...new Set(
      rawIds
        .map((v) => String(v || "").trim().toLowerCase())
        .filter((id) => /^[a-z0-9_-]{3,64}$/.test(id)),
    )].slice(0, 12);
    if (!visitor || ids.length === 0) return { ok: true, counted: 0 };
    const now = Date.now();
    const state = normalizeSponsorStats(await storage.get(SPONSOR_STATS_KEY));
    let counted = 0;
    for (const id of ids) {
      const key = `${id}:${visitor}`;
      const prev = Number(state.di[key]) || 0;
      if (prev > 0 && now - prev < SPONSOR_STATS_DEDUPE_MS) continue;
      state.di[key] = now;
      state.imp[id] = (Number(state.imp[id]) || 0) + 1;
      counted += 1;
    }
    if (counted > 0) {
      pruneSponsorStats(state, now);
      await storage.put(SPONSOR_STATS_KEY, state);
    }
    return { ok: true, counted };
  }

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
    return { ok: true, imp: state.imp, clk: state.clk };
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
