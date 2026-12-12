import { supabase } from "./supabase.js";
import { initializeModule } from "./module-core.js";
import { fetchAllChildRecords, updateChildRecord } from "./child-clients.js";

const addBtn = document.getElementById("moduleAddButton");
if (addBtn) {
    addBtn.hidden = true;
    addBtn.style.display = "none";
}

function parseNumericAmount(val) {
    if (val === undefined || val === null || val === "") return null;
    if (typeof val === "number") return Number.isFinite(val) ? val : null;
    if (typeof val === "string") {
        const cleaned = val.replace(/[₱$,\s]/g, "");
        if (!cleaned) return null;
        const num = Number(cleaned);
        return Number.isFinite(num) ? num : null;
    }
    return null;
}

function extractPriceFromRow(row) {
    const candidates = [
        row.price,
        row.unit_price,
        row.retail_price,
        row.selling_price,
        row.srp,
        row.base_price,
        row.regular_price,
        row.product_price,
        row.item_price,
        row.retail_price_php,
        row.bulk_price,
        row.amount,
        row.rate,
        row.cost_price,
        row.cost
    ];

    for (const val of candidates) {
        const num = parseNumericAmount(val);
        if (num !== null && num > 0) return num;
    }

    for (const [key, val] of Object.entries(row)) {
        if (key.endsWith("_id")) continue;
        if (/(price|srp|amount|rate|cost)/i.test(key)) {
            const num = parseNumericAmount(val);
            if (num !== null && num > 0) return num;
        }
    }

    return null;
}

const childCategories = await fetchAllChildRecords(
    ["category", "categories"],
    "*"
);

const childCategoryMap = new Map();
for (const cat of childCategories) {
    const id = cat.category_id ?? cat.id;
    const label =
        cat.category_name ||
        cat.name ||
        cat.title ||
        cat.category_title ||
        cat.category;
    if (cat.org_code && id !== undefined && id !== null && label) {
        childCategoryMap.set(`${cat.org_code}:${String(id)}`, label);
    }
}

const childVariants = await fetchAllChildRecords(
    ["product_variants"],
    "*"
);

const childVariantPriceMap = new Map();
for (const v of childVariants) {
    const prodId = v.product_id ?? v.item_id;
    const price = extractPriceFromRow(v);
    if (v.org_code && prodId !== undefined && prodId !== null && price !== null && price > 0) {
        const key = `${v.org_code}:${String(prodId)}`;
        if (!childVariantPriceMap.has(key) || price < childVariantPriceMap.get(key)) {
            childVariantPriceMap.set(key, price);
        }
    }
}

function resolveChildProductName(row) {
    const directName =
        row.product_name ||
        row.item_name ||
        row.seafood_name ||
        row.menu_name ||
        row.food_name ||
        row.product ||
        row.name ||
        row.title ||
        row.label;

    if (directName && typeof directName === "string") {
        return directName.trim();
    }

    const skipKeys = new Set([
        "id", "product_id", "org_id", "org_code", "org_name", "_source_table",
        "category_id", "category", "category_name", "unit", "unit_of_measurement",
        "status", "availability_status", "description", "short_description",
        "how_to_use", "ingredients", "slug", "image", "image_url",
        "created_at", "updated_at", "sku", "code"
    ]);
    for (const [key, val] of Object.entries(row)) {
        if (skipKeys.has(key) || key.endsWith("_id")) continue;
        if (typeof val === "string" && val.trim().length > 1 && !/^\d+(\.\d+)?$/.test(val.trim())) {
            return val.trim();
        }
    }

    return row.sku || `Item #${row.product_id || row.id || ""}`.trim();
}

function resolveChildCategory(row) {
    if (row.category_name) return row.category_name;
    if (row.category?.category_name || row.category?.name) {
        return row.category.category_name || row.category.name;
    }
    if (row.categories?.category_name || row.categories?.name) {
        return row.categories.category_name || row.categories.name;
    }

    const rawCat = row.category_id ?? row.category;
    if (rawCat !== undefined && rawCat !== null && rawCat !== "") {
        const byOrg = childCategoryMap.get(`${row.org_code}:${String(rawCat)}`);
        if (byOrg) return byOrg;

        if (typeof rawCat === "string" && !/^\d+$/.test(rawCat) && !rawCat.includes("-")) {
            return rawCat;
        }

        return `Category ${rawCat}`;
    }

    return "Uncategorized";
}

function resolveChildPrice(row) {
    const directPrice = extractPriceFromRow(row);
    if (directPrice !== null && directPrice > 0) return directPrice;

    const prodId = row.product_id ?? row.id;
    if (row.org_code && prodId !== undefined && prodId !== null) {
        const variantPrice = childVariantPriceMap.get(`${row.org_code}:${String(prodId)}`);
        if (variantPrice !== undefined) return variantPrice;
    }

    return 0;
}

function resolveChildStatus(row) {
    const rawStatus = row.status || row.availability_status;
    if (rawStatus !== undefined && rawStatus !== null && rawStatus !== "") {
        const normalized = String(rawStatus).trim().toLowerCase();
        if (normalized === "available" || normalized === "in stock" || normalized === "active") {
            return "Active";
        }
        if (normalized === "unavailable" || normalized === "out of stock" || normalized === "inactive") {
            return "Inactive";
        }
        return String(rawStatus);
    }
    if (row.is_active === false) return "Inactive";
    return "Active";
}

function setProductStatCounts(total = 0, active = 0, inactive = 0) {
    const elTotal = document.getElementById("totalProductsCount");
    const elActive = document.getElementById("activeProductsCount");
    const elInactive = document.getElementById("inactiveProductsCount");

    if (elTotal) elTotal.textContent = String(total);
    if (elActive) elActive.textContent = String(active);
    if (elInactive) elInactive.textContent = String(inactive);
}

let cachedAllProducts = [];
let orgLookupById = new Map();

async function loadProductFilterCache() {
    const [{ data: orgs }, { data: mainProducts }, childProducts] = await Promise.all([
        supabase.from("organizations").select("org_id, org_name"),
        supabase.from("products").select("*"),
        fetchAllChildRecords(["products", "product"], "*")
    ]);

    orgLookupById = new Map();
    for (const o of orgs || []) {
        orgLookupById.set(String(o.org_id), {
            org_name: o.org_name || "",
            org_code: ""
        });
    }

    const normalizedMain = (mainProducts || []).map(row => {
        const orgInfo = orgLookupById.get(String(row.org_id)) || {};
        return {
            _uid: `MAIN:${String(row.product_id ?? row.id)}`,
            product_name: row.product_name || row.name || "",
            description: row.description || "",
            unit: row.unit || "pcs",
            org_id: String(row.org_id || ""),
            org_name: orgInfo.org_name || "",
            org_code: orgInfo.org_code || "",
            status: resolveChildStatus(row)
        };
    });

    const normalizedChild = (childProducts || []).map(row => ({
        _uid: `${String(row.org_code || "CHILD")}:${String(row.product_id ?? row.id)}`,
        product_name: resolveChildProductName(row),
        description: row.description || row.short_description || "",
        unit: row.unit || row.unit_of_measurement || "pcs",
        org_id: String(row.org_id || ""),
        org_name: row.org_name || "",
        org_code: row.org_code || "",
        status: resolveChildStatus(row)
    }));

    cachedAllProducts = [...normalizedMain, ...normalizedChild];
}

function getActiveFilterValues() {
    const searchInput =
        document.getElementById("moduleSearchInput") ||
        document.querySelector('input[type="search"], input[placeholder*="Search" i]');

    const selects = Array.from(document.querySelectorAll("select"));
    let selectedOrgValue = "";
    let selectedOrgLabel = "";
    let selectedStatus = "";

    for (const sel of selects) {
        const optTexts = Array.from(sel.options).map(o => o.textContent.trim().toLowerCase());
        const val = (sel.value || "").trim();
        const label = (sel.options[sel.selectedIndex]?.textContent || "").trim();

        if (optTexts.some(t => t.includes("all organizations"))) {
            if (!/^all/i.test(val) && !/^all/i.test(label)) {
                selectedOrgValue = val.toLowerCase();
                selectedOrgLabel = label.toLowerCase();
            }
        } else if (optTexts.some(t => t.includes("all status"))) {
            if (!/^all/i.test(val) && !/^all/i.test(label)) {
                selectedStatus = (label || val).toLowerCase();
            }
        }
    }

    return {
        search: (searchInput?.value || "").trim().toLowerCase(),
        orgValue: selectedOrgValue,
        orgLabel: selectedOrgLabel,
        status: selectedStatus
    };
}

function syncProductSummaryCards() {
    if (!document.getElementById("totalProductsCount")) return;

    const { search, orgValue, orgLabel, status } = getActiveFilterValues();

    const filtered = cachedAllProducts.filter(item => {
        if (orgValue || orgLabel) {
            const itemOrgId = (item.org_id || "").toLowerCase();
            const itemOrgCode = (item.org_code || "").toLowerCase();
            const itemOrgName = (item.org_name || "").toLowerCase();
            const mappedOrgName = (orgLookupById.get(orgValue)?.org_name || "").toLowerCase();

            const matchesOrg =
                (orgValue && (itemOrgId === orgValue || itemOrgCode === orgValue || itemOrgName === orgValue)) ||
                (orgLabel && (itemOrgName === orgLabel || itemOrgId === orgLabel || itemOrgName.includes(orgLabel) || orgLabel.includes(itemOrgName))) ||
                (mappedOrgName && (itemOrgName === mappedOrgName || itemOrgId === mappedOrgName));

            if (!matchesOrg) return false;
        }

        if (status) {
            if (item.status.toLowerCase() !== status) return false;
        }

        if (search) {
            const haystack = `${item.product_name} ${item.description} ${item.unit} ${item.org_name} ${item.org_id}`.toLowerCase();
            if (!haystack.includes(search)) return false;
        }

        return true;
    });

    const total = filtered.length;
    const active = filtered.filter(item => item.status.toLowerCase() === "active").length;
    const inactive = filtered.filter(item => item.status.toLowerCase() === "inactive").length;

    setProductStatCounts(total, active, inactive);

    if (window.lucide) {
        window.lucide.createIcons();
    }
}

await loadProductFilterCache();

const countTextEl = document.getElementById("moduleCountText");
if (countTextEl) {
    const observer = new MutationObserver(() => {
        syncProductSummaryCards();
    });
    observer.observe(countTextEl, { childList: true, characterData: true, subtree: true });
}

document.addEventListener("change", event => {
    if (event.target?.matches("select")) {
        syncProductSummaryCards();
    }
});

document.addEventListener("input", event => {
    if (event.target?.matches('input[type="search"], input[placeholder*="Search" i]')) {
        syncProductSummaryCards();
    }
});

await initializeModule({
    table: "products",
    childTables: ["products", "product"],
    normalizeChild: row => ({
        ...row,
        product_id: row.product_id || row.id,
        product_name: resolveChildProductName(row),
        category_id: resolveChildCategory(row),
        price: resolveChildPrice(row),
        unit: row.unit || row.unit_of_measurement || "pcs",
        status: resolveChildStatus(row),
        description: row.description || row.short_description || ""
    }),
    title: "Products & Services",
    description: "Monitor, review, and govern product catalogs across TRIOVELLE organizations.",
    recordLabel: "products",
    singular: "Product",
    allowCreate: false,
    canCreate: false,
    usesOrganizations: true,
    relations: {
        category_id: { table: "product_categories", label: "category_name", primaryKey: "category_id" }
    },
    statusFilter: true,
    statusOptions: ["Active", "Inactive"],
    activeStatus: "Active",
    inactiveStatus: "Inactive",
    toggleStatus: true,
    onToggle: async (record, nextStatus) => {
        const nextIsActive = String(nextStatus || "").toLowerCase() === "active";
        let res;
        if (record.org_code === "GBC") {
            res = await updateChildRecord("GBC", "products", "id", record.id, { is_active: nextIsActive });
        } else if (record.org_code === "KBT") {
            res = await updateChildRecord("KBT", "product", "product_id", record.product_id, {
                availability_status: nextIsActive ? "Available" : "Unavailable"
            });
        } else if (record.org_code === "SSF") {
            const idCol = record.product_id ? "product_id" : "id";
            res = await updateChildRecord("SSF", "products", idCol, record[idCol], { status: nextStatus });
        } else {
            const idCol = record.product_id ? "product_id" : "id";
            res = await supabase.from("products").update({ status: nextStatus }).eq(idCol, record[idCol]);
        }
        if (!res?.error) {
            record.status = nextStatus;
            const uid = `${String(record.org_code || "MAIN")}:${String(record.product_id ?? record.id)}`;
            const cachedItem = cachedAllProducts.find(item => item._uid === uid);
            if (cachedItem) {
                cachedItem.status = nextStatus;
            }
            syncProductSummaryCards();
        }
        return res;
    },
    moneyFields: ["price"],
    searchFields: ["product_name", "description", "unit"],
    metrics: [
        { label: "Total Products", kind: "count" },
        { label: "Active Products", kind: "status", key: "status", value: "active" },
        { label: "Inactive Products", kind: "status", key: "status", value: "inactive" }
    ],
    columns: [
        { key: "product_name", label: "Product" },
        { key: "category_id", label: "Category" },
        { key: "org_id", label: "Organization" },
        { key: "price", label: "Price" },
        { key: "unit", label: "Unit" },
        { key: "status", label: "Status" }
    ],
    detailFields: [
        { key: "product_name", label: "Product Name" },
        { key: "category_id", label: "Category" },
        { key: "org_id", label: "Organization" },
        { key: "price", label: "Price" },
        { key: "unit", label: "Unit" },
        { key: "status", label: "Status" },
        { key: "description", label: "Description", full: true }
    ],
    fields: [
        { key: "product_name", label: "Product name", required: true },
        { key: "org_id", label: "Organization", type: "organization", readonly: true, disabled: true },
        { key: "price", label: "Price (PHP)", type: "number", min: 0, step: "0.01", required: true },
        { key: "unit", label: "Unit (e.g. pcs, bottle, kg)", type: "text", required: true, default: "pcs" },
        { key: "status", label: "Status", type: "select", options: ["Active", "Inactive"], default: "Active", required: true },
        { key: "description", label: "Description", type: "textarea", full: true }
    ]
});

syncProductSummaryCards();