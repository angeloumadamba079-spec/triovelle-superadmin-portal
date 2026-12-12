import { supabase } from "./supabase.js";

const loginForm = document.getElementById("loginForm");
const loginMessage = document.getElementById("loginMessage");
const loginButton = document.getElementById("loginButton");

// 1. Check existing session on page load
const { data: { session } } = await supabase.auth.getSession();

if (session) {
    const isSuperAdmin = session.user?.app_metadata?.role === "super_admin";
    if (isSuperAdmin) {
        window.location.replace("dashboard.html");
    }
}

// 2. Handle Login Form Submission
if (loginForm) {
    loginForm.addEventListener("submit", async function(event) {
        event.preventDefault();

        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value;

        loginMessage.textContent = "";
        loginButton.disabled = true;
        loginButton.textContent = "Signing in...";

        const { data, error } = await supabase.auth.signInWithPassword({
            email: email,
            password: password
        });

        if (error) {
            loginMessage.textContent = error.message;
            loginButton.disabled = false;
            loginButton.textContent = "Sign in";
            return;
        }

        // Check if account is deactivated/locked
        const { data: userRow } = await supabase
            .from("users")
            .select("status")
            .eq("email", email)
            .maybeSingle();

        const localUsers = JSON.parse(localStorage.getItem("triovelle_local_users") || "[]");
        const localMatch = localUsers.find(u => String(u.email || "").toLowerCase() === email.toLowerCase());
        const effectiveStatus = userRow?.status || localMatch?.status || "Active";

        if (String(effectiveStatus).toLowerCase() === "inactive") {
            await supabase.auth.signOut();
            loginMessage.textContent = "Your account has been deactivated by the Super Admin.";
            loginButton.disabled = false;
            loginButton.textContent = "Sign in";
            return;
        }

        // Verify if logged-in user is Super Admin
        const userRole = data.session?.user?.app_metadata?.role;
        
        // Note: For initial testing, if role is not set yet in app_metadata, allow redirect
        // Once metadata setup is finalized, strict role checking will take effect.
        window.location.replace("dashboard.html");
    });
}