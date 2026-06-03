let state = { products: [], ledger: [] };
let recordProductId = null;
let recordFilter = "all";

const els = {
  appRoot: document.querySelector("#appRoot"),
  loginView: document.querySelector("#loginView"),
  loginForm: document.querySelector("#loginForm"),
  loginPassword: document.querySelector("#loginPassword"),
  loginError: document.querySelector("#loginError"),
  productRows: document.querySelector("#productRows"),
  emptyState: document.querySelector("#emptyState"),
  searchInput: document.querySelector("#searchInput"),
  categoryFilter: document.querySelector("#categoryFilter"),
  statusFilter: document.querySelector("#statusFilter"),
  productDialog: document.querySelector("#productDialog"),
  productForm: document.querySelector("#productForm"),
  productDialogTitle: document.querySelector("#productDialogTitle"),
  productId: document.querySelector("#productId"),
  productName: document.querySelector("#productName"),
  productSku: document.querySelector("#productSku"),
  productCategory: document.querySelector("#productCategory"),
  productSpec: document.querySelector("#productSpec"),
  productUnit: document.querySelector("#productUnit"),
  productNote: document.querySelector("#productNote"),
  productArchived: document.querySelector("#productArchived"),
  ledgerDialog: document.querySelector("#ledgerDialog"),
  ledgerForm: document.querySelector("#ledgerForm"),
  ledgerProduct: document.querySelector("#ledgerProduct"),
  ledgerType: document.querySelector("#ledgerType"),
  ledgerQuantity: document.querySelector("#ledgerQuantity"),
  ledgerPrice: document.querySelector("#ledgerPrice"),
  ledgerDate: document.querySelector("#ledgerDate"),
  ledgerParty: document.querySelector("#ledgerParty"),
  ledgerOwner: document.querySelector("#ledgerOwner"),
  ledgerNote: document.querySelector("#ledgerNote"),
  recordDialog: document.querySelector("#recordDialog"),
  recordTitle: document.querySelector("#recordTitle"),
  recordSubtitle: document.querySelector("#recordSubtitle"),
  recordStock: document.querySelector("#recordStock"),
  recordIn: document.querySelector("#recordIn"),
  recordOut: document.querySelector("#recordOut"),
  recordSales: document.querySelector("#recordSales"),
  recordRows: document.querySelector("#recordRows"),
  recordEmpty: document.querySelector("#recordEmpty"),
  summaryProducts: document.querySelector("#summaryProducts"),
  summaryStock: document.querySelector("#summaryStock"),
  metricInStock: document.querySelector("#metricInStock"),
  metricOutStock: document.querySelector("#metricOutStock"),
  metricMonthOut: document.querySelector("#metricMonthOut"),
  metricMonthSales: document.querySelector("#metricMonthSales"),
};

document.addEventListener("click", handleDocumentClick);
els.loginForm.addEventListener("submit", handleLoginSubmit);
els.productForm.addEventListener("submit", handleProductSubmit);
els.ledgerForm.addEventListener("submit", handleLedgerSubmit);
els.searchInput.addEventListener("input", render);
els.categoryFilter.addEventListener("change", render);
els.statusFilter.addEventListener("change", render);

init();

async function init() {
  try {
    const session = await apiRequest("/api/session");
    if (session.authenticated) {
      await loadState();
      showApp();
    } else {
      showLogin();
    }
  } catch (error) {
    showLogin(error.message || "加载失败，请确认后端服务已启动。");
  }
}

async function apiRequest(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    ...options,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || "请求失败");
  }
  return payload;
}

async function loadState() {
  setEmptyState("正在加载产品档案...");
  state = await apiRequest("/api/state");
  render();
}

function showApp() {
  els.loginView.hidden = true;
  els.appRoot.hidden = false;
}

function showLogin(message = "") {
  state = { products: [], ledger: [] };
  els.appRoot.hidden = true;
  els.loginView.hidden = false;
  els.loginError.textContent = message;
  els.loginError.hidden = !message;
  els.loginPassword.value = "";
  els.loginPassword.focus();
}

async function handleLoginSubmit(event) {
  event.preventDefault();
  els.loginError.hidden = true;

  try {
    await apiRequest("/api/login", {
      method: "POST",
      body: JSON.stringify({ password: els.loginPassword.value }),
    });
    await loadState();
    showApp();
  } catch (error) {
    showLogin(error.message);
  }
}

function render() {
  renderCategoryFilter();
  renderLedgerProductOptions();
  renderSummary();
  renderProductRows();
  if (recordProductId) renderRecords();
}

function setEmptyState(message) {
  els.productRows.innerHTML = "";
  els.emptyState.textContent = message;
  els.emptyState.hidden = false;
}

function renderCategoryFilter() {
  const current = els.categoryFilter.value || "all";
  const categories = [...new Set(state.products.map((product) => product.category).filter(Boolean))].sort();

  els.categoryFilter.innerHTML = `<option value="all">全部分类</option>`;
  for (const category of categories) {
    const option = document.createElement("option");
    option.value = category;
    option.textContent = category;
    els.categoryFilter.append(option);
  }

  els.categoryFilter.value = categories.includes(current) ? current : "all";
}

function renderLedgerProductOptions() {
  const current = els.ledgerProduct.value;
  const products = state.products.filter((product) => !product.archived);

  els.ledgerProduct.innerHTML = "";
  for (const product of products) {
    const option = document.createElement("option");
    option.value = product.id;
    option.textContent = `${product.name} (${product.sku})`;
    els.ledgerProduct.append(option);
  }

  if (products.some((product) => product.id === current)) {
    els.ledgerProduct.value = current;
  }
}

function renderSummary() {
  const summaries = state.products.map((product) => getProductSummary(product.id));
  const activeSummaries = summaries.filter((summary) => !summary.product.archived);
  const monthPrefix = new Date().toISOString().slice(0, 7);
  const monthOutRecords = state.ledger.filter((entry) => entry.type === "out" && entry.date.startsWith(monthPrefix));

  els.summaryProducts.textContent = String(activeSummaries.length);
  els.summaryStock.textContent = formatNumber(activeSummaries.reduce((sum, summary) => sum + summary.stock, 0));
  els.metricInStock.textContent = String(activeSummaries.filter((summary) => summary.stock > 0).length);
  els.metricOutStock.textContent = String(activeSummaries.filter((summary) => summary.stock <= 0).length);
  els.metricMonthOut.textContent = formatNumber(monthOutRecords.reduce((sum, entry) => sum + entry.quantity, 0));
  els.metricMonthSales.textContent = formatMoney(monthOutRecords.reduce((sum, entry) => sum + entry.quantity * entry.price, 0));
}

function renderProductRows() {
  const rows = getFilteredProducts().map((product) => {
    const summary = getProductSummary(product.id);
    const status = getStatus(summary);

    return `
      <tr data-product-id="${escapeAttr(product.id)}">
        <td>
          <button class="link-button product-cell" type="button" data-action="open-records" data-product-id="${escapeAttr(product.id)}">
            <strong>${escapeHtml(product.name)}</strong>
            <span>${escapeHtml(product.sku)} · ${escapeHtml(product.spec || "无规格")}</span>
          </button>
        </td>
        <td>${escapeHtml(product.category)}</td>
        <td>${formatNumber(summary.stock)} ${escapeHtml(product.unit)}</td>
        <td>${formatNumber(summary.inQuantity)} ${escapeHtml(product.unit)}</td>
        <td>${formatNumber(summary.outQuantity)} ${escapeHtml(product.unit)}</td>
        <td>${summary.lastOutDate ? escapeHtml(summary.lastOutDate) : "无"}</td>
        <td><span class="status ${status.className}">${status.label}</span></td>
        <td>
          <div class="table-actions">
            <button class="link-button" type="button" data-action="open-records" data-product-id="${escapeAttr(product.id)}">记录</button>
            <button class="link-button" type="button" data-action="edit-product" data-product-id="${escapeAttr(product.id)}">编辑</button>
            <button class="link-button" type="button" data-action="quick-ledger" data-product-id="${escapeAttr(product.id)}">进出货</button>
            <button class="link-button" type="button" data-action="toggle-archive" data-product-id="${escapeAttr(product.id)}">${product.archived ? "恢复" : "归档"}</button>
          </div>
        </td>
      </tr>
    `;
  });

  els.productRows.innerHTML = rows.join("");
  els.emptyState.textContent = "暂无产品，先新增一个产品。";
  els.emptyState.hidden = rows.length > 0;
}

function getFilteredProducts() {
  const keyword = els.searchInput.value.trim().toLowerCase();
  const category = els.categoryFilter.value;
  const status = els.statusFilter.value;

  return state.products.filter((product) => {
    const summary = getProductSummary(product.id);
    const productStatus = getStatus(summary).className;
    const matchesKeyword =
      !keyword ||
      [product.name, product.sku, product.category, product.spec, product.note]
        .filter(Boolean)
        .some((value) => value.toLowerCase().includes(keyword));
    const matchesCategory = category === "all" || product.category === category;
    const matchesStatus =
      status === "all" ||
      (status === "active" && !product.archived) ||
      productStatus === status;

    return matchesKeyword && matchesCategory && matchesStatus;
  });
}

function getProductSummary(productId) {
  const product = state.products.find((item) => item.id === productId);
  const entries = state.ledger.filter((entry) => entry.productId === productId);
  let stock = 0;
  let inQuantity = 0;
  let outQuantity = 0;
  let returnQuantity = 0;
  let adjustQuantity = 0;
  let sales = 0;

  for (const entry of entries) {
    if (entry.type === "in") {
      stock += entry.quantity;
      inQuantity += entry.quantity;
    } else if (entry.type === "out") {
      stock -= entry.quantity;
      outQuantity += entry.quantity;
      sales += entry.quantity * entry.price;
    } else if (entry.type === "return") {
      stock += entry.quantity;
      returnQuantity += entry.quantity;
    } else if (entry.type === "adjust") {
      stock += entry.quantity;
      adjustQuantity += entry.quantity;
    }
  }

  return {
    product,
    entries,
    stock,
    inQuantity,
    outQuantity,
    returnQuantity,
    adjustQuantity,
    sales,
    lastInDate: latestDate(entries.filter((entry) => entry.type === "in")),
    lastOutDate: latestDate(entries.filter((entry) => entry.type === "out")),
  };
}

function getStatus(summary) {
  if (summary.product.archived) return { label: "已归档", className: "archived" };
  if (summary.stock > 0) return { label: "有库存", className: "in-stock" };
  return { label: "缺货", className: "out-of-stock" };
}

function latestDate(entries) {
  if (!entries.length) return "";
  return entries.map((entry) => entry.date).sort().at(-1);
}

function handleDocumentClick(event) {
  const target = event.target.closest("[data-action], [data-record-filter]");
  if (!target) return;

  const action = target.dataset.action;
  if (target.dataset.recordFilter) {
    recordFilter = target.dataset.recordFilter;
    document.querySelectorAll("[data-record-filter]").forEach((button) => {
      button.classList.toggle("active", button.dataset.recordFilter === recordFilter);
    });
    renderRecords();
    return;
  }

  if (action === "open-product-form") openProductForm();
  if (action === "close-product-form") closeDialog(els.productDialog);
  if (action === "open-ledger-form") openLedgerForm();
  if (action === "close-ledger-form") closeDialog(els.ledgerDialog);
  if (action === "close-records") closeRecords();
  if (action === "edit-product") openProductForm(target.dataset.productId);
  if (action === "quick-ledger") openLedgerForm(target.dataset.productId);
  if (action === "open-records") openRecords(target.dataset.productId);
  if (action === "toggle-archive") toggleArchive(target.dataset.productId);
  if (action === "reset-demo") resetDemo();
  if (action === "logout") logout();
}

function openProductForm(productId = "") {
  const product = state.products.find((item) => item.id === productId);
  els.productDialogTitle.textContent = product ? "编辑产品" : "新增产品";
  els.productId.value = product?.id || "";
  els.productName.value = product?.name || "";
  els.productSku.value = product?.sku || "";
  els.productCategory.value = product?.category || "";
  els.productSpec.value = product?.spec || "";
  els.productUnit.value = product?.unit || "件";
  els.productNote.value = product?.note || "";
  els.productArchived.value = product?.archived ? "true" : "false";
  showDialog(els.productDialog);
  els.productName.focus();
}

async function handleProductSubmit(event) {
  event.preventDefault();

  const id = els.productId.value;
  const product = {
    name: els.productName.value.trim(),
    sku: els.productSku.value.trim(),
    category: els.productCategory.value.trim(),
    spec: els.productSpec.value.trim(),
    unit: els.productUnit.value.trim() || "件",
    note: els.productNote.value.trim(),
    archived: els.productArchived.value === "true",
  };

  try {
    const result = id
      ? await apiRequest(`/api/products/${encodeURIComponent(id)}`, {
          method: "PUT",
          body: JSON.stringify(product),
        })
      : await apiRequest("/api/products", {
          method: "POST",
          body: JSON.stringify(product),
        });

    state = result.state;
    closeDialog(els.productDialog);
    render();
  } catch (error) {
    alert(error.message);
  }
}

function openLedgerForm(productId = "") {
  renderLedgerProductOptions();
  els.ledgerForm.reset();
  els.ledgerDate.value = new Date().toISOString().slice(0, 10);

  if (productId) {
    els.ledgerProduct.value = productId;
  }

  showDialog(els.ledgerDialog);
  els.ledgerQuantity.focus();
}

async function handleLedgerSubmit(event) {
  event.preventDefault();

  const entry = {
    productId: els.ledgerProduct.value,
    type: els.ledgerType.value,
    quantity: Number(els.ledgerQuantity.value),
    price: Number(els.ledgerPrice.value),
    date: els.ledgerDate.value,
    party: els.ledgerParty.value.trim(),
    owner: els.ledgerOwner.value.trim(),
    note: els.ledgerNote.value.trim(),
  };

  if (!entry.productId) return;

  try {
    const result = await apiRequest("/api/ledger", {
      method: "POST",
      body: JSON.stringify(entry),
    });
    state = result.state;
    closeDialog(els.ledgerDialog);
    render();
  } catch (error) {
    alert(error.message);
  }
}

function openRecords(productId) {
  recordProductId = productId;
  recordFilter = "all";
  document.querySelectorAll("[data-record-filter]").forEach((button) => {
    button.classList.toggle("active", button.dataset.recordFilter === recordFilter);
  });
  renderRecords();
  showDialog(els.recordDialog);
}

function renderRecords() {
  const product = state.products.find((item) => item.id === recordProductId);
  if (!product) return;

  const summary = getProductSummary(product.id);
  const rows = summary.entries
    .filter((entry) => recordFilter === "all" || entry.type === recordFilter)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
    .map((entry) => {
      return `
        <tr>
          <td>${escapeHtml(entry.date)}</td>
          <td><span class="status ${getEntryStatusClass(entry.type)}">${getEntryTypeLabel(entry.type)}</span></td>
          <td>${formatNumber(entry.quantity)} ${escapeHtml(product.unit)}</td>
          <td>${formatMoney(entry.price)}</td>
          <td>${formatMoney(entry.quantity * entry.price)}</td>
          <td>${entry.party ? escapeHtml(entry.party) : "无"}</td>
          <td>${entry.note ? escapeHtml(entry.note) : "无"}</td>
        </tr>
      `;
    });

  els.recordTitle.textContent = `${product.name} 销售记录`;
  els.recordSubtitle.textContent = `${product.sku} · ${product.category} · ${product.spec || "无规格"}`;
  els.recordStock.textContent = `${formatNumber(summary.stock)} ${product.unit}`;
  els.recordIn.textContent = `${formatNumber(summary.inQuantity)} ${product.unit}`;
  els.recordOut.textContent = `${formatNumber(summary.outQuantity)} ${product.unit}`;
  els.recordSales.textContent = formatMoney(summary.sales);
  els.recordRows.innerHTML = rows.join("");
  els.recordEmpty.hidden = rows.length > 0;
}

function closeRecords() {
  recordProductId = null;
  closeDialog(els.recordDialog);
}

async function toggleArchive(productId) {
  try {
    const result = await apiRequest(`/api/products/${encodeURIComponent(productId)}/archive`, {
      method: "PATCH",
    });
    state = result.state;
    render();
  } catch (error) {
    alert(error.message);
  }
}

async function resetDemo() {
  try {
    state = await apiRequest("/api/reset", { method: "POST" });
    recordProductId = null;
    closeDialog(els.productDialog);
    closeDialog(els.ledgerDialog);
    closeDialog(els.recordDialog);
    render();
  } catch (error) {
    alert(error.message);
  }
}

async function logout() {
  try {
    await apiRequest("/api/logout", { method: "POST" });
  } finally {
    recordProductId = null;
    closeDialog(els.productDialog);
    closeDialog(els.ledgerDialog);
    closeDialog(els.recordDialog);
    showLogin();
  }
}

function showDialog(dialog) {
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
}

function closeDialog(dialog) {
  if (dialog.open) dialog.close();
}

function getEntryTypeLabel(type) {
  return {
    in: "进货",
    out: "出货",
    return: "退货",
    adjust: "调整",
  }[type];
}

function getEntryStatusClass(type) {
  return {
    in: "in-stock",
    out: "out-of-stock",
    return: "in-stock",
    adjust: "adjust",
  }[type];
}

function formatMoney(value) {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    maximumFractionDigits: 2,
  }).format(value || 0);
}

function formatNumber(value) {
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(value || 0);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttr(value) {
  return escapeHtml(value);
}
