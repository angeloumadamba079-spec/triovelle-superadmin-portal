import { supabase } from "./supabase.js";
import { syncActiveUserProfile } from "./module-core.js";
import { childCompanies, fetchAllChildRecords } from "./child-clients.js";

// ==========================================
// HTML ELEMENTS (MATCHING organizations.html)
// ==========================================
const tableBody = document.getElementById("organizationTable");
const form = document.getElementById("organizationForm");
const searchInput = document.getElementById("searchOrg");
const statusFilter = document.getElementById("statusFilter");

let organizations = [];
let orgAdminById = new Map();

const STAT_ICON_MAP = {
    total: { icon: "building-2", modifierClass: "is-total" },
    "building-2": { icon: "building-2", modifierClass: "is-total" },
    active: { icon: "badge-check", modifierClass: "is-active" },
    "badge-check": { icon: "badge-check", modifierClass: "is-active" },
    inactive: { icon: "building", modifierClass: "is-inactive" },
    building: { icon: "building", modifierClass: "is-inactive" }
};

function refreshIcons() {
    if (window.lucide) {
        window.lucide.createIcons({
            attrs: { "stroke-width": 1.8 }
        });
    }
}

const fields = {
    org_name: "organizationName",
    business_type: "businessType",
    description: "description",
    status: "status"
};

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function showModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.classList.add("show");
}

function closeModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.classList.remove("show");
}

document.querySelectorAll("[data-close]").forEach(button => {
    button.addEventListener("click", () => {
        closeModal(button.dataset.close);
    });
});

document.querySelectorAll(".org-modal").forEach(modal => {
    modal.addEventListener("click", event => {
        if (event.target === modal) {
            closeModal(modal.id);
        }
    });
});

function showMessage(message, type = "success") {
    const box = document.getElementById("pageMessage");
    if (!box) return;

    box.textContent = message;
    box.className = `org-message ${type}`;

    window.setTimeout(() => {
        box.className = "org-message";
        box.textContent = "";
    }, 4500);
}

function formatDate(date) {
    if (!date) return "—";
    const parsed = new Date(date);
    if (Number.isNaN(parsed.getTime())) return "—";
    return parsed.toLocaleDateString("en-US", {
        month: "short",
        day: "2-digit",
        year: "numeric"
    });
}

function resolveOrgAdminLabel(org) {
    const mapped = orgAdminById.get(String(org.org_id || ""));
    if (mapped) return mapped;
    return "Unassigned";
}

// ==========================================
// CHECK LOGIN SESSION
// ==========================================
const {
    data: { session },
    error: sessionError
} = await supabase.auth.getSession();

if (sessionError || !session) {
    window.location.replace("index.html");
} else {
    await syncActiveUserProfile();
    refreshIcons();
    await loadOrganizations();
    subscribeToOrganizationChanges();
}

// ==========================================
// LOAD ORGANIZATIONS + ASSIGNED ADMINS
// ==========================================
async function loadOrganizations() {
    if (tableBody) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="6" class="org-empty">
                    Loading organizations...
                </td>
            </tr>
        `;
    }

    const [{ data, error }, { data: adminUsers }] = await Promise.all([
        supabase
            .from("organizations")
            .select("*")
            .order("created_at", { ascending: false }),
        supabase
            .from("users")
            .select("org_id, first_name, last_name, user_name, email, status")
    ]);

    orgAdminById = new Map();
    (adminUsers || []).forEach(u => {
        if (!u.org_id) return;
        if (String(u.status || "Active").toLowerCase() !== "active") return;
        const fullName = `${u.first_name || ""} ${u.last_name || ""}`.trim() || u.user_name || u.email || "Admin";
        const label = u.email ? `${fullName} (${u.email})` : fullName;
        if (!orgAdminById.has(String(u.org_id))) {
            orgAdminById.set(String(u.org_id), label);
        }
    });

    if (error) {
        if (tableBody) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="6" class="org-empty">
                        Unable to load organizations. ${escapeHTML(error.message)}
                    </td>
                </tr>
            `;
        }
        showMessage(error.message, "error");
        return;
    }

    const mainOrgs = data || [];
    const seenNames = new Set(
        mainOrgs.map(org => String(org.org_name || "").trim().toLowerCase()).filter(Boolean)
    );

    const mergedOrgs = [...mainOrgs];
    childCompanies.forEach(cfg => {
        const key = String(cfg.name || "").trim().toLowerCase();
        if (!key || seenNames.has(key)) return;
        seenNames.add(key);

        mergedOrgs.push({
            org_id: `child-${cfg.code}`,
            org_code: cfg.code,
            org_name: cfg.name,
            business_type: cfg.businessType || "Child Organization",
            description: cfg.enabled
                ? `Connected child Supabase (${cfg.code})`
                : `Pending child Supabase connection (${cfg.code})`,
            status: cfg.enabled ? "Active" : "Inactive",
            created_at: null,
            _isChildConnector: true
        });
    });

    organizations = mergedOrgs;
    updateStatistics();
    renderOrganizations();
}

// ==========================================
// UPDATE SUMMARY CARDS + ICONS
// ==========================================
function attachStatIcon(statEl, styleKey) {
    if (!statEl) return;
    const config = STAT_ICON_MAP[styleKey] || STAT_ICON_MAP.total;
    const card = statEl.closest(".org-stat, .org-stat-card, .stat-card, .summary-card") || statEl.parentElement;
    if (!card) return;

    let iconWrap = card.querySelector(".org-stat-icon");
    if (!iconWrap) {
        iconWrap = document.createElement("span");
        iconWrap.setAttribute("aria-hidden", "true");
        card.prepend(iconWrap);
    }

    iconWrap.className = `org-stat-icon ${config.modifierClass}`;
    iconWrap.innerHTML = `<i data-lucide="${config.icon}"></i>`;
}

function updateStatistics() {
    const total = organizations.length;
    const active = organizations.filter(org => org.status?.toLowerCase() === "active").length;
    const inactive = organizations.filter(org => org.status?.toLowerCase() === "inactive").length;

    const elTotal = document.getElementById("totalCount");
    const elActive = document.getElementById("activeCount");
    const elInactive = document.getElementById("inactiveCount");

    if (elTotal) {
        elTotal.textContent = total;
        attachStatIcon(elTotal, "building-2");
    }
    if (elActive) {
        elActive.textContent = active;
        attachStatIcon(elActive, "badge-check");
    }
    if (elInactive) {
        elInactive.textContent = inactive;
        attachStatIcon(elInactive, "building");
    }

    refreshIcons();
}

// ==========================================
// DISPLAY ORGANIZATION TABLE
// ==========================================
function renderOrganizations() {
    if (!tableBody) return;

    const search = searchInput ? searchInput.value.trim().toLowerCase() : "";
    const selectedStatus = statusFilter ? statusFilter.value : "All";

    const filtered = organizations.filter(org => {
        const adminLabel = resolveOrgAdminLabel(org);
        const searchableText = [
            org.org_name,
            org.business_type,
            org.description,
            adminLabel
        ].join(" ").toLowerCase();

        const matchesSearch = searchableText.includes(search);
        const matchesStatus = selectedStatus === "All" || org.status === selectedStatus;
        return matchesSearch && matchesStatus;
    });

    const elCountText = document.getElementById("orgCountText");
    const elFooterText = document.getElementById("tableFooterText");

    if (elCountText) elCountText.textContent = `${filtered.length} of ${organizations.length} organizations`;
    if (elFooterText) elFooterText.textContent = `Showing ${filtered.length} of ${organizations.length} organizations`;

    if (filtered.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="6" class="org-empty">
                    No organizations found.
                </td>
            </tr>
        `;
        return;
    }

    tableBody.innerHTML = filtered.map(org => {
        const statusClass = org.status?.toLowerCase() === "active" ? "" : "inactive";
        const id = escapeHTML(org.org_id);
        const isChildConnector = Boolean(org._isChildConnector);
        const adminLabel = resolveOrgAdminLabel(org);

        return `
            <tr>
                <td>
                    <div class="org-name">${escapeHTML(org.org_name)}</div>
                    <small style="display:block;color:#7a6f66;font-size:12px;">Admin: ${escapeHTML(adminLabel)}</small>
                </td>
                <td>${escapeHTML(org.business_type || "—")}</td>
                <td class="org-description">${escapeHTML(org.description || "No description")}</td>
                <td>
                    <span class="org-status ${statusClass}">
                        ● ${escapeHTML(org.status)}
                    </span>
                </td>
                <td>${formatDate(org.created_at)}</td>
                <td>
                    <div class="org-actions">
                        <button class="org-icon-btn" title="View Details" data-action="view" data-id="${id}">
                            <i data-lucide="eye"></i>
                        </button>
                        ${isChildConnector ? "" : `
                        <button class="org-icon-btn" title="Edit Organization" data-action="edit" data-id="${id}">
                            <i data-lucide="pencil"></i>
                        </button>
                        `}
                        <div class="org-more-menu">
                            <button class="org-icon-btn" title="More Actions" data-action="menu" data-id="${id}">
                                <i data-lucide="ellipsis"></i>
                            </button>
                            <div class="org-menu" id="menu-${id}">
                                <button data-action="performance" data-id="${id}">View Performance</button>
                                ${isChildConnector ? "" : `
                                <button data-action="toggle" data-id="${id}">
                                    ${org.status === "Active" ? "Deactivate Organization" : "Activate Organization"}
                                </button>
                                `}
                            </div>
                        </div>
                    </div>
                </td>
            </tr>
        `;
    }).join("");

    refreshIcons();
}

if (searchInput) searchInput.addEventListener("input", renderOrganizations);
if (statusFilter) statusFilter.addEventListener("change", renderOrganizations);

const addOrgBtn = document.getElementById("addOrgButton");
if (addOrgBtn) {
    addOrgBtn.addEventListener("click", () => {
        if (form) form.reset();
        const elId = document.getElementById("organizationId");
        const elTitle = document.getElementById("formTitle");
        const elSave = document.getElementById("saveOrgButton");

        if (elId) elId.value = "";
        if (elTitle) elTitle.textContent = "Add New Organization";
        if (elSave) elSave.textContent = "Save Organization";
        showModal("organizationModal");
    });
}

function editOrganization(id) {
    const org = organizations.find(item => String(item.org_id) === String(id));
    if (!org || org._isChildConnector) return;

    if (form) form.reset();
    const elId = document.getElementById("organizationId");
    if (elId) elId.value = org.org_id;

    Object.entries(fields).forEach(([column, inputId]) => {
        const input = document.getElementById(inputId);
        if (input) input.value = org[column] ?? "";
    });

    const elTitle = document.getElementById("formTitle");
    const elSave = document.getElementById("saveOrgButton");
    if (elTitle) elTitle.textContent = "Edit Organization";
    if (elSave) elSave.textContent = "Save Changes";
    showModal("organizationModal");
}

if (form) {
    form.addEventListener("submit", async event => {
        event.preventDefault();
        const id = document.getElementById("organizationId")?.value;
        const saveButton = document.getElementById("saveOrgButton");
        const organizationData = {};

        Object.entries(fields).forEach(([column, inputId]) => {
            const input = document.getElementById(inputId);
            const value = input ? input.value.trim() : "";
            organizationData[column] = value || null;
        });

        if (!organizationData.org_name || !organizationData.business_type) {
            showMessage("Please complete all required fields.", "error");
            return;
        }

        if (saveButton) {
            saveButton.disabled = true;
            saveButton.textContent = "Saving...";
        }

        let result;
        try {
            if (id) {
                result = await supabase.from("organizations").update(organizationData).eq("org_id", id);
            } else {
                result = await supabase.from("organizations").insert([organizationData]);
            }
        } catch (error) {
            result = { error };
        }

        if (saveButton) {
            saveButton.disabled = false;
            saveButton.textContent = id ? "Save Changes" : "Save Organization";
        }

        if (result.error) {
            showMessage(result.error.message, "error");
            return;
        }

        closeModal("organizationModal");
        showMessage(id ? "Organization information updated successfully." : "New organization added successfully.");
        await loadOrganizations();
    });
}

function viewOrganization(id) {
    const org = organizations.find(item => String(item.org_id) === String(id));
    if (!org) return;

    const adminLabel = resolveOrgAdminLabel(org);
    const detailsContainer = document.getElementById("organizationDetails");
    if (detailsContainer) {
        detailsContainer.innerHTML = `
            <div class="org-detail-grid">
                <div class="org-detail-item">
                    <span>Organization Name</span>
                    <strong>${escapeHTML(org.org_name)}</strong>
                </div>
                <div class="org-detail-item">
                    <span>Business Type</span>
                    <strong>${escapeHTML(org.business_type || "—")}</strong>
                </div>
                <div class="org-detail-item full">
                    <span>Assigned Organization Admin</span>
                    <strong>${escapeHTML(adminLabel)}</strong>
                </div>
                <div class="org-detail-item">
                    <span>Status</span>
                    <strong>${escapeHTML(org.status)}</strong>
                </div>
                <div class="org-detail-item">
                    <span>Date Created</span>
                    <strong>${formatDate(org.created_at)}</strong>
                </div>
                <div class="org-detail-item full">
                    <span>Description</span>
                    <strong>${escapeHTML(org.description || "No description provided.")}</strong>
                </div>
            </div>
        `;
    }
    showModal("detailsModal");
}

async function viewPerformance(id) {
    const org = organizations.find(item => String(item.org_id) === String(id));
    if (!org) return;

    const perfContainer = document.getElementById("organizationPerformance");
    if (perfContainer) {
        perfContainer.innerHTML = `<p>Loading metrics for ${escapeHTML(org.org_name)}...</p>`;
    }
    showModal("performanceModal");

    let salesTotal = 0;
    let salesCount = 0;
    let productCount = 0;

    try {
        const matchedChild = childCompanies.find(
            c => c.name.toLowerCase() === String(org.org_name || "").toLowerCase()
        );

        if (matchedChild) {
            const [childSales, childProducts] = await Promise.all([
                fetchAllChildRecords(["sales_orders", "orders"], "*"),
                fetchAllChildRecords(["products", "product"], "*")
            ]);

            const matchedSales = childSales.filter(r => r.org_code === matchedChild.code);
            const matchedProducts = childProducts.filter(r => r.org_code === matchedChild.code);

            salesCount = matchedSales.length;
            salesTotal = matchedSales.reduce(
                (sum, item) => sum + (Number(item.total_amount ?? item.sales_amount ?? item.amount) || 0),
                0
            );
            productCount = matchedProducts.length;
        } else {
            const [salesRes, prodRes] = await Promise.all([
                supabase.from("sales").select("total_amount").eq("org_id", id),
                supabase.from("products").select("product_id", { count: "exact" }).eq("org_id", id)
            ]);

            if (salesRes.data) {
                salesCount = salesRes.data.length;
                salesTotal = salesRes.data.reduce((sum, item) => sum + (Number(item.total_amount) || 0), 0);
            }
            if (prodRes.count !== null) {
                productCount = prodRes.count;
            }
        }
    } catch (err) {
        console.warn("Performance lookup error:", err);
    }

    const adminLabel = resolveOrgAdminLabel(org);
    if (perfContainer) {
        perfContainer.innerHTML = `
            <div class="org-detail-grid">
                <div class="org-detail-item full">
                    <span>Organization</span>
                    <strong>${escapeHTML(org.org_name)}</strong>
                </div>
                <div class="org-detail-item full">
                    <span>Assigned Organization Admin</span>
                    <strong>${escapeHTML(adminLabel)}</strong>
                </div>
                <div class="org-detail-item">
                    <span>Business Type</span>
                    <strong>${escapeHTML(org.business_type || "—")}</strong>
                </div>
                <div class="org-detail-item">
                    <span>Current Status</span>
                    <strong>${escapeHTML(org.status)}</strong>
                </div>
                <div class="org-detail-item">
                    <span>Total Sales</span>
                    <strong>₱${salesTotal.toLocaleString("en-PH", { minimumFractionDigits: 2 })}</strong>
                </div>
                <div class="org-detail-item">
                    <span>Transactions</span>
                    <strong>${salesCount.toLocaleString()}</strong>
                </div>
                <div class="org-detail-item">
                    <span>Products</span>
                    <strong>${productCount.toLocaleString()}</strong>
                </div>
            </div>
        `;
    }
}

async function toggleOrganizationStatus(id) {
    const org = organizations.find(item => String(item.org_id) === String(id));
    if (!org || org._isChildConnector) return;

    const newStatus = org.status === "Active" ? "Inactive" : "Active";
    const confirmed = confirm(`Are you sure you want to ${newStatus === "Inactive" ? "deactivate" : "activate"} ${org.org_name}?`);
    if (!confirmed) return;

    const { error } = await supabase.from("organizations").update({ status: newStatus }).eq("org_id", id);
    if (error) {
        showMessage(error.message, "error");
        return;
    }

    showMessage(`${org.org_name} is now ${newStatus}.`);
    await loadOrganizations();
}

if (tableBody) {
    tableBody.addEventListener("click", event => {
        const button = event.target.closest("[data-action]");
        if (!button) return;

        const action = button.dataset.action;
        const id = button.dataset.id;

        if (action !== "menu") {
            document.querySelectorAll(".org-menu").forEach(menu => menu.classList.remove("show"));
        }

        if (action === "view") viewOrganization(id);
        if (action === "edit") editOrganization(id);
        if (action === "performance") viewPerformance(id);
        if (action === "toggle") toggleOrganizationStatus(id);
        if (action === "menu") {
            const menu = document.getElementById(`menu-${id}`);
            document.querySelectorAll(".org-menu").forEach(item => {
                if (item !== menu) item.classList.remove("show");
            });
            menu?.classList.toggle("show");
        }
    });
}

document.addEventListener("click", event => {
    if (!event.target.closest(".org-more-menu")) {
        document.querySelectorAll(".org-menu").forEach(menu => menu.classList.remove("show"));
    }
});

function subscribeToOrganizationChanges() {
    supabase
        .channel("organizations-page")
        .on("postgres_changes", { event: "*", schema: "public", table: "organizations" }, () => loadOrganizations())
        .subscribe();
}