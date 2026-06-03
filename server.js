const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { createHmac, randomUUID, timingSafeEqual } = require("node:crypto");

const rootDir = __dirname;
const dataDir = path.join(rootDir, "data");
const dbPath = path.join(dataDir, "db.json");
const seedPath = path.join(dataDir, "seed.json");
const port = Number(process.env.PORT || 4173);
const adminPassword = process.env.ADMIN_PASSWORD || "product123";
const authSecret = process.env.AUTH_SECRET || "local-development-secret";
const authCookieName = "product_archive_auth";
const authTtlSeconds = 60 * 60 * 24 * 7;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }

    await serveStatic(res, url.pathname);
  } catch (error) {
    console.error(error);
    sendJson(res, error.statusCode || 500, { error: error.statusCode ? error.message : "服务器内部错误" });
  }
});

server.listen(port, () => {
  console.log(`Product archive running at http://localhost:${port}`);
  if (!process.env.ADMIN_PASSWORD) {
    console.log("Using default local password: product123");
  }
});

async function handleApi(req, res, url) {
  if (req.method === "POST" && url.pathname === "/api/login") {
    const body = await readBody(req);
    if (clean(body.password) !== adminPassword) {
      sendJson(res, 401, { error: "密码不正确" });
      return;
    }

    sendJson(res, 200, { ok: true }, {
      "Set-Cookie": serializeCookie(authCookieName, createAuthToken(), {
        httpOnly: true,
        maxAge: authTtlSeconds,
        sameSite: "Lax",
        secure: process.env.NODE_ENV === "production",
      }),
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/logout") {
    sendJson(res, 200, { ok: true }, {
      "Set-Cookie": serializeCookie(authCookieName, "", {
        httpOnly: true,
        maxAge: 0,
        sameSite: "Lax",
        secure: process.env.NODE_ENV === "production",
      }),
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/session") {
    sendJson(res, 200, { authenticated: isAuthenticated(req) });
    return;
  }

  if (!isAuthenticated(req)) {
    sendJson(res, 401, { error: "请先登录" });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/state") {
    sendJson(res, 200, await readDb());
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/products") {
    const body = await readBody(req);
    const db = await readDb();
    const product = normalizeProduct(body);
    db.products.unshift(product);
    await writeDb(db);
    sendJson(res, 201, { product, state: db });
    return;
  }

  const productUpdateMatch = url.pathname.match(/^\/api\/products\/([^/]+)$/);
  if (req.method === "PUT" && productUpdateMatch) {
    const productId = decodeURIComponent(productUpdateMatch[1]);
    const body = await readBody(req);
    const db = await readDb();
    const product = db.products.find((item) => item.id === productId);
    if (!product) {
      sendJson(res, 404, { error: "产品不存在" });
      return;
    }

    Object.assign(product, normalizeProduct(body, product));
    await writeDb(db);
    sendJson(res, 200, { product, state: db });
    return;
  }

  const archiveMatch = url.pathname.match(/^\/api\/products\/([^/]+)\/archive$/);
  if (req.method === "PATCH" && archiveMatch) {
    const productId = decodeURIComponent(archiveMatch[1]);
    const db = await readDb();
    const product = db.products.find((item) => item.id === productId);
    if (!product) {
      sendJson(res, 404, { error: "产品不存在" });
      return;
    }

    product.archived = !product.archived;
    product.updatedAt = new Date().toISOString();
    await writeDb(db);
    sendJson(res, 200, { product, state: db });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/ledger") {
    const body = await readBody(req);
    const db = await readDb();
    const entry = normalizeLedgerEntry(body, db);
    db.ledger.unshift(entry);
    await writeDb(db);
    sendJson(res, 201, { entry, state: db });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/reset") {
    const seed = await readJson(seedPath);
    await writeDb(seed);
    sendJson(res, 200, seed);
    return;
  }

  sendJson(res, 404, { error: "接口不存在" });
}

async function serveStatic(res, pathname) {
  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(rootDir, requestedPath));

  if (!filePath.startsWith(rootDir)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  try {
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    res.writeHead(200, { "Content-Type": mimeTypes[ext] || "application/octet-stream" });
    res.end(content);
  } catch (error) {
    if (error.code === "ENOENT") {
      sendText(res, 404, "File not found");
      return;
    }
    throw error;
  }
}

async function readDb() {
  try {
    const db = await readJson(dbPath);
    if (!Array.isArray(db.products) || !Array.isArray(db.ledger)) {
      throw new Error("Invalid db shape");
    }
    return db;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const seed = await readJson(seedPath);
    await writeDb(seed);
    return seed;
  }
}

async function writeDb(db) {
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(dbPath, JSON.stringify(db, null, 2), "utf8");
}

async function readJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, "utf8"));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }

  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Invalid JSON");
    error.statusCode = 400;
    throw error;
  }
}

function normalizeProduct(input, existing = null) {
  const now = new Date().toISOString();
  const product = {
    id: existing?.id || input.id || `p-${randomUUID()}`,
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

function normalizeLedgerEntry(input, db) {
  const productId = clean(input.productId);
  const product = db.products.find((item) => item.id === productId);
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
    id: input.id || `l-${randomUUID()}`,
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

function clean(value) {
  return String(value ?? "").trim();
}

function throwValidation(message) {
  const error = new Error(message);
  error.statusCode = 400;
  throw error;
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

function serializeCookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/"];
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
  if (Number.isFinite(options.maxAge)) parts.push(`Max-Age=${options.maxAge}`);
  return parts.join("; ");
}

function sendJson(res, statusCode, payload, headers = {}) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8", ...headers });
  res.end(JSON.stringify(payload));
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}
