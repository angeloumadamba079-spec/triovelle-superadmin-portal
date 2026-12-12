import { supabase } from "./supabase.js";
import { initializeModule } from "./module-core.js";

function setUserStatCounts(total = 0, active = 0, inactive = 0) {
    const elTotal = document.getElementById("totalUsersCount");
    const elActive = document.getElementById("activeUsersCount");
    const elInactive = document.getElementById("inactiveUsersCount");

    if (elTotal) elTotal.textContent = String(total);
    if (elActive) elActive.textContent = String(active);
    if (elInactive) elInactive.textContent = String(inactive);
}

async function syncUserSummaryCards() {
    if (!document.getElementById("totalUsersCount")) return;

    const { data: mainUsers, error } = await supabase
        .from("users")
        .select("status");

    if (error) return;

    const allUsers = mainUsers || [];
    const total = allUsers.length;
    const active = allUsers.filter(item => String(item.status || "").toLowerCase() === "active").length;
    const inactive = allUsers.filter(item => String(item.status || "").toLowerCase() === "inactive").length;

    setUserStatCounts(total, active, inactive);

    if (window.lucide) {
        window.lucide.createIcons();
    }
}

const countTextEl = document.getElementById("moduleCountText");
if (countTextEl) {
    const observer = new MutationObserver(() => {
        syncUserSummaryCards();
    });
    observer.observe(countTextEl, { childList: true, characterData: true, subtree: true });
}

await initializeModule({
    table: "users",
    title: "Users & Staff",
    description: "Manage organization administrators and their assigned organizations.",
    recordLabel: "administrators",
    singular: "Admin",
    usesOrganizations: true,
    relations: {
        role_id: { table: "roles", label: "role_name" }
    },
    statusFilter: true,
    statusOptions: ["Active", "Inactive"],
    activeStatus: "Active",
    inactiveStatus: "Inactive",
    toggleStatus: true,
    searchFields: ["first_name", "last_name", "email", "user_name"],
    dateFields: ["created_at", "last_login"],
    metrics: [
        { label: "Total Users", kind: "count" },
        { label: "Active Accounts", kind: "status", key: "status", value: "active" },
        { label: "Inactive Accounts", kind: "status", key: "status", value: "inactive" }
    ],
    columns: [
        {
            key: "full_name",
            label: "Name",
            render: record => `${record.first_name || ""} ${record.last_name || ""}`.trim() || record.user_name || "—"
        },
        { key: "email", label: "Email" },
        { key: "org_id", label: "Organization" },
        {
            key: "role_id",
            label: "Role",
            render: (record, { lookupValue }) => {
                const lookedUp = lookupValue("role_id", record.role_id);
                return lookedUp && lookedUp !== "—" ? lookedUp : (record.role_label || "Organization Admin");
            }
        },
        { key: "status", label: "Account Status" }
    ],
    detailFields: [
        {
            key: "full_name",
            label: "Full Name",
            render: record => `${record.first_name || ""} ${record.middle_name ? record.middle_name + " " : ""}${record.last_name || ""}`.trim() || "—"
        },
        { key: "user_name", label: "Username" },
        { key: "email", label: "Email" },
        { key: "org_id", label: "Organization" },
        {
            key: "role_id",
            label: "Role",
            render: (record, { lookupValue }) => {
                const lookedUp = lookupValue("role_id", record.role_id);
                return lookedUp && lookedUp !== "—" ? lookedUp : (record.role_label || "Organization Admin");
            }
        },
        { key: "status", label: "Account Status" },
        {
            key: "last_login",
            label: "Last Login",
            render: record => record.last_login ? new Date(record.last_login).toLocaleString("en-PH") : "Never logged in"
        }
    ],
    fields: [
        { key: "first_name", label: "First name", required: true },
        { key: "last_name", label: "Last name", required: true },
        { key: "user_name", label: "Username", required: true },
        { key: "email", label: "Email address", type: "email", required: true, addOnly: true },
        { key: "org_id", label: "Organization", type: "organization", required: true },
        { key: "status", label: "Account status", type: "select", options: ["Active", "Inactive"], default: "Active", required: true }
    ],
    create: async record => {
        const payload = {
            ...record,
            status: record.status || "Active"
        };

        const { data: roleRows } = await supabase
            .from("roles")
            .select("role_id, role_name")
            .ilike("role_name", "%admin%")
            .limit(1);

        if (roleRows && roleRows.length > 0) {
            payload.role_id = roleRows[0].role_id;
        }

        const res = await supabase.from("users").insert(payload).select();
        if (!res.error) {
            await syncUserSummaryCards();
        }
        return res;
    },
    update: async (record, id) => {
        const { email, ...profile } = record;
        const res = await supabase
            .from("users")
            .update(profile)
            .eq("user_id", id);

        if (!res.error) {
            await syncUserSummaryCards();
        }
        return res;
    },
    onToggle: async (record, status) => {
        const targetUserId = record.user_id || record.id;
        const res = await supabase
            .from("users")
            .update({ status })
            .eq("user_id", targetUserId);

        if (!res.error) {
            await syncUserSummaryCards();
        }
        return res;
    }
});

await syncUserSummaryCards();