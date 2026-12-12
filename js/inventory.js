import { supabase } from "./supabase.js";
import { initializeModule } from "./module-core.js";
import { fetchAllChildRecords } from "./child-clients.js";

const addBtn = document.getElementById("moduleAddButton");
if (addBtn) {
    addBtn.hidden = true;
    addBtn.style.display = "none";
}

const [childProductsCache, childVariantsCache, { data: mainProducts }, { data: orgs }] = await Promise.all([
    fetchAllChildRecords(["products", "product"], "*"),
    fetchAllChildRecords(["product_variants"], "*"),
    supabase.from("products").select("*"),
    supabase.from("organizations").select("org_id, org_name")
]);

const orgIdByCode = new Map();
for (const o of orgs || []) {
    const lower = String(o.org_name || "").toLowerCase();
    if (lower.includes("glowelle")) orgIdByCode.set("GBC", String(o.org_id));
    if (lower.includes("sariwa")) orgIdByCode.set("SSF", String(o.org_id));
    if (lower.includes("kantobites") || lower.includes("kanto")) orgIdByCode.set("KBT", String(o.org_id));
}

function extractProductTitle(row) {
    if (!row || typeof row !== "object") return "";

    // Sariwa Seafoods uses local_name and english_name
    const local = typeof row.local_name === "string" ? row.local_name.trim() : "";
    const english = typeof row.english_name === "string" ? row.english_name.trim() : "";
    if (local && english) {
        return local.toLowerCase() === english.toLowerCase()
            ? local
            : `${local} (${english})`;
    }
    if (local) return local;
    if (english) return english;

    const candidates = [
        row.product_name,
        row.item_name,
        row.seafood_name,
        row.menu_name,
        row.food_name,
        row.product_title,
        row.item_title,
        typeof row.product === "string" ? row.product : "",
        row.name,
        row.title,
        row.label
    ];
    for (const val of candidates) {
        if (typeof val === "string" && val.trim()) {
            return val.trim();
        }
    }
    return "";
}

function collectRowIds(row, keys) {
    const out = [];
    for (const k of keys) {
        const v = row?.[k];
        if (v !== undefined && v !== null && String(v).trim() !== "") {
            out.push(String(v).trim());
        }
    }
    return [...new Set(out)];
}

const productNameByOrgAndId = new Map();
const variantToProductName = new Map();

for (const p of childProductsCache || []) {
    if (!p.org_code) continue;
    const title = extractProductTitle(p);
    if (!title) continue;

    const ids = collectRowIds(p, ["product_id", "id", "item_id", "seafood_id", "menu_id"]);
    for (const id of ids) {
        productNameByOrgAndId.set(`${p.org_code}:${id}`, title);
    }
}

for (const p of mainProducts || []) {
    const title = extractProductTitle(p);
    if (!title) continue;
    const code =
        p.org_code ||
        (String(p.org_id) === orgIdByCode.get("GBC") ? "GBC" :
         String(p.org_id) === orgIdByCode.get("SSF") ? "SSF" :
         String(p.org_id) === orgIdByCode.get("KBT") ? "KBT" : "MAIN");

    const ids = collectRowIds(p, ["product_id", "id"]);
    for (const id of ids) {
        productNameByOrgAndId.set(`${code}:${id}`, title);
    }
}

for (const v of childVariantsCache || []) {
    if (!v.org_code) continue;
    const prodIds = collectRowIds(v, ["product_id", "item_id", "parent_id"]);
    let baseProdName = "";
    for (const pid of prodIds) {
        const found = productNameByOrgAndId.get(`${v.org_code}:${pid}`);
        if (found) {
            baseProdName = found;
            break;
        }
    }

    const variantLabel = v.variant_name || v.name || v.title || "";
    const combined = baseProdName
        ? (variantLabel && !/^(default|standard)$/i.test(String(variantLabel).trim())
            ? `${baseProdName} (${String(variantLabel).trim()})`
            : baseProdName)
        : (typeof variantLabel === "string" ? variantLabel.trim() : "");

    if (!combined) continue;
    const vIds = collectRowIds(v, ["variant_id", "id", "product_variant_id", "sku_id"]);
    for (const id of vIds) {
        variantToProductName.set(`${v.org_code}:${id}`, combined);
    }
}

function resolveInventoryProductName(row, lookupValue) {
    const direct = extractProductTitle(row);
    if (direct && direct.toLowerCase() !== "product") {
        return direct;
    }

    if (row.products && typeof row.products === "object") {
        const nested = extractProductTitle(row.products);
        if (nested) return nested;
    }
    if (row.product && typeof row.product === "object") {
        const nested = extractProductTitle(row.product);
        if (nested) return nested;
    }

    const code = row.org_code || "";
    const prodIds = collectRowIds(row, ["product_id", "item_id", "seafood_id", "menu_id"]);
    const varIds = collectRowIds(row, ["variant_id", "product_variant_id", "sku_id"]);

    if (code) {
        for (const id of prodIds) {
            const fromProd = productNameByOrgAndId.get(`${code}:${id}`);
            if (fromProd) return fromProd;
        }
        for (const id of varIds) {
            const fromVar = variantToProductName.get(`${code}:${id}`);
            if (fromVar) return fromVar;
        }
        for (const id of prodIds) {
            const fromVarAsProd = variantToProductName.get(`${code}:${id}`);
            if (fromVarAsProd) return fromVarAsProd;
        }
        if (row.id !== undefined && row.id !== null && String(row.id).trim() !== "") {
            const fromRowId = productNameByOrgAndId.get(`${code}:${String(row.id).trim()}`)
                || variantToProductName.get(`${code}:${String(row.id).trim()}`);
            if (fromRowId) return fromRowId;
        }
    }

    if (typeof lookupValue === "function" && row.product_id !== undefined && row.product_id !== null) {
        const lookedUp = lookupValue("product_id", row.product_id);
        if (lookedUp && lookedUp !== row.product_id && String(lookedUp).toLowerCase() !== "product") {
            return String(lookedUp);
        }
    }

    const fallbackId = prodIds[0] || varIds[0] || (row.id !== undefined && row.id !== null ? String(row.id) : "");
    return fallbackId ? `Item #${fallbackId}` : "Unnamed Product";
}

function parseNumericField(val) {
    if (val === undefined || val === null || val === "") return null;
    if (typeof val === "number") return Number.isFinite(val) ? val : null;
    const cleaned = String(val).replace(/[,\s]/g, "");
    if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
}

function resolveStockQty(row) {
    const candidates = [
        row.quantity_available,
        row.quantity_on_hand,
        row.stock_quantity,
        row.current_stock,
        row.available_stock,
        row.stock_qty,
        row.available_qty,
        row.qty_available,
        row.inventory_qty,
        row.remaining_stock,
        row.stock,
        row.quantity,
        row.qty
    ];
    for (const val of candidates) {
        const num = parseNumericField(val);
        if (num !== null) return num;
    }
    return 0;
}

function resolveReorderLevel(row) {
    const candidates = [
        row.reorder_level,
        row.low_stock_level,
        row.reorder_point,
        row.reorder_qty,
        row.min_stock,
        row.minimum_stock,
        row.min_qty,
        row.low_stock_threshold
    ];
    for (const val of candidates) {
        const num = parseNumericField(val);
        if (num !== null) return num;
    }
    if (row.org_code === "SSF") return 10;
    return 0;
}

function resolveStockStatus(row) {
    const qty = resolveStockQty(row);
    const reorder = resolveReorderLevel(row);

    if (row.stock_status && String(row.stock_status).trim()) {
        const s = String(row.stock_status).trim();
        if (/out\s*of\s*stock/i.test(s) || qty <= 0) return "Out of Stock";
        if (/low\s*stock/i.test(s) || (reorder > 0 && qty <= reorder)) return "Low Stock";
        if (/in\s*stock/i.test(s)) return "In Stock";
        return s;
    }

    if (qty <= 0) return "Out of Stock";
    if (reorder > 0 && qty <= reorder) return "Low Stock";
    return "In Stock";
}

function syncInventorySummaryCards() {
    const tbody = document.querySelector("table tbody");
    if (!tbody) return;

    const rows = Array.from(tbody.querySelectorAll("tr")).filter(tr => !tr.querySelector("td[colspan]"));
    const total = rows.length;
    let inStock = 0;
    let lowOrOut = 0;

    for (const tr of rows) {
        const text = tr.textContent || "";
        if (/in\s*stock/i.test(text)) {
            inStock += 1;
        } else if (/low\s*stock|out\s*of\s*stock/i.test(text)) {
            lowOrOut += 1;
        }
    }

    const cards = Array.from(document.querySelectorAll(".stat-card, .summary-card, [class*='stat'], [class*='metric']"));
    for (const card of cards) {
        const label = (card.textContent || "").toLowerCase();
        const numEl = card.querySelector("h2, h3, strong, .stat-value, .metric-value, [id*='Count']");
        if (!numEl) continue;

        if (label.includes("tracked") || label.includes("total")) {
            numEl.textContent = String(total);
        } else if (label.includes("low") || label.includes("out of stock")) {
            numEl.textContent = String(lowOrOut);
        } else if (label.includes("in stock")) {
            numEl.textContent = String(inStock);
        }
    }
}

await initializeModule({
    table: "inventory",
    childTables: ["inventory_items", "inventory"],
    normalizeChild: row => {
        const productName = resolveInventoryProductName(row);
        const stockQty = resolveStockQty(row);
        const reorderLevel = resolveReorderLevel(row);
        const stockStatus = resolveStockStatus(row);

        return {
            ...row,
            inventory_id: row.inventory_id || row.id,
            product_name: productName,
            quantity_on_hand: stockQty,
            stock_quantity: stockQty,
            reorder_level: reorderLevel,
            stock_status: stockStatus,
            status: stockStatus
        };
    },
    title: "Inventory Monitoring",
    description: "Track stock levels, reorder thresholds, and inventory status across organizations.",
    recordLabel: "inventory items",
    singular: "Inventory Item",
    usesOrganizations: true,
    statusFilter: true,
    statusOptions: ["In Stock", "Low Stock", "Out of Stock"],
    activeStatus: "In Stock",
    inactiveStatus: "Out of Stock",
    searchFields: ["product_name", "stock_status"],
    relations: {
        product_id: { table: "products", label: "product_name", primaryKey: "product_id" }
    },
    metrics: [
        { label: "Total Items", kind: "count" },
        { label: "In Stock", kind: "status", key: "stock_status", value: "in stock" },
        { label: "Low / Out of Stock", kind: "custom", compute: rows => rows.filter(r => r.stock_status !== "In Stock").length }
    ],
    columns: [
        {
            key: "product_name",
            label: "Product",
            render: (record, { lookupValue }) => resolveInventoryProductName(record, lookupValue)
        },
        { key: "org_id", label: "Organization" },
        { key: "quantity_on_hand", label: "Stock Qty" },
        { key: "reorder_level", label: "Reorder Level" },
        { key: "stock_status", label: "Status" }
    ],
    detailFields: [
        {
            key: "product_name",
            label: "Product Name",
            render: (record, { lookupValue }) => resolveInventoryProductName(record, lookupValue)
        },
        { key: "org_id", label: "Organization" },
        { key: "quantity_on_hand", label: "Current Stock Quantity" },
        { key: "reorder_level", label: "Reorder Level" },
        { key: "stock_status", label: "Stock Status" }
    ],
    fields: [],
    addable: false,
    editable: false
});

syncInventorySummaryCards();
const invTableBody = document.querySelector("table tbody");
if (invTableBody) {
    new MutationObserver(() => syncInventorySummaryCards()).observe(invTableBody, {
        childList: true,
        subtree: true
    });
}