import { supabase } from "./supabase.js";
import { renderTopbarUserProfile, resolveSessionDisplayName } from "./module-core.js";

const settingsForm = document.getElementById("settingsForm");
const settingsMessage = document.getElementById("settingsMessage");
const settingsSaveBanner = document.getElementById("settingsSaveBanner");
const lastSettingsSavedText = document.getElementById("lastSettingsSavedText");
const cancelSettingsBtn = document.getElementById("cancelSettings");

const updatePasswordBtn = document.getElementById("updatePasswordButton");
const newPasswordInput = document.getElementById("newPasswordInput");
const confirmPasswordInput = document.getElementById("confirmPasswordInput");
const passwordFeedback = document.getElementById("passwordFeedback");

const openHelpCenterLink = document.getElementById("openHelpCenterLink");
const helpCenterModal = document.getElementById("helpCenterModal");
const helpCenterClose = document.getElementById("helpCenterClose");
const helpCenterDone = document.getElementById("helpCenterDone");

const LAST_SAVED_KEY = "triovelle_settings_last_saved";
const STORAGE_KEY = "triovelle_system_settings";

const LOCKED_CORPORATION_INFO = {
    company_name: "TRIOVELLE Holdings Corporation",
    trade_name_dba: "TRIOVELLE",
    date_of_incorporation: "March 8, 2021",
    primary_purpose:
        "To invest in, acquire, hold, and manage equity shares and strategic operations of subsidiary enterprises across the beauty and personal care (Glowelle Beauty & Care), fresh seafood distribution (Sariwa Seafoods), and food service (KantoBites) industries—driven by a heartfelt commitment to nurture diverse homegrown Filipino businesses, empower local communities, uplift everyday livelihoods, and deliver trusted, quality experiences to every household we serve through centralized governance, financial stewardship, and shared technological innovation."
};

function showMessage(text, type = "success") {
    if (settingsMessage) {
        settingsMessage.textContent = text;
        settingsMessage.className = `module-message ${type}`;
        settingsMessage.hidden = false;
    }
    if (settingsSaveBanner) {
        settingsSaveBanner.textContent = text;
        settingsSaveBanner.className = `org-message ${type}`;
    }
}

function clearMessage() {
    if (settingsMessage) {
        settingsMessage.textContent = "";
        settingsMessage.className = "module-message";
        settingsMessage.hidden = true;
    }
    if (settingsSaveBanner) {
        settingsSaveBanner.textContent = "";
        settingsSaveBanner.className = "org-message";
    }
}

function setPasswordFeedback(text, type = "success") {
    if (!passwordFeedback) return;
    passwordFeedback.textContent = text;
    passwordFeedback.className = `module-message ${type}`;
    passwordFeedback.hidden = false;
}

function updateLastSavedLabel(isoString = null) {
    if (!lastSettingsSavedText) return;
    const raw = isoString || localStorage.getItem(LAST_SAVED_KEY);
    if (!raw) {
        lastSettingsSavedText.textContent = "Last saved: Never";
        return;
    }
    const parsed = new Date(raw);
    lastSettingsSavedText.textContent = Number.isNaN(parsed.getTime())
        ? `Last saved: ${raw}`
        : `Last saved: ${parsed.toLocaleString()}`;
}

function renderIcons() {
    if (window.lucide) {
        window.lucide.createIcons();
    }
}

function loadLocalSettings() {
    const defaults = {
        ...LOCKED_CORPORATION_INFO,
        hq_street: "",
        hq_barangay: "",
        hq_city: "",
        hq_province: "",
        hq_zip_code: "",
        official_email: "",
        official_phone: "",
        display_name: "",
        require_mfa: false,
        session_alerts: true
    };

    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return defaults;
    try {
        return {
            ...defaults,
            ...JSON.parse(saved),
            ...LOCKED_CORPORATION_INFO
        };
    } catch {
        return defaults;
    }
}

function enforceLockedCorpFields() {
    if (!settingsForm) return;
    Object.entries(LOCKED_CORPORATION_INFO).forEach(([key, value]) => {
        const field = settingsForm.elements[key];
        if (!field) return;
        field.value = value;
        field.readOnly = true;
    });
}

function populateForm(data) {
    if (!settingsForm) return;
    Object.entries(data).forEach(([key, value]) => {
        const field = settingsForm.elements[key];
        if (!field) return;
        if (field.type === "checkbox") {
            field.checked = Boolean(value);
        } else {
            field.value = value || "";
        }
    });
    enforceLockedCorpFields();
}

function setHelpCenterOpen(isOpen) {
    if (!helpCenterModal) return;
    helpCenterModal.hidden = !isOpen;
    helpCenterModal.classList.toggle("open", isOpen);
    helpCenterModal.style.display = isOpen ? "flex" : "none";
    renderIcons();
}

if (openHelpCenterLink) {
    openHelpCenterLink.addEventListener("click", (e) => {
        e.preventDefault();
        setHelpCenterOpen(true);
    });
}

if (helpCenterClose) {
    helpCenterClose.addEventListener("click", () => setHelpCenterOpen(false));
}

if (helpCenterDone) {
    helpCenterDone.addEventListener("click", () => setHelpCenterOpen(false));
}

if (helpCenterModal) {
    helpCenterModal.addEventListener("click", (e) => {
        if (e.target === helpCenterModal) {
            setHelpCenterOpen(false);
        }
    });
}

document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && helpCenterModal && !helpCenterModal.hidden) {
        setHelpCenterOpen(false);
    }
});

if (updatePasswordBtn) {
    updatePasswordBtn.addEventListener("click", async () => {
        const newPassword = newPasswordInput ? newPasswordInput.value : "";
        const confirmPassword = confirmPasswordInput ? confirmPasswordInput.value : "";

        if (newPassword.length < 8) {
            setPasswordFeedback("New password must be at least 8 characters long.", "error");
            return;
        }
        if (newPassword !== confirmPassword) {
            setPasswordFeedback("New password and confirm password do not match.", "error");
            return;
        }

        updatePasswordBtn.disabled = true;
        updatePasswordBtn.textContent = "Updating...";

        try {
            const { error } = await supabase.auth.updateUser({ password: newPassword });
            if (error) throw error;

            if (newPasswordInput) newPasswordInput.value = "";
            if (confirmPasswordInput) confirmPasswordInput.value = "";
            setPasswordFeedback("Password updated successfully.");
        } catch (err) {
            setPasswordFeedback(`Failed to update password: ${err.message}`, "error");
        } finally {
            updatePasswordBtn.disabled = false;
            updatePasswordBtn.textContent = "Update Password";
        }
    });
}

async function loadSettings() {
    clearMessage();
    updateLastSavedLabel();
    renderIcons();

    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;

    const localData = loadLocalSettings();
    const sessionName = resolveSessionDisplayName(session, "");

    if (user && settingsForm) {
        if (settingsForm.elements["email"]) {
            settingsForm.elements["email"].value = user.email || "";
        }
        const resolvedName = sessionName || localData.display_name || user.email?.split("@")[0] || "";
        if (settingsForm.elements["display_name"]) {
            settingsForm.elements["display_name"].value = resolvedName;
        }
        localData.display_name = resolvedName;
    }

    populateForm(localData);

    const activeName =
        sessionName ||
        localData.display_name ||
        user?.email?.split("@")[0] ||
        "Super Admin";
    renderTopbarUserProfile(activeName, "Super Admin");
    renderIcons();
}

if (settingsForm) {
    settingsForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        clearMessage();

        const formData = new FormData(settingsForm);
        const settingsPayload = {
            ...LOCKED_CORPORATION_INFO,
            hq_street: String(formData.get("hq_street") || "").trim(),
            hq_barangay: String(formData.get("hq_barangay") || "").trim(),
            hq_city: String(formData.get("hq_city") || "").trim(),
            hq_province: String(formData.get("hq_province") || "").trim(),
            hq_zip_code: String(formData.get("hq_zip_code") || "").trim(),
            official_email: String(formData.get("official_email") || "").trim(),
            official_phone: String(formData.get("official_phone") || "").trim(),
            display_name: String(formData.get("display_name") || "").trim(),
            require_mfa: formData.get("require_mfa") === "on",
            session_alerts: formData.get("session_alerts") === "on"
        };

        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(settingsPayload));

            const { data: { session } } = await supabase.auth.getSession();
            if (session?.user && settingsPayload.display_name) {
                const nameParts = settingsPayload.display_name.split(/\s+/).filter(Boolean);
                await supabase.auth.updateUser({
                    data: {
                        full_name: settingsPayload.display_name,
                        display_name: settingsPayload.display_name,
                        first_name: nameParts[0] || settingsPayload.display_name,
                        last_name: nameParts.slice(1).join(" ") || ""
                    }
                });
            }

            if (settingsPayload.display_name) {
                renderTopbarUserProfile(settingsPayload.display_name, "Super Admin");
            }

            const nowIso = new Date().toISOString();
            localStorage.setItem(LAST_SAVED_KEY, nowIso);
            updateLastSavedLabel(nowIso);
            enforceLockedCorpFields();
            showMessage("Settings updated successfully.");
        } catch (err) {
            showMessage(`Failed to save settings: ${err.message}`, "error");
        }
    });
}

if (cancelSettingsBtn) {
    cancelSettingsBtn.addEventListener("click", () => {
        loadSettings();
        showMessage("Changes reverted to saved settings.", "error");
    });
}

await loadSettings();