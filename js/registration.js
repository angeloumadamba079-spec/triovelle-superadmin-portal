import { supabase } from "./supabase.js";

const registerForm = document.getElementById("registerForm");
const registerButton = document.getElementById("registerButton");
const messageBox = document.getElementById("registerMessage");

function showMessage(text, type = "error") {
    if (!messageBox) return;
    messageBox.textContent = text;
    messageBox.className = `auth-message ${type}`;
    messageBox.hidden = false;
}

// Show / hide password toggle
document.querySelectorAll(".auth-toggle-pw").forEach(btn => {
    btn.addEventListener("click", () => {
        const targetId = btn.getAttribute("data-target");
        const input = document.getElementById(targetId);
        if (!input) return;

        const isPassword = input.type === "password";
        input.type = isPassword ? "text" : "password";
        btn.innerHTML = `<i data-lucide="${isPassword ? "eye-off" : "eye"}"></i>`;
        if (window.lucide) window.lucide.createIcons();
    });
});

if (registerForm) {
    registerForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        messageBox.hidden = true;

        const fullName = document.getElementById("fullName").value.trim();
        const email = document.getElementById("email").value.trim().toLowerCase();
        const password = document.getElementById("password").value;
        const confirmPassword = document.getElementById("confirmPassword").value;

        if (password !== confirmPassword) {
            showMessage("Passwords do not match. Please check and try again.", "error");
            return;
        }

        const nameParts = fullName.split(/\s+/).filter(Boolean);
        const firstName = nameParts[0] || fullName;
        const lastName = nameParts.slice(1).join(" ") || "";
        const userName = email.split("@")[0];

        registerButton.disabled = true;
        registerButton.textContent = "Creating account...";

        const { data, error } = await supabase.auth.signUp({
            email,
            password,
            options: {
                data: {
                    full_name: fullName,
                    first_name: firstName,
                    last_name: lastName,
                    user_name: userName
                }
            }
        });

        registerButton.disabled = false;
        registerButton.innerHTML = "Create Account &rsaquo;";

        if (error) {
            showMessage(error.message, "error");
            return;
        }

        if (data?.user && data?.session) {
            await supabase.from("users").upsert({
                user_id: data.user.id,
                first_name: firstName,
                last_name: lastName,
                user_name: userName,
                email,
                status: "Active"
            }, { onConflict: "user_id" });
        }

        if (data?.user && !data?.session) {
            showMessage("Account created! Please check your email inbox to confirm your address before signing in.", "success");
            registerForm.reset();
        } else {
            showMessage("Account created successfully! Redirecting to dashboard...", "success");
            setTimeout(() => {
                window.location.href = "dashboard.html";
            }, 1200);
        }
    });
}

if (window.lucide) {
    window.lucide.createIcons();
}