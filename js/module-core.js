import { supabase } from "./supabase.js";
import { childCompanies, fetchAllChildRecords } from "./child-clients.js";

const NO_STATS_PAGES = new Set([
    "users.html",
    "customers.html",
    "transactions.html",
    "activity-logs.html"
]);

function isStatsHiddenForCurrentPage(config = {}) {
    if (config.hideStats === true || config.showStats === false) return true;
    const currentFile = (window.location.pathname.split("/").pop() || "").toLowerCase();
    return NO_STATS_PAGES.has(currentFile);
}

export function renderTopbarUserProfile(fullName = "Angelou Madamba", roleLabel = "Super Admin") {
    const userBox = document.querySelector(".org-topbar .org-user");
    if (!userBox) return;

    const cleanName = String(fullName || "Angelou Madamba").trim();
    const parts = cleanName.split(/\s+/).filter(Boolean);
    const initials = parts.length >= 2
        ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
        : cleanName.slice(0, 2).toUpperCase();

    const avatarEl = userBox.querySelector(".org-avatar");
    const nameEl = userBox.querySelector("strong");
    const roleEl = userBox.querySelector("small");

    if (avatarEl) avatarEl.textContent = initials || "AM";
    if (nameEl) nameEl.textContent = cleanName;
    if (roleEl) roleEl.textContent = roleLabel;
}

export function initLogoutModal() {
    const logoutButton = document.getElementById("logoutButton");
    const logoutModal = document.getElementById("logoutModal");
    const cancelButton = document.getElementById("logoutCancelButton");
    const confirmButton = document.getElementById("logoutConfirmButton");
    const modalError = document.getElementById("logoutModalError");

    if (!logoutButton || !logoutModal || !cancelButton || !confirmButton) return;

    function closeLogoutModal() {
        logoutModal.hidden = true;
        logoutButton.focus();
    }

    logoutButton.addEventListener("click", () => {
        logoutModal.hidden = false;
        if (modalError) {
            modalError.hidden = true;
            modalError.textContent = "";
        }
        if (window.lucide) window.lucide.createIcons();
        cancelButton.focus();
    });

    cancelButton.addEventListener("click", closeLogoutModal);

    logoutModal.addEventListener("click", event => {
        if (event.target === logoutModal) closeLogoutModal();
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && !logoutModal.hidden) closeLogoutModal();
    });

    confirmButton.addEventListener("click", async () => {
        confirmButton.disabled = true;
        confirmButton.textContent = "Logging out...";

        try {
            const { error } = await supabase.auth.signOut();
            if (error) throw error;
            window.location.replace("index.html");
        } catch (error) {
            if (modalError) {
                modalError.textContent = `Unable to log out: ${error.message || error}`;
                modalError.hidden = false;
            }
            confirmButton.disabled = false;
            confirmButton.textContent = "Logout";
        }
    });
}

function cleanupNonOrgStatIcons() {
    if (document.getElementById("totalCount")) return;
    document.querySelectorAll(".org-stat-icon").forEach(el => el.remove());
}

function initSharedShell() {
    renderTopbarUserProfile("Angelou Madamba", "Super Admin");
    initLogoutModal();
    cleanupNonOrgStatIcons();

    if (isStatsHiddenForCurrentPage()) {
        const statsEl = document.getElementById("moduleStats");
        if (statsEl) {
            statsEl.innerHTML = "";
            statsEl.hidden = true;
            statsEl.style.display = "none";
        }
    }
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initSharedShell, { once: true });
} else {
    initSharedShell();
}

export function escapeHTML(str) {
    if (str === null || str === undefined) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, '&quot;')
        .replace(/'/g, "&#039;");
}

export async function initializeModule(config) {
    const root = document.getElementById("moduleRoot");
    if (!root) return;

    renderTopbarUserProfile("Angelou Madamba", "Super Admin");
    cleanupNonOrgStatIcons();

    supabase.auth.getSession().then(({ data }) => {
        const session = data?.session;
        const metaName = session?.user?.user_metadata?.full_name || session?.user?.user_metadata?.name;
        renderTopbarUserProfile(metaName || "Angelou Madamba", "Super Admin");
    }).catch(() => {});

    function renderIcons() {
        if (window.lucide) {
            window.lucide.createIcons();
        }
    }

    renderIcons();

    const titleEl = document.getElementById("moduleTitle");
    const descEl = document.getElementById("moduleDescription");
    const statsEl = document.getElementById("moduleStats");
    const panelTitleEl = document.getElementById("modulePanelTitle");
    const panelDescEl = document.getElementById("modulePanelDescription");
    const countTextEl = document.getElementById("moduleCountText");
    const toolbarEl = document.getElementById("moduleToolbar");
    const messageEl = document.getElementById("moduleMessage");
    const tableHeadEl = document.getElementById("moduleTableHead");
    const tableBodyEl = document.getElementById("moduleTable");
    const footerEl = document.getElementById("moduleFooter");
    const exportBtn = document.getElementById("moduleExportButton");
    const addBtn = document.getElementById("moduleAddButton");

    const modal = document.getElementById("recordModal");
    const modalTitle = document.getElementById("recordModalTitle");
    const modalSubtitle = document.getElementById("recordModalSubtitle");
    const modalClose = document.getElementById("recordModalClose");
    const formPanel = document.getElementById("recordFormPanel");
    const form = document.getElementById("recordForm");
    const formFields = document.getElementById("recordFormFields");
    const formCancel = document.getElementById("recordCancelButton");
    const formSave = document.getElementById("recordSaveButton");
    const detailsPanel = document.getElementById("recordDetailsPanel");
    const detailsDiv = document.getElementById("recordDetails");
    const detailsClose = document.getElementById("recordDetailsClose");

    if (titleEl) titleEl.textContent = config.title || "Module";
    if (descEl) descEl.textContent = config.description || "";
    if (panelTitleEl) panelTitleEl.textContent = config.title || "Records";
    if (panelDescEl) panelDescEl.textContent = `Manage ${config.recordLabel || "records"} in the system.`;

    let records = [];
    let organizations = [];
    let relationLookups = {};
    let searchFilter = "";
    let statusFilterVal = "All";
    let orgFilterVal = "all";

    function showMessage(text, type = "success") {
        if (!messageEl) return;
        messageEl.textContent = text;
        messageEl.className = `module-message ${type}`;
    }

    function clearMessage() {
        if (!messageEl) return;
        messageEl.textContent = "";
        messageEl.className = "module-message";
    }

    function setModalVisible(isOpen) {
        if (!modal) return;
        modal.classList.toggle("open", isOpen);
        modal.style.display = isOpen ? "flex" : "none";
    }

    function getPKColumn() {
        if (config.primaryKey) return config.primaryKey;
        const singular = (config.singular || "").toLowerCase();
        if (config.table === "products") return "product_id";
        if (config.table === "sales") return "sale_id";
        if (config.table === "customers") return "customer_id";
        if (config.table === "inventory") return "inventory_id";
        if (config.table === "users") return "user_id";
        if (config.table === "organizations") return "org_id";
        if (config.table === "activity_logs") return "log_id";
        if (config.table === "product_categories") return "category_id";
        return `${singular}_id`;
    }

    async function loadRelations() {
        relationLookups = {};
        if (!config.relations) return;

        for (const [fkField, relConfig] of Object.entries(config.relations)) {
            const relTable = relConfig.table;
            const labelCol = relConfig.label || "name";
            let pkCol = relConfig.primaryKey;

            if (!pkCol) {
                if (relTable === "product_categories") pkCol = "category_id";
                else if (relTable === "organizations") pkCol = "org_id";
                else if (relTable === "roles") pkCol = "role_id";
                else if (relTable === "customers") pkCol = "customer_id";
                else if (relTable === "users") pkCol = "user_id";
                else pkCol = "id";
            }

            try {
                const { data, error } = await supabase.from(relTable).select(`${pkCol}, ${labelCol}`);
                if (!error && data) {
                    const map = {};
                    data.forEach(row => {
                        map[row[pkCol]] = row[labelCol];
                    });
                    relationLookups[fkField] = map;
                }
            } catch (err) {
                console.warn(`Lookup skipped for ${relTable}:`, err);
            }
        }
    }

    async function loadOrganizations() {
        if (!config.usesOrganizations) return;
        try {
            const { data } = await supabase.from("organizations").select("org_id, org_name, status").eq("status", "Active");
            const list = [...(data || [])];
            childCompanies.forEach(cfg => {
                const exists = list.some(o =>
                    String(o.org_name || "").trim().toLowerCase() === cfg.name.toLowerCase() ||
                    String(o.org_id || "").toUpperCase() === cfg.code
                );
                if (!exists) {
                    list.push({ org_id: cfg.code, org_code: cfg.code, org_name: cfg.name, status: "Active" });
                }
            });
            organizations = list;
        } catch (err) {
            console.warn("Could not load organizations list:", err);
        }
    }

    function resolveOrgIdFromRow(row) {
        const code = String(row.org_code || "").toUpperCase();
        const name = String(row.org_name || "").toLowerCase();
        const match = organizations.find(o =>
            String(o.org_id) === String(row.org_id) ||
            (code && String(o.org_code || o.org_id || "").toUpperCase() === code) ||
            (name && String(o.org_name || "").toLowerCase() === name)
        );
        return match ? match.org_id : (row.org_id || code || "—");
    }

    async function fetchRecords() {
        clearMessage();
        if (tableBodyEl) tableBodyEl.innerHTML = `<tr><td colspan="${(config.columns || []).length + 1}" class="empty">Loading...</td></tr>`;

        if (typeof config.fetchRecords === "function") {
            try {
                records = await config.fetchRecords({ supabase, organizations, fetchAllChildRecords, resolveOrgIdFromRow }) || [];
                renderUI();
            } catch (err) {
                showMessage(`Unable to load ${config.recordLabel || "records"}: ${err.message}`, "error");
                if (tableBodyEl) tableBodyEl.innerHTML = `<tr><td colspan="${(config.columns || []).length + 1}" class="empty">Error loading data.</td></tr>`;
            }
            return;
        }

        let query = supabase.from(config.table).select(config.select || "*");
        if (config.orderBy) {
            query = query.order(config.orderBy, { ascending: false });
        }

        const mainPromise = query;
        const childPromise = config.childTables
            ? fetchAllChildRecords(config.childTables, "*")
            : Promise.resolve([]);

        const [{ data, error }, rawChild] = await Promise.all([mainPromise, childPromise]);

        if (error && (!Array.isArray(rawChild) || rawChild.length === 0)) {
            showMessage(`Unable to load ${config.recordLabel || "records"}: ${error.message}`, "error");
            if (tableBodyEl) tableBodyEl.innerHTML = `<tr><td colspan="${(config.columns || []).length + 1}" class="empty">Error loading data.</td></tr>`;
            return;
        }

        const normalizedChild = (rawChild || []).map(row => {
            const base = typeof config.normalizeChild === "function"
                ? config.normalizeChild(row, { organizations, resolveOrgIdFromRow })
                : row;
            return {
                ...base,
                org_id: resolveOrgIdFromRow(base),
                _isChild: true
            };
        });

        records = [...(data || []), ...normalizedChild];
        renderUI();
    }

    function lookupValue(fieldKey, val) {
        if (fieldKey === "org_id" || fieldKey === "organization_id") {
            const match = organizations.find(o =>
                String(o.org_id) === String(val) ||
                String(o.org_code || "").toUpperCase() === String(val || "").toUpperCase() ||
                String(o.org_name || "").toLowerCase() === String(val || "").toLowerCase()
            );
            return match ? match.org_name : (val || "—");
        }
        if (relationLookups[fieldKey] && relationLookups[fieldKey][val]) {
            return relationLookups[fieldKey][val];
        }
        return val ?? "—";
    }

    function renderStats() {
        if (!statsEl) return;

        if (isStatsHiddenForCurrentPage(config)) {
            statsEl.innerHTML = "";
            statsEl.hidden = true;
            statsEl.style.display = "none";
            return;
        }

        statsEl.hidden = false;
        statsEl.style.display = "";

        if (!Array.isArray(config.metrics) || !config.metrics.length) return;

        statsEl.innerHTML = config.metrics.map(m => {
            let countVal = 0;
            if (m.kind === "count") {
                countVal = records.length;
            } else if (m.kind === "status" && m.key) {
                countVal = records.filter(
                    r => String(r[m.key] || "").toLowerCase() === String(m.value || "").toLowerCase()
                ).length;
            }

            return `
                <div class="module-stat-card">
                    <span>${escapeHTML(m.label)}</span>
                    <strong>${escapeHTML(String(countVal))}</strong>
                </div>
            `;
        }).join("");
    }

    function renderUI() {
        renderStats();

        let filtered = [...records];

        if (config.usesOrganizations && orgFilterVal !== "all") {
            filtered = filtered.filter(r => String(r.org_id || r.organization_id) === String(orgFilterVal));
        }

        if (config.statusFilter && statusFilterVal !== "All") {
            filtered = filtered.filter(r => String(r.status || "").toLowerCase() === statusFilterVal.toLowerCase());
        }

        if (searchFilter) {
            const q = searchFilter.toLowerCase();
            filtered = filtered.filter(r => {
                return (config.searchFields || []).some(f => String(r[f] || "").toLowerCase().includes(q));
            });
        }

        if (countTextEl) countTextEl.textContent = `Showing ${filtered.length} of ${records.length} ${config.recordLabel || "records"}`;

        if (tableHeadEl) {
            tableHeadEl.innerHTML = `<tr>
                ${(config.columns || []).map(c => `<th>${escapeHTML(c.label)}</th>`).join("")}
                <th>Actions</th>
            </tr>`;
        }

        if (tableBodyEl) {
            if (!filtered.length) {
                tableBodyEl.innerHTML = `<tr><td colspan="${(config.columns || []).length + 1}" class="empty">No records found.</td></tr>`;
            } else {
                const pk = getPKColumn();
                tableBodyEl.innerHTML = filtered.map(row => {
                    const rowId = row[pk] || row.id;
                    const colsHtml = (config.columns || []).map(c => {
                        let val;
                        if (c.render) {
                            val = c.render(row, { lookupValue });
                        } else {
                            val = lookupValue(c.key, row[c.key]);
                            if (config.moneyFields?.includes(c.key)) {
                                val = `₱${Number(val || 0).toLocaleString("en-PH", { minimumFractionDigits: 2 })}`;
                            }
                        }
                        if (c.badge || c.key === "status" || c.key === "stock_status") {
                            const lower = String(val || "").toLowerCase();
                            let badgeClass = "org-status";
                            if (lower === "inactive" || lower === "out of stock" || lower === "cancelled" || lower === "refunded") {
                                badgeClass = "org-status inactive";
                            } else if (lower === "low stock" || lower === "pending" || lower === "processing") {
                                badgeClass = "org-status warning";
                            }
                            return `<td><span class="${badgeClass}">● ${escapeHTML(val)}</span></td>`;
                        }
                        return `<td>${escapeHTML(val)}</td>`;
                    }).join("");

                    const canEdit = config.editable !== false;
                    const canToggle = config.toggleStatus === true;

                    return `<tr>
                        ${colsHtml}
                        <td class="module-actions-cell">
    <button type="button" class="module-action-btn view" data-id="${rowId}" title="View" aria-label="View">
        <i data-lucide="eye"></i>
    </button>
    ${canEdit ? `<button type="button" class="module-action-btn edit" data-id="${rowId}" title="Edit" aria-label="Edit">
        <i data-lucide="pencil"></i>
    </button>` : ""}
    ${canToggle ? `<button class="module-action-btn toggle" data-id="${rowId}" data-status="${row.status}">${row.status === "Active" ? "Deactivate" : "Activate"}</button>` : ""}
</td>
                    </tr>`;
                }).join("");
            }
        }

        renderIcons();
    }

    function renderToolbar() {
        if (!toolbarEl) return;
        let html = `<input type="search" id="moduleSearch" class="module-search" placeholder="Search ${config.recordLabel || "records"}..." value="${escapeHTML(searchFilter)}">`;

        if (config.usesOrganizations) {
            html += `<select id="moduleOrgFilter" class="module-filter">
                <option value="all">All Organizations</option>
                ${organizations.map(o => `<option value="${o.org_id}" ${String(orgFilterVal) === String(o.org_id) ? "selected" : ""}>${escapeHTML(o.org_name)}</option>`).join("")}
            </select>`;
        }

        if (config.statusFilter) {
            const opts = Array.isArray(config.statusOptions) && config.statusOptions.length
                ? config.statusOptions
                : ["Active", "Inactive"];
            html += `<select id="moduleStatusFilter" class="module-filter">
                <option value="All" ${statusFilterVal === "All" ? "selected" : ""}>All Status</option>
                ${opts.map(opt => `<option value="${escapeHTML(opt)}" ${statusFilterVal === opt ? "selected" : ""}>${escapeHTML(opt)}</option>`).join("")}
            </select>`;
        }

        toolbarEl.innerHTML = html;
        renderIcons();

        const searchInput = document.getElementById("moduleSearch");
        if (searchInput) {
            searchInput.addEventListener("input", e => {
                searchFilter = e.target.value;
                renderUI();
            });
        }

        const orgSelect = document.getElementById("moduleOrgFilter");
        if (orgSelect) {
            orgSelect.addEventListener("change", e => {
                orgFilterVal = e.target.value;
                renderUI();
            });
        }

        const statusSelect = document.getElementById("moduleStatusFilter");
        if (statusSelect) {
            statusSelect.addEventListener("change", e => {
                statusFilterVal = e.target.value;
                renderUI();
            });
        }
    }

    if (addBtn) {
        if (config.addable === false || config.allowCreate === false || config.canCreate === false) {
            addBtn.hidden = true;
        } else {
            addBtn.hidden = false;
            addBtn.textContent = `＋ Add ${config.singular || "Record"}`;
            addBtn.addEventListener("click", () => openModalForAdd());
        }
    }

    function openModalForAdd() {
        if (!modal) return;
        modalTitle.textContent = `Add ${config.singular || "Record"}`;
        modalSubtitle.textContent = `Enter details for the new ${config.singular || "record"}.`;
        formPanel.hidden = false;
        detailsPanel.hidden = true;
        form.reset();
        document.getElementById("recordId").value = "";

        formFields.innerHTML = (config.fields || []).map(f => {
            if (f.addOnly === false) return "";
            const defaultVal = f.default !== undefined ? f.default : "";
            const isDisabled = f.disabled ? "disabled" : "";
            const isReadonly = f.readonly ? "readonly" : "";

            if (f.type === "organization") {
                return `<div class="module-field ${f.full ? "full" : ""}">
                    <label>${escapeHTML(f.label)} ${f.required ? "*" : ""}</label>
                    <select name="${f.key}" ${f.required ? "required" : ""} ${isDisabled}>
                        <option value="">Select Organization</option>
                        ${organizations.map(o => `<option value="${o.org_id}">${escapeHTML(o.org_name)}</option>`).join("")}
                    </select>
                </div>`;
            }
            if (f.type === "select") {
                return `<div class="module-field ${f.full ? "full" : ""}">
                    <label>${escapeHTML(f.label)} ${f.required ? "*" : ""}</label>
                    <select name="${f.key}" ${f.required ? "required" : ""} ${isDisabled}>
                        ${(f.options || []).map(opt => `<option value="${opt}" ${opt === defaultVal ? "selected" : ""}>${escapeHTML(opt)}</option>`).join("")}
                    </select>
                </div>`;
            }
            if (f.type === "textarea") {
                return `<div class="module-field full">
                    <label>${escapeHTML(f.label)} ${f.required ? "*" : ""}</label>
                    <textarea name="${f.key}" ${f.required ? "required" : ""} ${isReadonly} ${isDisabled}>${escapeHTML(defaultVal)}</textarea>
                </div>`;
            }
            return `<div class="module-field ${f.full ? "full" : ""}">
                <label>${escapeHTML(f.label)} ${f.required ? "*" : ""}</label>
                <input type="${f.type || "text"}" name="${f.key}" value="${escapeHTML(defaultVal)}" ${f.required ? "required" : ""} ${f.min !== undefined ? `min="${f.min}"` : ""} ${f.step ? `step="${f.step}"` : ""} ${isReadonly} ${isDisabled}>
            </div>`;
        }).join("");

        setModalVisible(true);
        renderIcons();
    }

    if (modalClose) modalClose.addEventListener("click", () => setModalVisible(false));
    if (formCancel) formCancel.addEventListener("click", () => setModalVisible(false));
    if (detailsClose) detailsClose.addEventListener("click", () => setModalVisible(false));

    if (tableBodyEl) {
        tableBodyEl.addEventListener("click", async e => {
            const btn = e.target.closest("button");
            if (!btn) return;
            const pk = getPKColumn();
            const id = btn.getAttribute("data-id");
            const record = records.find(r => String(r[pk] || r.id) === String(id));

            if (btn.classList.contains("view") && record) {
                modalTitle.textContent = `${config.singular || "Record"} Details`;
                modalSubtitle.textContent = `Detailed information for this ${config.singular || "record"}.`;
                formPanel.hidden = true;
                detailsPanel.hidden = false;

                let html = '<div class="module-details-grid">';
                (config.detailFields || config.columns || []).forEach(f => {
                    const label = f.label || f.key;
                    let val = record[f.key];
                    if (f.render) {
                        val = f.render(record, { lookupValue });
                    } else {
                        val = lookupValue(f.key, val);
                        if (config.moneyFields?.includes(f.key) && val !== "" && val !== null && val !== undefined && val !== "—") {
                            val = `₱${Number(val || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                        }
                    }
                    const isEmpty = val === "" || val === null || val === undefined || val === "—";
                    const displayVal = isEmpty ? "—" : val;
                    const fullClass = f.full ? "full" : "";

                    html += `
                        <div class="module-detail-item ${fullClass}">
                            <span class="module-detail-label">${escapeHTML(label)}</span>
                            <strong class="module-detail-value ${isEmpty ? "is-empty" : ""}">${escapeHTML(displayVal)}</strong>
                        </div>
                    `;
                });
                html += "</div>";

                if (config.onView) {
                    try {
                        const extraHtml = await config.onView(record);
                        if (extraHtml) html += extraHtml;
                    } catch (err) {
                        console.warn("View details hook error:", err);
                    }
                }

                detailsDiv.innerHTML = html;
                setModalVisible(true);
                renderIcons();
            }

            if (btn.classList.contains("edit") && record) {
                openModalForAdd();
                modalTitle.textContent = `Edit ${config.singular || "Record"}`;
                modalSubtitle.textContent = `Update details for this ${config.singular || "record"}.`;
                document.getElementById("recordId").value = id;
                (config.fields || []).forEach(f => {
                    const fieldEl = form.elements[f.key];
                    if (fieldEl && record[f.key] !== undefined) {
                        fieldEl.value = record[f.key];
                    }
                });
            }

            if (btn.classList.contains("toggle") && record) {
                const currentStatus = btn.getAttribute("data-status");
                const newStatus = currentStatus === "Active" ? "Inactive" : "Active";
                if (config.onToggle) {
                    const res = await config.onToggle(record, newStatus);
                    if (res.error) showMessage(`Status update failed: ${res.error.message}`, "error");
                    else {
                        showMessage(`Status changed to ${newStatus}.`);
                        await fetchRecords();
                    }
                } else {
                    const pkCol = getPKColumn();
                    const { error } = await supabase.from(config.table).update({ status: newStatus }).eq(pkCol, id);
                    if (error) showMessage(`Status update failed: ${error.message}`, "error");
                    else {
                        showMessage(`Status changed to ${newStatus}.`);
                        await fetchRecords();
                    }
                }
            }
        });
    }

    if (form) {
        form.addEventListener("submit", async e => {
            e.preventDefault();
            clearMessage();

            const formData = new FormData(form);
            const payload = {};
            formData.forEach((val, key) => {
                payload[key] = typeof val === "string" ? val.trim() : val;
            });

            (config.fields || []).forEach(f => {
                if (f.type === "number" && payload[f.key] !== undefined && payload[f.key] !== "") {
                    payload[f.key] = Number(payload[f.key]);
                }
            });

            const id = document.getElementById("recordId").value;
            const pkCol = getPKColumn();

            formSave.disabled = true;
            formSave.textContent = "Saving...";

            let res;
            if (id) {
                if (config.update) res = await config.update(payload, id);
                else res = await supabase.from(config.table).update(payload).eq(pkCol, id);
            } else {
                if (config.create) res = await config.create(payload);
                else res = await supabase.from(config.table).insert(payload);
            }

            formSave.disabled = false;
            formSave.textContent = "Save";

            if (res?.error) {
                showMessage(`Save failed: ${res.error.message}`, "error");
            } else {
                setModalVisible(false);
                showMessage(`${config.singular || "Record"} saved successfully.`);
                await fetchRecords();
            }
        });
    }

    await loadOrganizations();
    await loadRelations();
    renderToolbar();
    await fetchRecords();
    renderIcons();
}