// Authentication, Role-Based Access & Admin User Management (auth.js)

(function () {
  const esc = window.escapeHtml;
  let currentUser = null;

  // ---------------------------------------------------------------- access control
  function applyAccess() {
    Roles.set(currentUser ? currentUser.role : "guest");
    const role = Roles.get();
    document.body.dataset.role = role;

    // Navigation: hide what a role can never use; lock what needs an account
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      const view = btn.dataset.view;
      const minRole = btn.dataset.minRole || "guest";
      const allowed = Roles.canView(view);
      btn.classList.toggle("hidden", !allowed && minRole === "admin");
      btn.classList.toggle("locked", !allowed && minRole === "member");
      btn.title = !allowed && minRole === "member" ? "Sign in to unlock" : "";
    });

    // In-page features gated by capability (data-cap="camera", "batch", ...)
    document.querySelectorAll("[data-cap]").forEach((el) => {
      const ok = Roles.can(el.dataset.cap);
      if (el.classList.contains("lock-note") || el.classList.contains("lock-badge")) {
        el.classList.toggle("hidden", ok);
      } else {
        el.classList.toggle("locked", !ok);
        if ("disabled" in el) {
          if (!ok) el.disabled = true;
          else if (!el.dataset.keepState) el.disabled = false;
        }
      }
    });

    // Role-specific blocks (data-show-roles="member admin")
    document.querySelectorAll("[data-show-roles]").forEach((el) => {
      el.classList.toggle("hidden", !el.dataset.showRoles.split(" ").includes(role));
    });

    // If the open view is no longer allowed (e.g. after sign-out), go back to the dashboard
    const open = document.querySelector(".view-section:not(.hidden)");
    if (open && !Roles.canView(open.id)) window.AppUI?.switchView(Roles.defaultView());

    document.dispatchEvent(new CustomEvent("rolechange", { detail: { role, user: currentUser } }));
  }

  // ---------------------------------------------------------------- top bar
  function renderAuthBar() {
    const statusBadge = document.getElementById("db-status-badge");
    if (statusBadge) {
      statusBadge.textContent = window.DB.isSupabase ? "Supabase: Connected" : "Local Mode (demo data)";
      statusBadge.className = window.DB.isSupabase ? "badge badge-success" : "badge badge-warn";
    }

    const userArea = document.getElementById("auth-user-area");
    if (!userArea) return;

    if (currentUser) {
      userArea.innerHTML = `
        <span class="user-pill" title="${esc(currentUser.email)}">
          <strong>${esc(currentUser.full_name)}</strong>
          <span class="role-tag role-${esc(currentUser.role)}">${esc(currentUser.role.toUpperCase())}</span>
        </span>
        <button type="button" class="btn btn-sm btn-outline" id="btn-logout">Sign Out</button>`;
      document.getElementById("btn-logout").addEventListener("click", async () => {
        await window.DB.signOut();
        currentUser = null;
        refreshAll();
        window.AppUI?.toast("Signed out. You are now browsing as a guest.", "info");
      });
    } else {
      userArea.innerHTML = `
        <span class="user-pill"><strong>Guest</strong><span class="role-tag role-guest">GUEST</span></span>
        <button type="button" class="btn btn-sm btn-outline" id="btn-open-login">Sign In</button>
        <button type="button" class="btn btn-sm btn-primary" id="btn-open-register">Create Account</button>`;
      document.getElementById("btn-open-login").addEventListener("click", () => openAuthModal("login"));
      document.getElementById("btn-open-register").addEventListener("click", () => openAuthModal("register"));
    }
  }

  function refreshAll() {
    renderAuthBar();
    applyAccess();
    const open = document.querySelector(".view-section:not(.hidden)");
    if (open) window.AppUI?.switchView(open.id); // re-render the visible view with the new role
  }

  // ---------------------------------------------------------------- modal
  function openAuthModal(tab = "login", message = "") {
    const modal = document.getElementById("auth-modal");
    if (!modal) return;
    modal.classList.remove("hidden");
    switchAuthTab(tab);
    if (message) showAuthMessage(message, "info");
    setTimeout(() => document.getElementById(tab === "login" ? "login-email" : "reg-name")?.focus(), 50);
  }
  function closeAuthModal() {
    document.getElementById("auth-modal")?.classList.add("hidden");
    document.getElementById("form-login")?.reset();
    document.getElementById("form-register")?.reset();
  }
  function switchAuthTab(tab) {
    const isLogin = tab === "login";
    document.getElementById("form-login")?.classList.toggle("hidden", !isLogin);
    document.getElementById("form-register")?.classList.toggle("hidden", isLogin);
    document.getElementById("tab-login")?.classList.toggle("active", isLogin);
    document.getElementById("tab-register")?.classList.toggle("active", !isLogin);
    document.getElementById("auth-error")?.classList.add("hidden");
  }
  function showAuthMessage(msg, kind = "danger") {
    const box = document.getElementById("auth-error");
    if (!box) return;
    box.textContent = msg;
    box.className = `alert-banner alert-${kind}`;
  }
  function setBusy(form, busy) {
    const btn = form.querySelector('button[type="submit"]');
    if (!btn) return;
    btn.disabled = busy;
    if (busy) { btn.dataset.label = btn.textContent; btn.textContent = "Please wait..."; }
    else if (btn.dataset.label) btn.textContent = btn.dataset.label;
  }

  function renderDemoHint() {
    const hint = document.getElementById("local-demo-hint");
    if (!hint) return;
    if (window.DB.isSupabase) { hint.classList.add("hidden"); return; }
    const rows = window.DB.localDemoAccounts
      .map((a) => `<li><code>${esc(a.email)}</code> / <code>${esc(a.password)}</code> <span class="role-tag role-${a.role}">${a.role.toUpperCase()}</span> <button type="button" class="btn btn-xs btn-outline fill-demo" data-email="${esc(a.email)}" data-pw="${esc(a.password)}">Fill</button></li>`)
      .join("");
    hint.innerHTML = `<strong>Local demo mode</strong> — Supabase is not configured, so accounts live in this browser only. Demo logins:<ul>${rows}</ul>`;
    hint.classList.remove("hidden");
    hint.querySelectorAll(".fill-demo").forEach((b) =>
      b.addEventListener("click", () => {
        document.getElementById("login-email").value = b.dataset.email;
        document.getElementById("login-password").value = b.dataset.pw;
      })
    );
  }

  // ---------------------------------------------------------------- user management (admin)
  async function renderUsersTable() {
    const tbody = document.getElementById("users-tbody");
    const countLabel = document.getElementById("users-count-label");
    if (!tbody) return;
    if (!Roles.can("manageUsers")) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">Administrator access required.</td></tr>`;
      return;
    }

    try {
      const [users, detections] = await Promise.all([window.DB.listUsers(), window.DB.listDetections()]);
      const admins = users.filter((u) => u.role === "admin").length;
      if (countLabel) countLabel.textContent = `${users.length} account(s) · ${admins} admin(s)`;

      if (users.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">No registered users yet.</td></tr>`;
        return;
      }

      tbody.innerHTML = users
        .map((u) => {
          const runs = detections.filter((d) => d.user_id === u.id).length;
          const active = u.is_active !== false;
          const isSelf = currentUser && u.id === currentUser.id;
          return `
          <tr>
            <td><strong>${esc(u.full_name)}</strong>${isSelf ? ' <span class="badge badge-info">You</span>' : ""}</td>
            <td>${esc(u.email)}</td>
            <td>
              <select class="inline-select user-role-select" data-id="${esc(u.id)}" ${isSelf ? "disabled" : ""}>
                <option value="member" ${u.role === "member" ? "selected" : ""}>member</option>
                <option value="admin" ${u.role === "admin" ? "selected" : ""}>admin</option>
              </select>
            </td>
            <td><span class="badge ${active ? "badge-success" : "badge-danger"}">${active ? "Active" : "Deactivated"}</span></td>
            <td>${runs}</td>
            <td>
              <button type="button" class="btn btn-xs btn-outline toggle-active-btn" data-id="${esc(u.id)}" data-active="${active}" ${isSelf ? "disabled" : ""}>
                ${active ? "Deactivate" : "Activate"}
              </button>
            </td>
          </tr>`;
        })
        .join("");

      tbody.querySelectorAll(".user-role-select").forEach((sel) =>
        sel.addEventListener("change", async (e) => {
          try {
            await window.DB.updateUser(e.target.dataset.id, { role: e.target.value });
            window.AppUI?.toast("User role updated.", "success");
          } catch (err) {
            window.AppUI?.toast(err.message, "error");
          }
          renderUsersTable();
        })
      );
      tbody.querySelectorAll(".toggle-active-btn").forEach((btn) =>
        btn.addEventListener("click", async (e) => {
          const next = e.currentTarget.dataset.active !== "true";
          try {
            await window.DB.updateUser(e.currentTarget.dataset.id, { is_active: next });
            window.AppUI?.toast(`Account ${next ? "activated" : "deactivated"}.`, "info");
          } catch (err) {
            window.AppUI?.toast(err.message, "error");
          }
          renderUsersTable();
        })
      );
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">Error loading users: ${esc(err.message)}</td></tr>`;
    }
  }

  // ---------------------------------------------------------------- init
  async function initAuth() {
    try {
      currentUser = await window.DB.getCurrentUser();
    } catch {
      currentUser = null;
    }
    renderAuthBar();
    applyAccess();
    renderDemoHint();
        if (currentUser && window.DB.lastProfileError) {
      window.AppUI?.toast("Could not read your role from the database (" + window.DB.lastProfileError + "). Showing Member access.", "error");
    }
    document.getElementById("btn-close-auth")?.addEventListener("click", closeAuthModal);
    document.getElementById("auth-modal")?.addEventListener("click", (e) => {
      if (e.target.id === "auth-modal") closeAuthModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeAuthModal();
    });
    document.getElementById("tab-login")?.addEventListener("click", () => switchAuthTab("login"));
    document.getElementById("tab-register")?.addEventListener("click", () => switchAuthTab("register"));
    document.querySelectorAll("[data-open-auth]").forEach((b) =>
      b.addEventListener("click", () => openAuthModal(b.dataset.openAuth))
    );

    const loginForm = document.getElementById("form-login");
    loginForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = document.getElementById("login-email").value.trim();
      const password = document.getElementById("login-password").value;
      if (!email || !password) return showAuthMessage("Please enter both email and password.");
      setBusy(loginForm, true);
      try {
        currentUser = await window.DB.signIn({ email, password });
        closeAuthModal();
        refreshAll();
        window.AppUI?.toast(`Welcome back, ${currentUser.full_name}!`, "success");
                if (window.DB.lastProfileError) {
          window.AppUI?.toast("Could not read your role from the database: " + window.DB.lastProfileError, "error");
        }
      } catch (err) {
        showAuthMessage(err.message);
      } finally {
        setBusy(loginForm, false);
      }
    });

    const regForm = document.getElementById("form-register");
    regForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fullName = document.getElementById("reg-name").value.trim();
      const email = document.getElementById("reg-email").value.trim();
      const password = document.getElementById("reg-password").value;
      const confirm = document.getElementById("reg-confirm").value;
      if (password !== confirm) return showAuthMessage("Passwords do not match.");
      setBusy(regForm, true);
      try {
        const { user, needsConfirmation } = await window.DB.signUp({ fullName, email, password });
        if (needsConfirmation) {
          switchAuthTab("login");
          showAuthMessage("Account created! Check your email to confirm it, then sign in.", "success");
          return;
        }
        currentUser = user;
        closeAuthModal();
        refreshAll();
        window.AppUI?.toast(`Account created. Welcome, ${fullName}!`, "success");
      } catch (err) {
        showAuthMessage(err.message);
      } finally {
        setBusy(regForm, false);
      }
    });
  }

  window.AuthController = {
    initAuth,
    renderUsersTable,
    openAuthModal,
    getUser: () => currentUser
  };
})();
