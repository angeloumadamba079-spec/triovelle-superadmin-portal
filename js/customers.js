import { supabase } from "./supabase.js";
import { escapeHTML, initializeModule } from "./module-core.js";
import { fetchAllChildRecords } from "./child-clients.js";

const money = amount => `₱${Number(amount || 0).toLocaleString("en-PH", { minimumFractionDigits: 2 })}`;
const date = value => {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? "—" : parsed.toLocaleDateString();
};

const childSalesCache = await fetchAllChildRecords(["sales_orders", "orders"], "*");

const childTxCountMap = new Map();
for (const sale of childSalesCache) {
    const custId = sale.customer_id ?? sale.user_id;
    if (sale.org_code && custId !== undefined && custId !== null) {
        const key = `${sale.org_code}:${String(custId)}`;
        childTxCountMap.set(key, (childTxCountMap.get(key) || 0) + 1);
    }
}

function getCustomerTxCount(record) {
    if (record.org_code) {
        const custId = record.customer_id ?? record.id;
        return childTxCountMap.get(`${record.org_code}:${String(custId)}`) || 0;
    }
    return Number(record.sales?.[0]?.count) || 0;
}

function setCustomerStatCounts(totalCustomers = 0, activeCustomers = 0, totalTransactions = 0) {
    const elTotal = document.getElementById("totalCustomersCount");
    const elActive = document.getElementById("activeCustomersCount");
    const elTx = document.getElementById("customerTransactionsCount");

    if (elTotal) elTotal.textContent = String(totalCustomers);
    if (elActive) elActive.textContent = String(activeCustomers);
    if (elTx) elTx.textContent = String(totalTransactions);
}

let isSyncingCustomerCards = false;
async function syncCustomerSummaryCards() {
    if (!document.getElementById("totalCustomersCount") || isSyncingCustomerCards) return;
    isSyncingCustomerCards = true;

    try {
        const [{ data: mainCustomers, error }, childCustomers] = await Promise.all([
            supabase.from("customers").select("customer_id, sales(count)"),
            fetchAllChildRecords(["customers", "customer"], "*")
        ]);

        if (error && (!Array.isArray(childCustomers) || childCustomers.length === 0)) return;

        const mainList = mainCustomers || [];
        const childList = childCustomers || [];

        const mainWithTx = mainList.filter(c => Number(c.sales?.[0]?.count) > 0).length;
        const mainTxSum = mainList.reduce((sum, c) => sum + (Number(c.sales?.[0]?.count) || 0), 0);

        const childWithTx = childList.filter(c => {
            const custId = c.customer_id ?? c.id;
            return (childTxCountMap.get(`${c.org_code}:${String(custId)}`) || 0) > 0;
        }).length;

        const totalCustomers = mainList.length + childList.length;
        const activeCustomers = mainWithTx + childWithTx;
        const totalTransactions = mainTxSum + childSalesCache.length;

        setCustomerStatCounts(totalCustomers, activeCustomers, totalTransactions);

        if (window.lucide) {
            window.lucide.createIcons();
        }
    } finally {
        isSyncingCustomerCards = false;
    }
}

const countTextEl = document.getElementById("moduleCountText");
if (countTextEl) {
    const observer = new MutationObserver(() => {
        syncCustomerSummaryCards();
    });
    observer.observe(countTextEl, { childList: true, characterData: true, subtree: true });
}

await initializeModule({
    table: "customers",
    childTables: ["customers", "customer"],
    normalizeChild: row => {
        const customerId = row.customer_id || row.id;
        const txCount = childTxCountMap.get(`${row.org_code}:${String(customerId)}`) || 0;
        return {
            ...row,
            customer_id: customerId,
            first_name: row.first_name || row.customer_name || row.full_name || row.name || "Customer",
            last_name: row.last_name || "",
            email: row.email || row.email_address || "—",
            contact_no: row.contact_no || row.contact_number || row.phone || row.phone_number || row.mobile || "—",
            sales: [{ count: txCount }]
        };
    },
    select: "*, sales(count)",
    title: "Customers",
    description: "Review customer relationships and transaction history by organization.",
    recordLabel: "customers",
    singular: "Customer",
    directoryTitle: "Customer Directory",
    panelDescription: "Customer contact records and lifetime transaction counts.",
    usesOrganizations: true,
    searchFields: ["first_name", "last_name", "email", "contact_no"],
    metrics: [
        { label: "Total Customers", kind: "count" },
        { label: "Customers With Transactions", calculate: records => records.filter(record => getCustomerTxCount(record) > 0).length },
        { label: "Transactions", calculate: records => records.reduce((sum, record) => sum + getCustomerTxCount(record), 0) }
    ],
    columns: [
        { key: "full_name", label: "Customer", render: record => `${record.first_name || ""} ${record.last_name || ""}`.trim() || "—" },
        { key: "email", label: "Email" },
        { key: "contact_no", label: "Phone" },
        { key: "org_id", label: "Organization" },
        { key: "transaction_count", label: "Transactions", render: record => getCustomerTxCount(record) }
    ],
    detailFields: [
        { key: "full_name", label: "Customer Name", render: record => `${record.first_name || ""} ${record.last_name || ""}`.trim() || "—" },
        { key: "org_id", label: "Organization" },
        { key: "email", label: "Email" },
        { key: "contact_no", label: "Phone" },
        { key: "address", label: "Address", full: true },
        { key: "transaction_count", label: "Total Transactions", render: record => getCustomerTxCount(record) }
    ],
    fields: [],
    addable: false,
    editable: false,
    onView: async customer => {
        if (customer.org_code) {
            const matchedSales = childSalesCache
                .filter(s => s.org_code === customer.org_code && String(s.customer_id ?? s.user_id) === String(customer.customer_id))
                .sort((a, b) => new Date(b.created_at || b.order_date || 0) - new Date(a.created_at || a.order_date || 0))
                .slice(0, 20);

            const entries = matchedSales.map(sale => {
                const ref = sale.transaction_number || (sale.order_id ? `ORD-${sale.order_id}` : sale.id || "TX");
                const txDate = sale.created_at || sale.order_date;
                const amount = sale.total_amount ?? sale.sales_amount ?? sale.subtotal ?? 0;
                const status = sale.transaction_status || sale.order_status || "Completed";
                return `<li>${escapeHTML(ref)} · ${escapeHTML(date(txDate))} · ${escapeHTML(money(amount))} · ${escapeHTML(status)}</li>`;
            }).join("");
            return `<div class="module-detail-extra"><h3>Recent Transaction History</h3>${entries ? `<ul>${entries}</ul>` : "<p>No transactions recorded.</p>"}</div>`;
        }

        const { data, error } = await supabase.from("sales")
            .select("transaction_number,total_amount,transaction_status,created_at")
            .eq("customer_id", customer.customer_id)
            .order("created_at", { ascending: false })
            .limit(20);
        if (error) throw new Error(`Unable to load transaction history: ${error.message}`);
        const entries = (data || []).map(sale =>
            `<li>${escapeHTML(sale.transaction_number)} · ${escapeHTML(date(sale.created_at))} · ${escapeHTML(money(sale.total_amount))} · ${escapeHTML(sale.transaction_status)}</li>`
        ).join("");
        return `<div class="module-detail-extra"><h3>Recent Transaction History</h3>${entries ? `<ul>${entries}</ul>` : "<p>No transactions recorded.</p>"}</div>`;
    }
});

await syncCustomerSummaryCards();