import { supabase } from "./supabase.js";

const registerForm = document.getElementById("registerForm");
const registerButton = document.getElementById("registerButton");
const otpForm = document.getElementById("otpForm");
const otpCodeInput = document.getElementById("otpCode");
const otpTargetHint = document.getElementById("otpTargetHint");
const verifyOtpButton = document.getElementById("verifyOtpButton");
const resendOtpButton = document.getElementById("resendOtpButton");
const changeEmailButton = document.getElementById("changeEmailButton");
const messageBox = document.getElementById("registerMessage");

let pendingAccount = null;

function showMessage(text, type = "error") {
    if (!messageBox) return;
    messageBox.textContent = text;
    messageBox.className = `auth-message ${type}`;
    messageBox.hidden = false;
}

function hideMessage() {
    if (!messageBox) return;
    messageBox.hidden = true;
    messageBox.textContent = "";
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

// Keep OTP input strictly numeric (max 6 digits)
if (otpCodeInput) {
    otpCodeInput.addEventListener("input", () => {
        otpCodeInput.value = otpCodeInput.value.replace(/\D/g, "").slice(0, 6);
    });
}

// STEP 1: Submit registration details -> Send 6-digit code to Gmail
if (registerForm) {
    registerForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        hideMessage();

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
        registerButton.textContent = "Sending verification code...";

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
        registerButton.innerHTML = "Send Verification Code &rsaquo;";

        if (error) {
            showMessage(error.message, "error");
            return;
        }

        // If Supabase detects an already registered & confirmed user, identities array is empty
        if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
            showMessage("This email is already registered. Please sign in instead.", "error");
            return;
        }

        pendingAccount = {
            fullName,
            firstName,
            lastName,
            userName,
            email
        };

        // Switch UI to Step 2 (6-Digit OTP Verification)
        registerForm.hidden = true;
        otpForm.hidden = false;
        if (otpTargetHint) {
            otpTargetHint.textContent = `We sent a 6-digit confirmation code to ${email}. Check your Inbox or Spam folder.`;
        }
        otpCodeInput.value = "";
        otpCodeInput.focus();

        showMessage("Verification code sent! Enter the 6-digit code from your Gmail to complete registration.", "success");
    });
}

// STEP 2: Verify 6-digit Gmail OTP -> Create profile in users table -> Redirect
if (otpForm) {
    otpForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        hideMessage();

        if (!pendingAccount) {
            showMessage("Session expired. Please enter your registration details again.", "error");
            otpForm.hidden = true;
            registerForm.hidden = false;
            return;
        }

        const token = otpCodeInput.value.trim();
        if (!/^\d{6}$/.test(token)) {
            showMessage("Please enter the exact 6-digit numeric code sent to your Gmail.", "error");
            return;
        }

        verifyOtpButton.disabled = true;
        verifyOtpButton.textContent = "Verifying code...";

        const { data, error } = await supabase.auth.verifyOtp({
            email: pendingAccount.email,
            token,
            type: "signup"
        });

        if (error) {
            verifyOtpButton.disabled = false;
            verifyOtpButton.innerHTML = "Verify &amp; Complete Account &rsaquo;";
            showMessage(error.message || "Invalid or expired 6-digit code. Please try again.", "error");
            return;
        }

        const userId = data?.user?.id;
        if (userId) {
            const { error: profileError } = await supabase.from("users").upsert({
                user_id: userId,
                first_name: pendingAccount.firstName,
                last_name: pendingAccount.lastName,
                user_name: pendingAccount.userName,
                email: pendingAccount.email,
                status: "Active"
            }, { onConflict: "user_id" });

            if (profileError) {
                console.warn("Users table upsert note:", profileError.message);
            }
        }

        verifyOtpButton.disabled = false;
        verifyOtpButton.innerHTML = "Verify &amp; Complete Account &rsaquo;";

        showMessage("Gmail verified and account created! Redirecting to dashboard...", "success");
        setTimeout(() => {
            window.location.href = "dashboard.html";
        }, 1200);
    });
}

// Resend 6-digit code
if (resendOtpButton) {
    resendOtpButton.addEventListener("click", async () => {
        if (!pendingAccount) return;
        hideMessage();
        resendOtpButton.disabled = true;
        resendOtpButton.textContent = "Sending...";

        const { error } = await supabase.auth.resend({
            type: "signup",
            email: pendingAccount.email
        });

        resendOtpButton.disabled = false;
        resendOtpButton.textContent = "Resend 6-digit code";

        if (error) {
            showMessage(error.message, "error");
            return;
        }

        showMessage(`A new 6-digit code was sent to ${pendingAccount.email}.`, "success");
    });
}

// Back to Step 1 if user mistyped their Gmail
if (changeEmailButton) {
    changeEmailButton.addEventListener("click", () => {
        hideMessage();
        otpForm.hidden = true;
        registerForm.hidden = false;
    });
}

if (window.lucide) {
    window.lucide.createIcons();
}