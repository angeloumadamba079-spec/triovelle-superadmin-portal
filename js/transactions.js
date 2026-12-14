import { supabase } from "./supabase.js";
import { escapeHTML, initializeModule } from "./module-core.js";
import { fetchAllChildRecords } from "./child-clients.js";

const money = amount => `₱${Number(amount || 0).toLocaleString("en-PH", { minimumFractionDigits: 2 })}`;

const formatDate = value => {
    if (!value) return "—";
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString("en-PH");
};

const formatDateTime = value => {
    if (!value) return "—";
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString("en-PH");
};

function extractProductTitle(prod) {
    if (!prod || typeof prod !== "object") return "";

    const local = typeof prod.local_name === "string" ? prod.local_name.trim() : "";
    const english = typeof prod.english_name === "string" ? prod.english_name.trim() : "";
    if (local && english) {
        return local.toLowerCase() === english.toLowerCase()
            ? local
            : `${local} (${english})`;
    }
    if (local) return local;
    if (english) return english;

    return (
        prod.product_name ||
        prod.name ||
        prod.item_name ||
        prod.seafood_name ||
        prod.menu_name ||
        prod.food_name ||
        prod.title ||
        ""
    ).trim();
}

// 1. Kukunin ang customers, order items, at products mula sa mga child Supabase projects
const [childCustomersCache, childOrderItemsCache, childProductsCache] = await Promise.all([
    fetchAllChildRecords(["customers", "customer"], "*"),
    fetchAllChildRecords(["sales_order_items", "order_details", "order_items", "sale_items"], "*"),
    fetchAllChildRecords(["products", "product"], "*")
]);

// Map ng customer name gamit ang org_code + customer_id/id/user_id
const childCustomerNameMap = new Map();
for (const cust of childCustomersCache) {
    if (!cust.org_code) continue;
    const displayName = (
        cust.customer_name ||
        cust.full_name ||
        `${cust.first_name || ""} ${cust.last_name || ""}`.trim() ||
        cust.name ||
        ""
    ).trim();

    if (!displayName) continue;

    const ids = [cust.customer_id, cust.id, cust.user_id, cust.profile_id].filter(
        val => val !== undefined && val !== null && String(val).trim() !== ""
    );
    for (const id of ids) {
        childCustomerNameMap.set(`${cust.org_code}:${String(id)}`, displayName);
    }
}

// Map ng product name gamit ang org_code + product_id/id
const childProductNameMap = new Map();
for (const prod of childProductsCache) {
    if (!prod.org_code) continue;
    const prodName = extractProductTitle(prod);
    if (!prodName) continue;

    const ids = [prod.product_id, prod.id].filter(
        val => val !== undefined && val !== null && String(val).trim() !== ""
    );
    for (const id of ids) {
        childProductNameMap.set(`${prod.org_code}:${String(id)}`, prodName);
    }
}

function resolveCustomerName(row, lookupValue) {
    const direct = (
        row.customer_name ||
        row.full_name ||
        row.customers?.full_name ||
        row.customers?.customer_name ||
        row.customer?.customer_name ||
        row.customer?.full_name ||
        `${row.first_name || ""} ${row.last_name || ""}`.trim() ||
        ""
    ).trim();

    if (direct) return direct;

    if (row.org_code) {
        const lookupKeys = [row.customer_id, row.user_id].filter(
            val => val !== undefined && val !== null && String(val).trim() !== ""
        );
        for (const k of lookupKeys) {
            const mapped = childCustomerNameMap.get(`${row.org_code}:${String(k)}`);
            if (mapped) return mapped;
        }
        return "Walk-in Customer";
    }

    if (typeof lookupValue === "function" && row.customer_id !== undefined && row.customer_id !== null) {
        const lookedUp = lookupValue("customer_id", row.customer_id);
        if (lookedUp && lookedUp !== row.customer_id) return lookedUp;
    }

    return "Walk-in Customer";
}

function resolveTransactionRef(row) {
    if (row.transaction_number) return String(row.transaction_number);
    if (row.order_number) return String(row.order_number);
    if (row.reference_no || row.reference_number) return String(row.reference_no || row.reference_number);
    const rawId = row.sale_id ?? row.order_id ?? row.id;
    if (rawId !== undefined && rawId !== null && String(rawId).trim() !== "") {
        return /^\d+$/.test(String(rawId).trim())
            ? `ORD-${String(rawId).trim().padStart(4, "0")}`
            : String(rawId);
    }
    return "—";
}

function resolveTransactionDate(row) {
    return (
        row.sale_date ||
        row.placed_at ||
        row.order_date ||
        row.completed_at ||
        row.created_at ||
        row.transacted_at ||
        null
    );
}

function resolveTransactionAmount(row) {
    const candidates = [
        row.total_amount,
        row.sales_amount,
        row.grand_total,
        row.amount_paid,
        row.amount,
        row.subtotal_amount,
        row.subtotal
    ];
    for (const val of candidates) {
        if (val !== undefined && val !== null && val !== "") {
            const num = Number(String(val).replace(/[₱$,\s]/g, ""));
            if (Number.isFinite(num)) return num;
        }
    }
    return 0;
}

function resolveTransactionStatus(row) {
    const raw = row.transaction_status || row.order_status || row.status || row.payment_status || "Completed";
    const lower = String(raw).trim().toLowerCase();
    if (lower === "completed" || lower === "paid" || lower === "captured") return "Completed";
    if (lower === "cancelled" || lower === "canceled" || lower === "voided") return "Cancelled";
    if (lower === "refunded") return "Refunded";
    if (lower === "processing" || lower === "shipped") return "Processing";
    if (lower === "pending" || lower === "pending_payment") return "Pending";
    return String(raw).charAt(0).toUpperCase() + String(raw).slice(1);
}

function resolvePaymentMethod(row) {
    const raw = row.payment_method || row.payment_type || row.channel || "Cash";
    const lower = String(raw).trim().toLowerCase();
    if (lower === "gcash") return "GCash";
    if (lower === "maya") return "Maya";
    if (lower === "bank_transfer" || lower === "bank transfer") return "Bank Transfer";
    if (lower === "cash_on_delivery" || lower === "cod") return "Cash on Delivery";
    if (lower === "pos") return "POS";
    if (lower === "online") return "Online";
    return String(raw).charAt(0).toUpperCase() + String(raw).slice(1);
}

function getPurchasedItemsForChildTx(tx) {
    const txOrderIds = new Set(
        [tx.order_id, tx.sale_id, tx.id]
            .filter(v => v !== undefined && v !== null && String(v).trim() !== "")
            .map(v => String(v))
    );

    if (!txOrderIds.size) return [];

    return childOrderItemsCache
        .filter(item => {
            if (tx.org_code && item.org_code && item.org_code !== tx.org_code) return false;
            const itemOrderId = item.order_id ?? item.sale_id;
            return itemOrderId !== undefined && itemOrderId !== null && txOrderIds.has(String(itemOrderId));
        })
        .map(item => {
            const prodLookup = tx.org_code && item.product_id !== undefined && item.product_id !== null
                ? childProductNameMap.get(`${tx.org_code}:${String(item.product_id)}`)
                : "";
            const prodName =
                item.product_name_snapshot ||
                item.product_name ||
                extractProductTitle(item.products) ||
                item.name ||
                prodLookup ||
                (item.product_id ? `Product #${item.product_id}` : "Product");
            const variantLabel = item.variant_name_snapshot || item.variant_name || "";
            const fullTitle = variantLabel && variantLabel.toLowerCase() !== "default" && variantLabel.toLowerCase() !== "standard"
                ? `${prodName} (${variantLabel})`
                : prodName;
            const qty = Number(item.quantity ?? 1) || 1;
            const unitPrice = Number(item.unit_price ?? 0) || 0;
            const lineTotal = Number(item.line_total ?? item.subtotal ?? qty * unitPrice) || 0;

            return {
                title: fullTitle,
                qty,
                unitPrice,
                lineTotal
            };
        });
}

function setTransactionStatCounts(totalCount = 0, completedCount = 0, totalValue = 0) {
    const elTotal = document.getElementById("totalTransactionsCount");
    const elCompleted = document.getElementById("completedTransactionsCount");
    const elValue = document.getElementById("transactionValueTotal");

    if (elTotal) elTotal.textContent = String(totalCount);
    if (elCompleted) elCompleted.textContent = String(completedCount);
    if (elValue) elValue.textContent = money(totalValue);
}

let cachedAllTransactions = [];
let orgLookupById = new Map();

async function loadTransactionCache() {
    const [{ data: orgs }, { data: mainSales }, childSales] = await Promise.all([
        supabase.from("organizations").select("org_id, org_name"),
        supabase.from("sales").select("*"),
        fetchAllChildRecords(["sales", "sales_orders", "orders", "sales_history_view", "transactions"], "*")
    ]);

    orgLookupById = new Map();
    for (const o of orgs || []) {
        orgLookupById.set(String(o.org_id), {
            org_name: o.org_name || "",
            org_code: ""
        });
    }

    const normalizedMain = (mainSales || []).map(row => {
        const orgInfo = orgLookupById.get(String(row.org_id)) || {};
        return {
            transaction_number: resolveTransactionRef(row),
            customer_name: resolveCustomerName(row),
            org_id: String(row.org_id || ""),
            org_name: orgInfo.org_name || "",
            org_code: orgInfo.org_code || "",
            total_amount: resolveTransactionAmount(row),
            payment_method: resolvePaymentMethod(row),
            transaction_status: resolveTransactionStatus(row)
        };
    });

    const normalizedChild = (childSales || []).map(row => ({
        transaction_number: resolveTransactionRef(row),
        customer_name: resolveCustomerName(row),
        org_id: String(row.org_id || ""),
        org_name: row.org_name || "",
        org_code: row.org_code || "",
        total_amount: resolveTransactionAmount(row),
        payment_method: resolvePaymentMethod(row),
        transaction_status: resolveTransactionStatus(row)
    }));

    cachedAllTransactions = [...normalizedMain, ...normalizedChild];
}

function getActiveTransactionFilters() {
    const searchInput = document.getElementById("moduleSearch");
    const orgSelect = document.getElementById("moduleOrgFilter");
    const statusSelect = document.getElementById("moduleStatusFilter");

    const orgVal = (orgSelect?.value || "").trim();
    const orgLabel = (orgSelect?.options?.[orgSelect.selectedIndex]?.textContent || "").trim();
    const statusVal = (statusSelect?.value || "").trim();

    return {
        search: (searchInput?.value || "").trim().toLowerCase(),
        orgValue: /^all$/i.test(orgVal) ? "" : orgVal.toLowerCase(),
        orgLabel: /^all/i.test(orgLabel) ? "" : orgLabel.toLowerCase(),
        status: /^all$/i.test(statusVal) ? "" : statusVal.toLowerCase()
    };
}

function syncTransactionSummaryCards() {
    if (!document.getElementById("totalTransactionsCount")) return;

    const { search, orgValue, orgLabel, status } = getActiveTransactionFilters();

    const filtered = cachedAllTransactions.filter(item => {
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

        if (status && item.transaction_status.toLowerCase() !== status) {
            return false;
        }

        if (search) {
            const haystack = `${item.transaction_number} ${item.customer_name} ${item.payment_method} ${item.transaction_status} ${item.org_name}`.toLowerCase();
            if (!haystack.includes(search)) return false;
        }

        return true;
    });

    const totalCount = filtered.length;
    const completedCount = filtered.filter(item => item.transaction_status.toLowerCase() === "completed").length;
    const totalValue = filtered.reduce((sum, item) => sum + (Number(item.total_amount) || 0), 0);

    setTransactionStatCounts(totalCount, completedCount, totalValue);

    if (window.lucide) {
        window.lucide.createIcons();
    }
}

await loadTransactionCache();

const countTextEl = document.getElementById("moduleCountText");
if (countTextEl) {
    const observer = new MutationObserver(() => {
        syncTransactionSummaryCards();
    });
    observer.observe(countTextEl, { childList: true, characterData: true, subtree: true });
}

document.addEventListener("change", event => {
    if (event.target?.matches("select")) {
        syncTransactionSummaryCards();
    }
});

document.addEventListener("input", event => {
    if (event.target?.matches('input[type="search"], input[placeholder*="Search" i]')) {
        syncTransactionSummaryCards();
    }
});

await initializeModule({
    table: "sales",
    childTables: ["sales", "sales_orders", "orders", "sales_history_view", "transactions"],
    normalizeChild: row => {
        const customerName = resolveCustomerName(row);
        const saleDate = resolveTransactionDate(row);
        const amount = resolveTransactionAmount(row);
        const status = resolveTransactionStatus(row);
        const paymentMethod = resolvePaymentMethod(row);

        return {
            ...row,
            sale_id: row.sale_id || row.order_id || row.id,
            transaction_number: resolveTransactionRef(row),
            customer_name: customerName,
            total_amount: amount,
            payment_method: paymentMethod,
            transaction_status: status,
            status,
            sale_date: saleDate,
            created_at: saleDate
        };
    },
    title: "Transactions",
    description: "Review sales transactions, payment methods, customers, and status.",
    recordLabel: "transactions",
    singular: "Transaction",
    usesOrganizations: true,
    statusFilter: true,
    statusOptions: ["Pending", "Processing", "Completed", "Cancelled", "Refunded"],
    activeStatus: "Completed",
    inactiveStatus: "Cancelled",
    exportable: true,
    dateRange: true,
    dateRangeField: "sale_date",
    orderBy: "sale_date",
    filters: [{ key: "payment_method", label: "Payment Method" }],
    relations: {
        customer_id: { table: "customers", label: "first_name" }
    },
    searchFields: ["transaction_number", "customer_name", "transaction_status", "payment_method", "payment_status"],
    moneyFields: ["total_amount"],
    dateFields: ["sale_date", "created_at"],
    metrics: [
        { label: "Total Transactions", kind: "count" },
        { label: "Completed", kind: "status", key: "transaction_status", value: "completed" },
        { label: "Transaction Value", kind: "sum", key: "total_amount", money: true }
    ],
    statusForRow: record => record.transaction_status || record.payment_status || "Completed",
    columns: [
        { key: "transaction_number", label: "Transaction" },
        {
            key: "customer_name",
            label: "Customer",
            render: (record, { lookupValue }) => resolveCustomerName(record, lookupValue)
        },
        { key: "org_id", label: "Organization" },
        { key: "total_amount", label: "Amount" },
        { key: "payment_method", label: "Payment" },
        { key: "transaction_status", label: "Status" },
        {
            key: "sale_date",
            label: "Date",
            render: record => formatDate(record.sale_date || record.created_at)
        }
    ],
    detailFields: [
        { key: "transaction_number", label: "Transaction" },
        {
            key: "customer_name",
            label: "Customer",
            render: (record, { lookupValue }) => resolveCustomerName(record, lookupValue)
        },
        { key: "org_id", label: "Organization" },
        { key: "total_amount", label: "Total Amount" },
        { key: "payment_method", label: "Payment Method" },
        { key: "payment_status", label: "Payment Status" },
        { key: "transaction_status", label: "Transaction Status" },
        {
            key: "sale_date",
            label: "Date",
            render: record => formatDateTime(record.sale_date || record.created_at)
        }
    ],
    fields: [],
    addable: false,
    editable: false,
    onView: async transaction => {
        if (transaction.org_code) {
            const matchedItems = getPurchasedItemsForChildTx(transaction);
            const entries = matchedItems.map(item =>
                `<li><strong>${escapeHTML(item.title)}</strong> · ${escapeHTML(String(item.qty))} × ${escapeHTML(money(item.unitPrice))} = <strong>${escapeHTML(money(item.lineTotal))}</strong></li>`
            ).join("");
            return `<div class="module-detail-extra"><h3>Products Purchased${matchedItems.length ? ` (${matchedItems.length})` : ""}</h3>${entries ? `<ul>${entries}</ul>` : "<p>No product line items recorded.</p>"}</div>`;
        }

        const targetSaleId = transaction.sale_id || transaction.id;
        const { data, error } = await supabase
            .from("sale_items")
            .select("quantity,unit_price,subtotal,products(product_name)")
            .eq("sale_id", targetSaleId);
        if (error) throw new Error(`Unable to load purchased products: ${error.message}`);
        const entries = (data || []).map(item =>
            `<li><strong>${escapeHTML(item.products?.product_name || "Product")}</strong> · ${escapeHTML(String(item.quantity))} × ${escapeHTML(money(item.unit_price))} = <strong>${escapeHTML(money(item.subtotal))}</strong></li>`
        ).join("");
        return `<div class="module-detail-extra"><h3>Products Purchased${data?.length ? ` (${data.length})` : ""}</h3>${entries ? `<ul>${entries}</ul>` : "<p>No product line items recorded.</p>"}</div>`;
    }
});

syncTransactionSummaryCards();