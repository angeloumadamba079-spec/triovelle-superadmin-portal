import { supabase } from "./supabase.js";
import { escapeHTML } from "./module-core.js";
import { childCompanies, fetchAllChildRecords, subscribeToChildUpdates } from "./child-clients.js";

const money = amount => `₱${Number(amount || 0).toLocaleString("en-PH", { minimumFractionDigits: 2 })}`;
const compactMoney = amount => {
    const val = Number(amount || 0);
    if (val >= 1_000_000) return `₱${(val / 1_000_000).toFixed(2)}M`;
    if (val >= 1_000) return `₱${(val / 1_000).toFixed(1)}k`;
    return `₱${val.toLocaleString("en-PH", { maximumFractionDigits: 0 })}`;
};

const connectionStatus = document.getElementById("dashboardConnectionStatus");
const dataMessage = document.getElementById("dashboardDataMessage");
const orgFilterSelect = document.getElementById("organizationFilter");
const dateFilterSelect = document.getElementById("dateFilter");
const customDateGroup = document.getElementById("customDateGroup");
const customStartDate = document.getElementById("customStartDate");
const customEndDate = document.getElementById("customEndDate");

const BRAND_STYLES = {
    GBC: { stroke: "#e92b57", fill: "#e92b57", className: "glowelle-bar", offsetY: -2 },
    SSF: { stroke: "#d96b43", fill: "#d96b43", className: "sariwa-bar", offsetY: 2 },
    KBT: { stroke: "#6f8a3d", fill: "#6f8a3d", className: "kanto-bar", offsetY: 0 },
    DEFAULT: { stroke: "#6f8a3d", fill: "#6f8a3d", className: "default-bar", offsetY: 0 }
};

function getOrgBrandStyle(org, fallbackIdx = 0) {
    const code = String(org?.org_code || "").toUpperCase();
    const name = String(org?.org_name || "").toLowerCase();
    const idStr = String(org?.org_id || "").toUpperCase();

    if (code === "GBC" || idStr === "GBC" || name.includes("glowelle")) {
        return BRAND_STYLES.GBC;
    }
    if (code === "SSF" || idStr === "SSF" || name.includes("sariwa")) {
        return BRAND_STYLES.SSF;
    }
    if (code === "KBT" || idStr === "KBT" || name.includes("kanto") || name.includes("bite")) {
        return BRAND_STYLES.KBT;
    }

    const ordered = [BRAND_STYLES.GBC, BRAND_STYLES.SSF, BRAND_STYLES.KBT];
    return ordered[fallbackIdx % ordered.length] || BRAND_STYLES.DEFAULT;
}

let allOrganizations = [];
let liveSalesChannel = null;

function resolveUserDisplayName(session) {
    const user = session?.user;
    if (!user) return "Super Admin";
    const meta = user.user_metadata || {};
    const combined = `${meta.first_name || ""} ${meta.last_name || ""}`.trim();
    return (
        meta.full_name ||
        meta.display_name ||
        meta.name ||
        combined ||
        meta.user_name ||
        (user.email ? user.email.split("@")[0] : "") ||
        "Super Admin"
    ).trim();
}

function renderTopbarUserProfile(fullName = "Super Admin", roleLabel = "Super Admin") {
    const cleanName = String(fullName || "Super Admin").trim();
    const parts = cleanName.split(/\s+/).filter(Boolean);
    const initials = parts.length >= 2
        ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
        : cleanName.slice(0, 2).toUpperCase();

    const userBox = document.querySelector(".topbar .admin-profile, .org-topbar .org-user");
    if (userBox) {
        const avatarEl = userBox.querySelector(".profile-avatar, .org-avatar");
        const nameEl = userBox.querySelector("strong");
        const roleEl = userBox.querySelector("small");

        if (avatarEl) avatarEl.textContent = initials || "SA";
        if (nameEl) nameEl.textContent = cleanName;
        if (roleEl) roleEl.textContent = roleLabel;
    }

    const welcomeHeading = document.querySelector(".welcome-section h1");
    if (welcomeHeading) {
        welcomeHeading.textContent = `Welcome, ${cleanName}`;
    }
}

function getOrganizationIconName(orgName = "") {
    const name = String(orgName).toLowerCase();
    if (name.includes("glowelle") || name.includes("beauty")) return "sparkles";
    if (name.includes("sariwa") || name.includes("seafood")) return "fish";
    if (name.includes("kanto") || name.includes("bite") || name.includes("food")) return "utensils";
    return "building-2";
}

function showDataMessage(text, type = "error") {
    if (!dataMessage) return;
    dataMessage.hidden = false;
    dataMessage.className = `dashboard-data-message ${type}`;
    dataMessage.textContent = text;
}

function clearDataMessage() {
    if (!dataMessage) return;
    dataMessage.hidden = true;
    dataMessage.className = "dashboard-data-message";
    dataMessage.textContent = "";
}

function toggleCustomDateInputs() {
    if (!dateFilterSelect || !customDateGroup) return;
    const isCustom = dateFilterSelect.value === "custom";
    customDateGroup.style.display = isCustom ? "inline-flex" : "none";
}

function toDateId(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return Number(`${y}${m}${d}`);
}

function normalizeRowDateId(row) {
    if (row?.date_id) return Number(row.date_id);
    const rawDate = row?.created_at || row?.full_date || row?.sale_date || row?.transaction_date || row?.order_date;
    if (!rawDate) return 0;
    const parsed = new Date(rawDate);
    if (Number.isNaN(parsed.getTime())) return 0;
    return toDateId(parsed);
}

function getDateRangeBounds() {
    const mode = dateFilterSelect ? dateFilterSelect.value : "this_month";
    const now = new Date();
    let start;
    let end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    if (mode === "all_time") {
        return null;
    } else if (mode === "today") {
        start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    } else if (mode === "this_week") {
        const day = now.getDay();
        const diffToMonday = day === 0 ? 6 : day - 1;
        start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMonday, 0, 0, 0, 0);
    } else if (mode === "last_month") {
        start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
        end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    } else if (mode === "this_year") {
        start = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
    } else if (mode === "custom") {
        if (!customStartDate?.value || !customEndDate?.value) return null;
        start = new Date(`${customStartDate.value}T00:00:00`);
        end = new Date(`${customEndDate.value}T23:59:59.999`);
        if (start > end) return null;
    } else {
        start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    }

    return {
        start,
        end,
        startDateId: toDateId(start),
        endDateId: toDateId(end)
    };
}

function matchesDateFilter(row, dateBounds) {
    if (!dateBounds) return true;

    const rowDateId = normalizeRowDateId(row);
    if (!rowDateId) return true;

    return rowDateId >= dateBounds.startDateId && rowDateId <= dateBounds.endDateId;
}

function parseMonthKeyFromDateId(dateId) {
    const str = String(dateId || "");
    if (str.length >= 6) {
        const year = str.slice(0, 4);
        const month = str.slice(4, 6);
        const dateObj = new Date(Number(year), Number(month) - 1, 1);
        if (!Number.isNaN(dateObj.getTime())) {
            return {
                key: `${year}-${month}`,
                label: dateObj.toLocaleString("en-US", { month: "short" })
            };
        }
    }
    return null;
}

function normalizeChildSalesRow(row, organizations) {
    const code = String(row.org_code || "").toUpperCase();
    const matchedOrg = organizations.find(o =>
        String(o.org_code || "").toUpperCase() === code ||
        String(o.org_name || "").toLowerCase() === String(row.org_name || "").toLowerCase()
    );
    const resolvedOrgId = matchedOrg?.org_id || row.org_id || code;
    const dateId = normalizeRowDateId(row);
    const amount = Number(
        row.sales_amount ??
        row.total_amount ??
        row.grand_total ??
        row.net_amount ??
        row.amount ??
        row.total ??
        0
    );

    return {
        ...row,
        org_id: resolvedOrgId,
        date_id: dateId,
        sales_amount: Number.isFinite(amount) ? amount : 0,
        created_at: row.created_at || row.sale_date || row.transaction_date || row.order_date || row.full_date || null
    };
}

function normalizeChildProductRow(row, organizations) {
    const code = String(row.org_code || "").toUpperCase();
    const matchedOrg = organizations.find(o =>
        String(o.org_code || "").toUpperCase() === code ||
        String(o.org_name || "").toLowerCase() === String(row.org_name || "").toLowerCase()
    );
    return {
        ...row,
        org_id: matchedOrg?.org_id || row.org_id || code
    };
}

function normalizeChildInventoryRow(row, organizations) {
    const code = String(row.org_code || "").toUpperCase();
    const matchedOrg = organizations.find(o =>
        String(o.org_code || "").toUpperCase() === code ||
        String(o.org_name || "").toLowerCase() === String(row.org_name || "").toLowerCase()
    );
    const stockQty = Number(
        row.available_quantity ??
        row.quantity_available ??
        row.quantity_on_hand ??
        row.current_stock ??
        row.stock_on_hand ??
        row.stock_quantity ??
        row.quantity ??
        row.qty ??
        row.on_hand ??
        row.stock ??
        0
    );
    const reorderLvl = Number(
        row.minimum_stock ??
        row.low_stock_level ??
        row.reorder_level ??
        row.low_stock_threshold ??
        row.min_stock ??
        row.reorder_point ??
        5
    );
    return {
        ...row,
        org_id: matchedOrg?.org_id || row.org_id || code,
        stock_quantity: Number.isFinite(stockQty) ? stockQty : 0,
        reorder_level: Number.isFinite(reorderLvl) ? reorderLvl : 0
    };
}

function renderSalesTrendChart(organizations, liveRows, factSalesRows) {
    const legendEl = document.getElementById("salesTrendLegend");
    const chartEl = document.getElementById("salesTrendChart");
    const monthsEl = document.getElementById("salesTrendMonths");

    if (!chartEl) return;

    const activeOrgs = organizations.slice(0, 3);
    if (legendEl) {
        if (!activeOrgs.length) {
            legendEl.innerHTML = `<span>Sales totals from Supabase</span>`;
        } else {
            legendEl.innerHTML = activeOrgs
                .map((org, idx) => {
                    const palette = getOrgBrandStyle(org, idx);
                    return `<span style="display:inline-flex;align-items:center;gap:5px;color:${palette.stroke};font-weight:600;">
                        <span style="width:7px;height:7px;border-radius:50%;background:${palette.fill};display:inline-block;"></span>
                        ${escapeHTML(org.org_name)}
                    </span>`;
                })
                .join("");
        }
    }

    const now = new Date();
    const defaultMonths = [];
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, "0");
        defaultMonths.push({
            key: `${y}-${m}`,
            label: d.toLocaleString("en-US", { month: "short" })
        });
    }

    const monthMap = new Map(defaultMonths.map(m => [m.key, m.label]));
    const seriesByOrg = new Map(activeOrgs.map(o => [String(o.org_id), new Map()]));

    const resolveChartOrgKey = (row) => {
        const directId = String(row?.org_id || "");
        if (seriesByOrg.has(directId)) return directId;

        const code = String(row?.org_code || "").toUpperCase();
        const name = String(row?.org_name || "").toLowerCase();

        const matched = activeOrgs.find(o => {
            const oCode = String(o.org_code || "").toUpperCase();
            const oName = String(o.org_name || "").toLowerCase();
            if (code && oCode === code) return true;
            if (code === "SSF" && oName.includes("sariwa")) return true;
            if (code === "GBC" && oName.includes("glowelle")) return true;
            if (code === "KBT" && (oName.includes("kanto") || oName.includes("bite"))) return true;
            if (name && (oName === name || oName.includes(name) || name.includes(oName))) return true;
            return false;
        });

        return matched ? String(matched.org_id) : "";
    };

    const addAmount = (row, amount) => {
        const orgKey = resolveChartOrgKey(row);
        const dateId = normalizeRowDateId(row);
        const mInfo = parseMonthKeyFromDateId(dateId);
        if (!mInfo || !orgKey || !seriesByOrg.has(orgKey)) return;
        monthMap.set(mInfo.key, mInfo.label);
        const orgMonths = seriesByOrg.get(orgKey);
        orgMonths.set(mInfo.key, (orgMonths.get(mInfo.key) || 0) + Number(amount || 0));
    };

    if (Array.isArray(factSalesRows) && factSalesRows.length > 0) {
        factSalesRows.forEach(s => addAmount(s, s.sales_amount));
    } else {
        (liveRows || []).forEach(r => addAmount(r, r.total_revenue));
    }

    const orderedMonthKeys = Array.from(monthMap.keys()).sort();
    const displayMonthKeys = orderedMonthKeys.slice(-6);
    const displayLabels = displayMonthKeys.map(k => monthMap.get(k));

    if (monthsEl) {
        monthsEl.innerHTML = displayLabels.map(lbl => `<span>${escapeHTML(lbl)}</span>`).join("");
    }

    const allValues = [];
    activeOrgs.forEach(org => {
        const orgMonths = seriesByOrg.get(String(org.org_id));
        displayMonthKeys.forEach(k => allValues.push(Number(orgMonths?.get(k) || 0)));
    });

    const maxVal = Math.max(0, ...allValues);
    const hasAnySales = maxVal > 0;

    const width = 520;
    const height = 165;
    const padLeft = 18;
    const padRight = 18;
    const padTop = 16;
    const padBottom = 16;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const linesSvg = activeOrgs
        .map((org, orgIdx) => {
            const palette = getOrgBrandStyle(org, orgIdx);
            const orgMonths = seriesByOrg.get(String(org.org_id));
            const points = displayMonthKeys.map((k, idx) => {
                const rawVal = Number(orgMonths?.get(k) || 0);
                const x = displayMonthKeys.length === 1
                    ? padLeft + plotW / 2
                    : padLeft + (idx / (displayMonthKeys.length - 1)) * plotW;
                const baseY = hasAnySales
                    ? padTop + plotH - (rawVal / maxVal) * plotH
                    : padTop + plotH - ((orgIdx + 1) * 14);
                const y = baseY + (hasAnySales ? (palette.offsetY || 0) : 0);
                return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), rawVal };
            });

            const polylinePoints = points.map(p => `${p.x},${p.y}`).join(" ");
            const dotsSvg = hasAnySales
                ? points
                    .map(p => `<circle cx="${p.x}" cy="${p.y}" r="3.5" fill="${palette.fill}" />`)
                    .join("")
                : "";

            return `
                <polyline
                    fill="none"
                    stroke="${palette.stroke}"
                    stroke-width="2.2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-dasharray="${hasAnySales ? "" : "4 4"}"
                    opacity="${hasAnySales ? "0.92" : "0.45"}"
                    points="${polylinePoints}"
                />
                ${dotsSvg}
            `;
        })
        .join("");

    chartEl.innerHTML = `
        <svg viewBox="0 0 ${width} ${height}" width="100%" height="100%" style="display:block;overflow:visible;" aria-label="Sales Performance Trend">
            ${linesSvg}
        </svg>
    `;
}

function renderOrganizationComparisonAndCards(organizations, liveRows, factSalesRows, productsData) {
    const barsEl = document.getElementById("organizationSalesBars");
    const perfGridEl = document.getElementById("organizationPerformanceGrid");

    const revenueByOrg = new Map();
    const txByOrg = new Map();
    const prodCountByOrg = new Map();

    organizations.forEach(org => {
        const id = String(org.org_id);
        revenueByOrg.set(id, 0);
        txByOrg.set(id, 0);
        prodCountByOrg.set(id, 0);
    });

    (productsData || []).forEach(p => {
        const id = String(p.org_id || "");
        if (prodCountByOrg.has(id)) {
            prodCountByOrg.set(id, prodCountByOrg.get(id) + 1);
        }
    });

    if (Array.isArray(factSalesRows) && factSalesRows.length > 0) {
        factSalesRows.forEach(s => {
            const id = String(s.org_id || "");
            if (revenueByOrg.has(id)) {
                revenueByOrg.set(id, revenueByOrg.get(id) + Number(s.sales_amount || 0));
                txByOrg.set(id, txByOrg.get(id) + 1);
            }
        });
    } else {
        (liveRows || []).forEach(r => {
            const id = String(r.org_id || "");
            if (revenueByOrg.has(id)) {
                revenueByOrg.set(id, revenueByOrg.get(id) + Number(r.total_revenue || 0));
                txByOrg.set(id, txByOrg.get(id) + Number(r.total_transactions || 0));
            }
        });
    }

    const maxRev = Math.max(0, ...Array.from(revenueByOrg.values()));

    if (barsEl) {
        if (!organizations.length) {
            barsEl.innerHTML = `<p class="empty">No organizations available.</p>`;
        } else {
            barsEl.innerHTML = organizations
                .map((org, idx) => {
                    const id = String(org.org_id);
                    const palette = getOrgBrandStyle(org, idx);
                    const rev = revenueByOrg.get(id) || 0;
                    const heightPct = maxRev > 0 ? Math.max(8, Math.round((rev / maxRev) * 78)) : 12;
                    const shortName = org.org_name.replace(/\s+(Beauty & Care|Seafoods)$/i, "");

                    return `
                        <div class="org-bar-item">
                            <strong>${escapeHTML(compactMoney(rev))}</strong>
                            <div class="org-bar" style="height:${heightPct}%;background:${palette.fill};opacity:${maxRev > 0 ? "1" : "0.35"};"></div>
                            <small>${escapeHTML(shortName)}</small>
                        </div>
                    `;
                })
                .join("");
        }
    }

    if (perfGridEl) {
        if (!organizations.length) {
            perfGridEl.innerHTML = `<p class="empty">No organization performance records.</p>`;
        } else {
            perfGridEl.innerHTML = organizations
                .map(org => {
                    const id = String(org.org_id);
                    const rev = revenueByOrg.get(id) || 0;
                    const tx = txByOrg.get(id) || 0;
                    const prods = prodCountByOrg.get(id) || 0;
                    const isActive = (org.status || "active").toLowerCase() !== "inactive";
                    const iconName = getOrganizationIconName(org.org_name);

                    return `
                        <div class="organization-card">
                            <span class="org-code" aria-hidden="true" style="display:inline-flex;align-items:center;justify-content:center;"><i data-lucide="${iconName}" style="width:16px;height:16px;"></i></span>
                            <span class="status ${isActive ? "" : "inactive"}">${escapeHTML(isActive ? "Active" : "Inactive")}</span>
                            <h4>${escapeHTML(org.org_name)}</h4>
                            <small>${escapeHTML(String(tx))} transactions · ${escapeHTML(String(prods))} products</small>
                            <div class="org-revenue">
                                <strong>${escapeHTML(money(rev))}</strong>
                                <small>Live view</small>
                            </div>
                        </div>
                    `;
                })
                .join("");

            if (window.lucide) window.lucide.createIcons();
        }
    }
}

async function loadOrganizations() {
    const { data: dwOrgs, error: dwOrgsError } = await supabase
        .from("dw_dim_organization")
        .select("org_id, org_name, business_type_id, status");

    const sourceOrgs = (!dwOrgsError && Array.isArray(dwOrgs) && dwOrgs.length > 0)
        ? dwOrgs
        : (await supabase.from("organizations").select("*")).data || [];

    const seen = new Set();
    const deduped = sourceOrgs.filter(org => {
        const nameKey = String(org.org_name || "").trim().toLowerCase();
        const idKey = String(org.org_id || "").trim().toLowerCase();
        const dedupeKey = nameKey || idKey;
        if (!dedupeKey || seen.has(dedupeKey)) return false;
        seen.add(dedupeKey);
        return true;
    });

    childCompanies.forEach(cfg => {
        const exists = deduped.some(o =>
            String(o.org_name || "").trim().toLowerCase() === cfg.name.toLowerCase()
        );
        if (!exists) {
            deduped.push({
                org_id: cfg.code,
                org_code: cfg.code,
                org_name: cfg.name,
                status: cfg.enabled ? "active" : "pending"
            });
        }
    });

    return deduped;
}

function matchesSelectedOrg(rowOrgId, selectedOrgId, organizations) {
    if (selectedOrgId === "all") return true;
    if (String(rowOrgId) === String(selectedOrgId)) return true;

    const selectedOrg = organizations.find(o => String(o.org_id) === String(selectedOrgId));
    if (!selectedOrg) return false;

    const selectedCode = String(selectedOrg.org_code || "").toUpperCase();
    const selectedName = String(selectedOrg.org_name || "").toLowerCase();
    const rowStr = String(rowOrgId || "").toUpperCase();

    if (selectedCode && rowStr === selectedCode) return true;
    if (selectedName.includes("glowelle") && rowStr === "GBC") return true;
    if (selectedName.includes("sariwa") && rowStr === "SSF") return true;
    if (selectedName.includes("kanto") && rowStr === "KBT") return true;

    return false;
}

async function loadDashboard() {
    clearDataMessage();
    if (connectionStatus) connectionStatus.textContent = "Connecting to Supabase...";

    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !session) {
        window.location.replace("index.html");
        return;
    }

    renderTopbarUserProfile(resolveUserDisplayName(session), "Super Admin");

    try {
        allOrganizations = await loadOrganizations();
    } catch (err) {
        showDataMessage(`Unable to load organizations: ${err.message}`);
        if (connectionStatus) connectionStatus.textContent = "Database connection error";
        return;
    }

    if (orgFilterSelect && orgFilterSelect.options.length <= 1) {
        allOrganizations.forEach(org => {
            const opt = document.createElement("option");
            opt.value = org.org_id;
            opt.textContent = org.org_name;
            orgFilterSelect.appendChild(opt);
        });
    }

    const selectedOrgId = orgFilterSelect ? orgFilterSelect.value : "all";
    const dateBounds = getDateRangeBounds();

    let liveViewQuery = supabase
        .from("v_superadmin_sales_live")
        .select("org_id, org_name, date_id, full_date, total_transactions, total_units_sold, total_revenue");

    if (selectedOrgId !== "all") {
        liveViewQuery = liveViewQuery.eq("org_id", selectedOrgId);
    }

    const { data: rawLiveRows, error: liveViewError } = await liveViewQuery;
    if (liveViewError) {
        showDataMessage(`Unable to load live sales view: ${liveViewError.message}`);
    }

    const filteredLiveRows = (rawLiveRows || []).filter(row => matchesDateFilter(row, dateBounds));

    let factSalesQuery = supabase
        .from("dw_fact_sales")
        .select("sales_fact_id, org_id, date_id, product_id, customer_id, source_sale_id, quantity_sold, unit_price, sales_amount, created_at");

    if (selectedOrgId !== "all") {
        factSalesQuery = factSalesQuery.eq("org_id", selectedOrgId);
    }
    if (dateBounds) {
        factSalesQuery = factSalesQuery
            .gte("date_id", dateBounds.startDateId)
            .lte("date_id", dateBounds.endDateId);
    }

    const childDiagnostics = [];

    const [{ data: mainFactSalesRows, error: factSalesError }, rawChildSalesRows] = await Promise.all([
        factSalesQuery,
        fetchAllChildRecords(["sales", "sales_orders", "transactions", "orders"], "*", childDiagnostics)
    ]);

    if (factSalesError) {
        console.warn("dw_fact_sales note:", factSalesError.message);
    }

    const normalizedChildSales = (rawChildSalesRows || [])
        .map(r => normalizeChildSalesRow(r, allOrganizations))
        .filter(r => matchesSelectedOrg(r.org_id, selectedOrgId, allOrganizations))
        .filter(r => matchesDateFilter(r, dateBounds));

    const factSalesRows = [...(mainFactSalesRows || []), ...normalizedChildSales];

    let prodQuery = supabase.from("dw_dim_product").select("product_id, org_id, status");
    if (selectedOrgId !== "all") prodQuery = prodQuery.eq("org_id", selectedOrgId);

    let invQuery = supabase.from("dw_fact_inventory").select("stock_quantity, reorder_level, org_id");
    if (selectedOrgId !== "all") invQuery = invQuery.eq("org_id", selectedOrgId);

    const [
        { data: mainProductsData },
        rawChildProductsData,
        { data: mainInventoryData },
        rawChildInventoryData,
        { data: mainLogsData },
        rawChildLogsData
    ] = await Promise.all([
        prodQuery,
        fetchAllChildRecords(["products", "product"], "*", childDiagnostics),
        invQuery,
        fetchAllChildRecords(["inventory", "inventory_items", "stock"], "*", childDiagnostics),
        supabase
            .from("activity_logs")
            .select("action, details, logged_at, module")
            .order("logged_at", { ascending: false })
            .limit(5),
        fetchAllChildRecords(["activity_logs", "audit_logs"], "*", childDiagnostics)
    ]);

    const childErrors = childDiagnostics.filter(d => d.status === "error" && !d.tableName.includes("activity_logs"));
    if (childErrors.length > 0) {
        const summary = childErrors
            .map(d => `${d.orgCode} (${d.tableName}): ${d.error}`)
            .join(" | ");
        showDataMessage(`Child DB query issues: ${summary}`, "error");
    }

    const logsData = [...(mainLogsData || []), ...(rawChildLogsData || [])]
        .filter(l => selectedOrgId === "all" || matchesSelectedOrg(l.org_id || l.org_code, selectedOrgId, allOrganizations))
        .sort((a, b) => new Date(b.logged_at || b.created_at || 0) - new Date(a.logged_at || a.created_at || 0))
        .slice(0, 5);

    const normalizedChildProducts = (rawChildProductsData || [])
        .map(p => normalizeChildProductRow(p, allOrganizations))
        .filter(p => matchesSelectedOrg(p.org_id, selectedOrgId, allOrganizations));

    const normalizedChildInventory = (rawChildInventoryData || [])
        .map(i => normalizeChildInventoryRow(i, allOrganizations))
        .filter(i => matchesSelectedOrg(i.org_id, selectedOrgId, allOrganizations));

    const productsData = [...(mainProductsData || []), ...normalizedChildProducts];
    const inventoryData = [...(mainInventoryData || []), ...normalizedChildInventory];

    const visibleOrganizations = selectedOrgId !== "all"
        ? allOrganizations.filter(o => String(o.org_id) === String(selectedOrgId))
        : allOrganizations;

    const totalOrgs = visibleOrganizations.length;

    const viewTransactions = filteredLiveRows.reduce((sum, r) => sum + Number(r.total_transactions || 0), 0);
    const viewUnitsSold = filteredLiveRows.reduce((sum, r) => sum + Number(r.total_units_sold || 0), 0);
    const viewRevenue = filteredLiveRows.reduce((sum, r) => sum + Number(r.total_revenue || 0), 0);

    const hasFactRows = Array.isArray(factSalesRows) && factSalesRows.length > 0;
    const totalSalesAmount = hasFactRows
        ? factSalesRows.reduce((sum, s) => sum + Number(s.sales_amount || 0), 0)
        : viewRevenue;
    const totalTransactions = hasFactRows ? factSalesRows.length : viewTransactions;
    const completedCount = hasFactRows ? factSalesRows.length : viewTransactions;

    const totalProductsCount = (productsData || []).length;
    const lowStockCount = (inventoryData || []).filter(
        i => Number(i.stock_quantity || 0) <= Number(i.reorder_level || 0)
    ).length;
    const totalStockUnits = (inventoryData || []).reduce((sum, i) => sum + Number(i.stock_quantity || 0), 0);
    const avgStockUnits = inventoryData && inventoryData.length
        ? Math.round(totalStockUnits / inventoryData.length)
        : 0;

    const orgCountEl = document.getElementById("dashboardOrgCount");
    const salesEl = document.getElementById("dashboardSales");
    const txCountEl = document.getElementById("dashboardTransactionCount");
    const prodCountEl = document.getElementById("dashboardProductCount");
    const lowStockEl = document.getElementById("dashboardLowStock");

    if (orgCountEl) orgCountEl.textContent = totalOrgs;
    if (salesEl) salesEl.textContent = money(totalSalesAmount);
    if (txCountEl) txCountEl.textContent = totalTransactions;
    if (prodCountEl) prodCountEl.textContent = totalProductsCount;
    if (lowStockEl) lowStockEl.textContent = lowStockCount;

    renderSalesTrendChart(visibleOrganizations, filteredLiveRows, factSalesRows);
    renderOrganizationComparisonAndCards(visibleOrganizations, filteredLiveRows, factSalesRows, productsData);

    const netSalesEl = document.getElementById("summaryNetSales");
    const avgTxEl = document.getElementById("summaryAverageTransaction");
    const completedTxEl = document.getElementById("summaryCompletedTransactions");
    const topOrgEl = document.getElementById("summaryTopOrganization");

    if (netSalesEl) netSalesEl.textContent = money(totalSalesAmount);
    if (avgTxEl) avgTxEl.textContent = completedCount ? money(totalSalesAmount / completedCount) : "₱0.00";
    if (completedTxEl) completedTxEl.textContent = completedCount;

    const salesByOrg = {};
    if (hasFactRows) {
        factSalesRows.forEach(s => {
            salesByOrg[s.org_id] = (salesByOrg[s.org_id] || 0) + Number(s.sales_amount || 0);
        });
    } else {
        filteredLiveRows.forEach(r => {
            salesByOrg[r.org_id] = (salesByOrg[r.org_id] || 0) + Number(r.total_revenue || 0);
        });
    }

    let topOrgName = "—";
    let maxSales = 0;
    Object.entries(salesByOrg).forEach(([orgId, val]) => {
        if (val > maxSales) {
            maxSales = val;
            const match = allOrganizations.find(o => String(o.org_id) === String(orgId));
            topOrgName = match ? match.org_name : orgId;
        }
    });
    if (topOrgEl) topOrgEl.textContent = maxSales > 0 ? topOrgName : "—";

    const recentTxTbody = document.getElementById("dashboardRecentTransactions");
    if (recentTxTbody) {
        if (hasFactRows) {
            const sortedSales = [...factSalesRows]
                .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
                .slice(0, 5);

            recentTxTbody.innerHTML = sortedSales.map(s => {
                const dateStr = s.created_at ? new Date(s.created_at).toLocaleDateString() : String(s.date_id || "—");
                const refLabel = s.transaction_number ||
                    s.reference_no ||
                    (s.order_id ? `ORD-${String(s.order_id).padStart(4, "0")}` : null) ||
                    s.source_sale_id ||
                    s.sale_id ||
                    `TX-${String(s.id ?? s.sales_fact_id ?? "").padStart(4, "0")}`;
                return `<tr>
                    <td><strong>${escapeHTML(refLabel)}</strong></td>
                    <td>${escapeHTML(dateStr)}</td>
                    <td>${escapeHTML(money(s.sales_amount))}</td>
                    <td><span class="status-badge status-active">${escapeHTML(s.transaction_status || s.order_status || s.status || "Completed")}</span></td>
                </tr>`;
            }).join("");
        } else {
            recentTxTbody.innerHTML = `<tr><td colspan="4" class="empty">No recent transactions recorded (${viewUnitsSold} units in live view).</td></tr>`;
        }
    }

    const recentActivitiesEl = document.getElementById("dashboardRecentActivities");
    if (recentActivitiesEl) {
        if (!logsData || !logsData.length) {
            recentActivitiesEl.innerHTML = `<p class="empty">No recent activity logs available.</p>`;
        } else {
            recentActivitiesEl.innerHTML = logsData.map(log => {
                const orgMatch = allOrganizations.find(o =>
                    String(o.org_id) === String(log.org_id) ||
                    String(o.org_code || "").toUpperCase() === String(log.org_code || "").toUpperCase()
                );
                const orgLabel = log.org_name || orgMatch?.org_name || "TRIOVELLE Super Admin";
                const actorLabel = log.actor_name || log.user_name || "System";
                const timeStr = (log.logged_at || log.created_at) ? new Date(log.logged_at || log.created_at).toLocaleString() : "";
                return `
                <div class="activity-item">
                    <div class="activity-icon"><i data-lucide="activity"></i></div>
                    <div class="activity-details">
                        <strong>${escapeHTML(log.action || "System Event")}</strong>
                        <p>${escapeHTML(orgLabel)} · ${escapeHTML(log.details || "Activity recorded")} (${escapeHTML(actorLabel)})</p>
                        <small>${escapeHTML(timeStr)}</small>
                    </div>
                </div>
            `;
            }).join("");
            if (window.lucide) window.lucide.createIcons();
        }
    }

    const invProdCount = document.getElementById("inventoryProductCount");
    const invAvailStock = document.getElementById("inventoryAvailableStock");
    const invLowStock = document.getElementById("inventoryLowStock");
    const invCircle = document.getElementById("inventoryStockCircle");
    const invInPctEl = document.getElementById("inventoryInStockPercent");
    const invLowPctEl = document.getElementById("inventoryLowStockPercent");
    const invOutPctEl = document.getElementById("inventoryOutOfStockPercent");

    const invTotal = (inventoryData || []).length;
    const outOfStockCount = (inventoryData || []).filter(i => Number(i.stock_quantity || 0) <= 0).length;
    const lowOnlyCount = (inventoryData || []).filter(i => {
        const qty = Number(i.stock_quantity || 0);
        const min = Number(i.reorder_level || 0);
        return qty > 0 && qty <= min;
    }).length;
    const inStockCount = Math.max(0, invTotal - lowOnlyCount - outOfStockCount);

    const inPct = invTotal ? Math.round((inStockCount / invTotal) * 100) : 0;
    const lowPct = invTotal ? Math.round((lowOnlyCount / invTotal) * 100) : 0;
    const outPct = invTotal ? Math.max(0, 100 - inPct - lowPct) : 0;

    if (invProdCount) invProdCount.textContent = totalProductsCount;
    if (invAvailStock) invAvailStock.textContent = totalStockUnits;
    if (invLowStock) invLowStock.textContent = lowStockCount;
    if (invInPctEl) invInPctEl.textContent = `${inPct}%`;
    if (invLowPctEl) invLowPctEl.textContent = `${lowPct}%`;
    if (invOutPctEl) invOutPctEl.textContent = `${outPct}%`;

    if (invCircle) {
        const r = 42;
        const c = 2 * Math.PI * r;
        const inLen = (inPct / 100) * c;
        const lowLen = (lowPct / 100) * c;
        const outLen = (outPct / 100) * c;
        invCircle.style.position = "relative";
        invCircle.style.border = "none";
        invCircle.innerHTML = `
            <svg viewBox="0 0 100 100" style="position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg);">
                <circle cx="50" cy="50" r="${r}" fill="none" stroke="#ece6df" stroke-width="10" />
                ${inLen > 0 ? `<circle cx="50" cy="50" r="${r}" fill="none" stroke="#4f7d3a" stroke-width="10" stroke-dasharray="${inLen} ${c}" stroke-dashoffset="0" />` : ""}
                ${lowLen > 0 ? `<circle cx="50" cy="50" r="${r}" fill="none" stroke="#d49b27" stroke-width="10" stroke-dasharray="${lowLen} ${c}" stroke-dashoffset="-${inLen}" />` : ""}
                ${outLen > 0 ? `<circle cx="50" cy="50" r="${r}" fill="none" stroke="#c94a38" stroke-width="10" stroke-dasharray="${outLen} ${c}" stroke-dashoffset="-${inLen + lowLen}" />` : ""}
            </svg>
            <strong style="position:relative;z-index:1;">${escapeHTML(String(avgStockUnits))}</strong>
            <small style="position:relative;z-index:1;">avg. units</small>
        `;
    }

    const enabledCount = childCompanies.filter(c => c.enabled).length;
    if (connectionStatus) {
        connectionStatus.textContent = enabledCount > 0
            ? `Live Supabase Connected (${enabledCount} child orgs)`
            : "Live Supabase Data Connected";
    }
}

function subscribeToLiveUpdates() {
    if (liveSalesChannel) return;

    liveSalesChannel = supabase
        .channel("superadmin-dw-fact-sales-live")
        .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "dw_fact_sales" },
            () => {
                loadDashboard();
            }
        )
        .subscribe();

    subscribeToChildUpdates(() => {
        loadDashboard();
    });
}

if (orgFilterSelect) {
    orgFilterSelect.addEventListener("change", loadDashboard);
}

if (dateFilterSelect) {
    toggleCustomDateInputs();
    dateFilterSelect.addEventListener("change", () => {
        toggleCustomDateInputs();
        if (dateFilterSelect.value !== "custom") {
            loadDashboard();
        }
    });
}

[customStartDate, customEndDate].forEach(input => {
    if (input) {
        input.addEventListener("change", () => {
            if (customStartDate.value && customEndDate.value) {
                loadDashboard();
            }
        });
    }
});

const { data: { session: initialSession } } = await supabase.auth.getSession();
if (initialSession) {
    renderTopbarUserProfile(resolveUserDisplayName(initialSession), "Super Admin");
}
subscribeToLiveUpdates();
await loadDashboard();