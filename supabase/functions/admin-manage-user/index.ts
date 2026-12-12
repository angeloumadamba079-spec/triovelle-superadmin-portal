import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const json = (body: Record<string, unknown>, status = 200) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
    });

Deno.serve(async request => {
    if (request.method === "OPTIONS") {
        return new Response("ok", { headers: corsHeaders });
    }
    if (request.method !== "POST") {
        return json({ error: "Method not allowed." }, 405);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) {
        return json({ error: "The function's server-side Supabase secrets are not configured." }, 500);
    }

    const authorization = request.headers.get("Authorization");
    const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return json({ error: "Authentication is required." }, 401);

    const admin = createClient(url, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false }
    });

    const { data: { user: actor }, error: authError } = await admin.auth.getUser(token);
    if (authError || !actor) return json({ error: "The access token is invalid or expired." }, 401);
    if (actor.app_metadata?.role !== "super_admin") {
        return json({ error: "Only a super admin can manage staff accounts." }, 403);
    }

    let body: Record<string, unknown>;
    try {
        body = await request.json();
    } catch {
        return json({ error: "A valid JSON request body is required." }, 400);
    }

    const action = body.action;
    const orgId = body.org_id || body.organization_id;
    const firstName = String(body.first_name || body.full_name || "").trim();
    const lastName = String(body.last_name || "").trim();
    const userName = String(body.user_name || firstName || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const userId = String(body.user_id || body.id || "");
    const status = String(body.status || "");
    const roleId = body.role_id || null;

    if (action === "create") {
        if (!firstName || !email || !orgId) {
            return json({ error: "First name, email, and organization are required." }, 400);
        }
        if (status !== "Active" && status !== "Inactive") {
            return json({ error: "Account status must be Active or Inactive." }, 400);
        }
        const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
            data: { first_name: firstName, last_name: lastName }
        });
        if (inviteError || !invited.user) {
            return json({ error: inviteError?.message || "Supabase Auth did not return the invited user." }, 400);
        }

        const { error: metadataError } = await admin.auth.admin.updateUserById(invited.user.id, {
            app_metadata: { ...invited.user.app_metadata, role: "staff" },
            ban_duration: status === "Inactive" ? "876000h" : "none"
        });
        if (metadataError) {
            await admin.auth.admin.deleteUser(invited.user.id);
            return json({ error: `The invitation was created but account permissions could not be set: ${metadataError.message}` }, 500);
        }

        const { error: profileError } = await admin.from("users").insert({
            user_id: invited.user.id,
            first_name: firstName,
            last_name: lastName,
            user_name: userName,
            email,
            org_id: orgId,
            role_id: roleId,
            status
        });
        if (profileError) {
            await admin.auth.admin.deleteUser(invited.user.id);
            return json({ error: `The staff user record could not be created: ${profileError.message}` }, 400);
        }

        await admin.from("activity_logs").insert({
            user_id: actor.id,
            org_id: orgId,
            action: "user_invited",
            details: `Invited staff account (${email})`,
            module: "users",
            logged_at: new Date().toISOString()
        });

        return json({ user_id: invited.user.id });
    }

    if (!userId) return json({ error: "A user_id is required." }, 400);
    const { data: profile, error: profileReadError } = await admin.from("users")
        .select("user_id,org_id,status,first_name,last_name")
        .eq("user_id", userId)
        .single();

    if (profileReadError || !profile) {
        return json({ error: profileReadError?.message || "The user record was not found." }, 404);
    }

    if (action === "update") {
        if (!firstName || !orgId) {
            return json({ error: "First name and organization are required." }, 400);
        }
        if (status !== "Active" && status !== "Inactive") {
            return json({ error: "Account status must be Active or Inactive." }, 400);
        }

        const { error: updateError } = await admin.from("users").update({
            first_name: firstName,
            last_name: lastName,
            user_name: userName,
            org_id: orgId,
            role_id: roleId,
            status
        }).eq("user_id", userId);
        if (updateError) return json({ error: updateError.message }, 400);

        const { data: target, error: targetError } = await admin.auth.admin.getUserById(userId);
        if (target && target.user) {
            await admin.auth.admin.updateUserById(userId, {
                ban_duration: status === "Inactive" ? "876000h" : "none"
            });
        }

        await admin.from("activity_logs").insert({
            user_id: actor.id,
            org_id: orgId,
            action: "user_updated",
            details: `Updated staff user profile (${firstName} ${lastName})`,
            module: "users",
            logged_at: new Date().toISOString()
        });

        return json({ user_id: userId });
    }

    if (action === "status") {
        if (status !== "Active" && status !== "Inactive") {
            return json({ error: "Account status must be Active or Inactive." }, 400);
        }
        if (userId === actor.id && status === "Inactive") {
            return json({ error: "You cannot deactivate your own account." }, 400);
        }

        const { data: target } = await admin.auth.admin.getUserById(userId);
        if (target && target.user) {
            await admin.auth.admin.updateUserById(userId, {
                ban_duration: status === "Inactive" ? "876000h" : "none"
            });
        }

        const { error: profileUpdateError } = await admin.from("users")
            .update({ status })
            .eq("user_id", userId);

        if (profileUpdateError) {
            return json({ error: `User status update failed: ${profileUpdateError.message}` }, 500);
        }

        await admin.from("activity_logs").insert({
            user_id: actor.id,
            org_id: profile.org_id,
            action: status === "Active" ? "user_activated" : "user_deactivated",
            details: `User account (${profile.first_name || ""} ${profile.last_name || ""}) marked as ${status.toLowerCase()}`,
            module: "users",
            logged_at: new Date().toISOString()
        });

        return json({ user_id: userId, status });
    }

    return json({ error: "Unsupported account management action." }, 400);
});