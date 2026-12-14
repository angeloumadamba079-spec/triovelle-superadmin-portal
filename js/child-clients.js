import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

export const childCompanies = [
    {
        code: "GBC",
        name: "Glowelle Beauty & Care",
        businessType: "Beauty and Personal Care",
        url: "https://quabgzszzzberghpmjlp.supabase.co",
        anonKey: "sb_publishable_Qi1Zk3aNbJecyYeLwNr6Yw_Xb67l2a-",
        enabled: true
    },
    {
        code: "SSF",
        name: "Sariwa Seafoods",
        businessType: "Fresh Seafood Retail and Distribution",
        url: "https://mhsttxldjbzzfskatqoz.supabase.co",
        anonKey: "sb_publishable_cEK_IYTJXqESJoALR9NW_Q_rFmlQzjO",
        enabled: true
    },
    {
        code: "KBT",
        name: "KantoBites",
        businessType: "Street Food Retail and Food Vending",
        url: "https://hmrhkacojocdntbgfinm.supabase.co",
        anonKey: "sb_publishable_mVyRGeyBV1JosyGltzS88Q_3_ZtVyb7",
        enabled: true
    }
];

const activeClients = childCompanies
    .map(org => ({
        ...org,
        url: String(org.url || "").trim(),
        anonKey: String(org.anonKey || "").trim()
    }))
    .filter(org => org.enabled && org.url.startsWith("http") && org.anonKey)
    .map(org => ({
        ...org,
        client: createClient(org.url, org.anonKey)
    }));

// Eksaktong existing tables lang sa bawat child Supabase project para walang 404 sa Console
const ORG_TABLE_ALLOWLIST = {
    GBC: new Set([
        "products",
        "product_categories",
        "product_variants",
        "categories",
        "customers",
        "sales_orders",
        "sales_order_items",
        "orders",
        "inventory_items",
        "audit_logs",
        "staff_accounts",
        "profiles"
    ]),
    SSF: new Set([
        "products",
        "product_categories",
        "categories",
        "customers",
        "sales_orders",
        "order_details",
        "orders",
        "inventory",
        "profiles",
        "activity_logs"
    ]),
    KBT: new Set([
        "product",
        "category",
        "customer",
        "orders",
        "order_details",
        "payment",
        "inventory",
        "activity_logs"
    ])
};

const childRealtimeSubscriptions = new Map();

export async function fetchAllChildRecords(tableNames, selectQuery = "*", diagnosticsOut = null) {
    if (activeClients.length === 0) return [];

    const candidates = Array.isArray(tableNames) ? tableNames : [tableNames];

    const responses = await Promise.all(
        activeClients.map(async ({ code, name, client }) => {
            const allowlist = ORG_TABLE_ALLOWLIST[code];
            const orgCandidates = allowlist ? candidates.filter(t => allowlist.has(t)) : candidates;
            if (orgCandidates.length === 0) return [];

            let lastError = null;

            for (const tableName of orgCandidates) {
                try {
                    const { data, error } = await client
                        .from(tableName)
                        .select(selectQuery);

                    if (!error) {
                        const rows = (data || []).map(row => ({
                            ...row,
                            org_code: code,
                            org_name: name,
                            _source_table: tableName
                        }));
                        if (diagnosticsOut) {
                            diagnosticsOut.push({
                                orgCode: code,
                                orgName: name,
                                tableName,
                                status: rows.length > 0 ? "ok" : "empty",
                                count: rows.length,
                                error: null
                            });
                        }
                        return rows;
                    }

                    lastError = error;
                } catch (err) {
                    lastError = err;
                }
            }

            const errMsg = lastError?.message || String(lastError || "Unknown error");
            const isMissingTable = /schema cache|does not exist|404/i.test(errMsg);
            if (!isMissingTable) {
                console.warn(`[TRIOVELLE] Could not load [${candidates.join(", ")}] from ${name} (${code}):`, errMsg);
            }
            if (diagnosticsOut) {
                diagnosticsOut.push({
                    orgCode: code,
                    orgName: name,
                    tableName: candidates.join("/"),
                    status: "error",
                    count: 0,
                    error: errMsg
                });
            }
            return [];
        })
    );

    return responses.flat();
}

export async function updateChildRecord(orgCode, tableName, idColumn, idValue, payload) {
    const code = String(orgCode || "").toUpperCase();
    const target = activeClients.find(c => c.code === code);
    if (!target) {
        return { data: null, error: new Error(`No active Supabase client found for ${code}`) };
    }
    return target.client
        .from(tableName)
        .update(payload)
        .eq(idColumn, idValue)
        .select();
}

export function subscribeToChildUpdates(onChange) {
    if (typeof onChange !== "function" || activeClients.length === 0) return [];

    return activeClients.map(({ code, client }) => {
        try {
            const existing = childRealtimeSubscriptions.get(code);
            if (existing) {
                existing.callbacks.add(onChange);
                return existing.channel;
            }

            const callbacks = new Set([onChange]);
            const channelName = `triovelle-child-live-${code}-${Date.now()}`;
            const channel = client
                .channel(channelName)
                .on("postgres_changes", { event: "*", schema: "public" }, () => {
                    callbacks.forEach(cb => {
                        try {
                            cb(code);
                        } catch (err) {
                            console.warn(`[TRIOVELLE] Realtime callback error (${code}):`, err);
                        }
                    });
                })
                .subscribe();

            childRealtimeSubscriptions.set(code, { channel, callbacks });
            return channel;
        } catch (err) {
            console.warn(`[TRIOVELLE] Realtime subscription skipped for ${code}:`, err);
            return null;
        }
    }).filter(Boolean);
}