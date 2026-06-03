const express = require("express");
const cloudbase = require("@cloudbase/node-sdk");
const { createHmac, timingSafeEqual } = require("node:crypto");

const app = express();
const tcb = cloudbase.init({
  env: cloudbase.SYMBOL_CURRENT_ENV,
});
const db = tcb.database();
const adminPassword = process.env.ADMIN_PASSWORD || "product123";
const authSecret = process.env.AUTH_SECRET || "cloudbase-development-secret";
const authCookieName = "product_archive_auth";
const authTtlSeconds = 60 * 60 * 24 * 7;

app.use(express.json());

app.post("/api/login", route(async (req, res) => {
  if (clean(req.body.password) !== adminPassword) {
    res.status(401).json({ error: "密码不正确" });
    return;
  }

  res.cookie(authCookieName, createAuthToken(), {
    httpOnly: true,
    maxAge: authTtlSeconds * 1000,
    sameSite: "lax",
    secure: true,
  });
  res.json({ ok: true });
}));

app.post("/api/logout", route(async (_req, res) => {
  res.clearCookie(authCookieName, {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
  });
  res.json({ ok: true });
}));

app.get("/api/session", route(async (req, res) => {
  res.json({ authenticated: isAuthenticated(req) });
}));

app.use((req, res, next) => {
  if (isAuthenticated(req)) {
    next();
    return;
  }
  res.status(401).json({ error: "请先登录" });
});

app.get("/api/state", route(async (_req, res) => {
  const [products, ledger] = await Promise.all([getAll("products"), getAll("ledger_entries")]);
  res.json({
    products: products.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    ledger: ledger.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  });
}));

app.post("/api/products", route(async (req, res) => {
  const product = normalizeProduct(req.body);
  await db.collection("products").add(product);
  res.status(201).json({ product, state: await getState() });
}));

app.put("/api/products/:id", route(async (req, res) => {
  const product = await findOne("products", req.params.id);
  if (!product) {
    res.status(404).json({ error: "产品不存在" });
    return;
  }

  const nextProduct = normalizeProduct(req.body, product);
  await db.collection("products").where({ id: req.params.id }).update(stripCloudId(nextProduct));
  res.json({ product: nextProduct, state: await getState() });
}));

app.patch("/api/products/:id/archive", route(async (req, res) => {
  const product = await findOne("products", req.params.id);
  if (!product) {
    res.status(404).json({ error: "产品不存在" });
    return;
  }

  const patch = {
    archived: !product.archived,
    updatedAt: new Date().toISOString(),
  };
  await db.collection("products").where({ id: req.params.id }).update(patch);
  res.json({ product: { ...product, ...patch }, state: await getState() });
}));

app.post("/api/ledger", route(async (req, res) => {
  const entry = await normalizeLedgerEntry(req.body);
  await db.collection("ledger_entries").add(entry);
  res.status(201).json({ entry, state: await getState() });
}));

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(error.statusCode || 500).json({
    error: error.statusCode ? error.message : "服务器内部错误",
  });
});

const port = Number(process.env.PORT || 9000);
app.listen(port, "0.0.0.0", () => {
  console.log(`product-api listening on ${port}`);
});

function route(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function createAuthToken() {
  const payload = {
    sub: "admin",
    exp: Math.floor(Date.now() / 1000) + authTtlSeconds,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = sign(encodedPayload);
  return `${encodedPayload}.${signature}`;
}

function isAuthenticated(req) {
  const token = parseCookies(req.headers.cookie || "")[authCookieName];
  if (!token) return false;

  const [encodedPayload, signature] = token.split(".");
  if (!encodedPayload || !signature || !safeEqual(signature, sign(encodedPayload))) {
    return false;
  }

  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
    return payload.sub === "admin" && payload.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function sign(value) {
  return createHmac("sha256", authSecret).update(value).digest("base64url");
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function parseCookies(cookieHeader) {
  return Object.fromEntries(
    cookieHeader
      .split(";")
      .map((cookie) => cookie.trim())
      .filter(Boolean)
      .map((cookie) => {
        const index = cookie.indexOf("=");
        if (index === -1) return [cookie, ""];
        return [cookie.slice(0, index), decodeURIComponent(cookie.slice(index + 1))];
      }),
  );
}

async function getState() {
  const [products, ledger] = await Promise.all([getAll("products"), getAll("ledger_entries")]);
  return {
    products: products.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    ledger: ledger.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}

async function getAll(collectionName) {
  const result = await db.collection(collectionName).limit(1000).get();
  return result.data || [];
}

async function findOne(collectionName, id) {
  const result = await db.collection(collectionName).where({ id }).limit(1).get();
  return result.data?.[0] || null;
}

function normalizeProduct(input, existing = null) {
  const now = new Date().toISOString();
  const product = {
    id: existing?.id || clean(input.id) || `p-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: clean(input.name),
    sku: clean(input.sku),
    category: clean(input.category),
    spec: clean(input.spec),
    unit: clean(input.unit) || "件",
    note: clean(input.note),
    archived: Boolean(input.archived),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  if (!product.name) throwValidation("产品名称不能为空");
  if (!product.sku) throwValidation("产品编号不能为空");
  if (!product.category) throwValidation("分类不能为空");
  return product;
}

async function normalizeLedgerEntry(input) {
  const productId = clean(input.productId);
  const product = await findOne("products", productId);
  if (!product) throwValidation("产品不存在");
  if (product.archived) throwValidation("已归档产品不能登记进出货");

  const type = clean(input.type);
  if (!["in", "out", "return", "adjust"].includes(type)) {
    throwValidation("流水类型不正确");
  }

  const quantity = Number(input.quantity);
  const price = Number(input.price);
  if (!Number.isFinite(quantity) || quantity <= 0) throwValidation("数量必须大于 0");
  if (!Number.isFinite(price) || price < 0) throwValidation("单价不能小于 0");

  const date = clean(input.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throwValidation("日期格式不正确");

  return {
    id: clean(input.id) || `l-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    productId,
    type,
    quantity,
    price,
    date,
    party: clean(input.party),
    owner: clean(input.owner),
    note: clean(input.note),
    createdAt: new Date().toISOString(),
  };
}

function stripCloudId(record) {
  const { _id, ...rest } = record;
  return rest;
}

function clean(value) {
  return String(value ?? "").trim();
}

function throwValidation(message) {
  const error = new Error(message);
  error.statusCode = 400;
  throw error;
}
