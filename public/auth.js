// User Authentication & Admin User Management Controller (auth.js)

(function () {
  let currentUser = null;

  function renderAuthBar() {
    const statusBadge = document.getElementById("db-status-badge");
    if (statusBadge) {
      statusBadge.textContent = window.DB.isSupabase
        ? "Supabase DB: Connected"
        : "Database: Local Mode (Configure config.js)";
      statusBadge.className = window.DB.isSupabase ? "badge badge-success" : "badge badge-warn";
    }

    const userArea = document.getElementById("auth-user-area");
    if (!userArea) return;

    if (currentUser) {
      userArea.innerHTML = `
        <span class="user-pill" title="${currentUser.email}">
          <strong>${currentUser.full_name}</strong>
          <span class="role-tag role-${currentUser.role}">${currentUser.role.toUpperCase()}</span>
        </span>
        <button type="button" class="btn btn-sm btn-outline" id="btn-logout">Sign Out</button>
      `;
      document.getElementById("btn-logout").addEventListener("click", async () => {
        await window.DB.signOut();
        currentUser = null;
        renderAuthBar();
        window.AppUI?.toast("Signed out successfully.", "info");
      });
    } else {
      userArea.innerHTML = `
        <button type="button" class="btn btn-sm btn-primary" id="btn-open-auth">Sign In / Register</button>
      `;
      document.getElementById("btn-open-auth").addEventListener("click", () => {
        openAuthModal("login");
      });
    }
  }

  function openAuthModal(tab = "login") {
    const modal = document.getElementById("auth-modal");
    if (!modal) return;
    modal.classList.remove("hidden");
    switchAuthTab(tab);
  }

  function closeAuthModal() {
    const modal = document.getElementById("auth-modal");
    if (modal) modal.classList.add("hidden");
  }

  function switchAuthTab(tab) {
    const loginForm = document.getElementById("form-login");
    const regForm = document.getElementById("form-register");
    const tabLogin = document.getElementById("tab-login");
    const tabReg = document.getElementById("tab-register");
    const errBox = document.getElementById("auth-error");
    if (errBox) errBox.classList.add("hidden");

    if (tab === "login") {
      loginForm.classList.remove("hidden");
      regForm.classList.add("hidden");
      tabLogin.classList.add("active");
      tabReg.classList.remove("active");
    } else {
      loginForm.classList.add("hidden");
      regForm.classList.remove("hidden");
      tabLogin.classList.remove("active");
      tabReg.classList.add("active");
    }
  }

  function showAuthError(msg) {
    const errBox = document.getElementById("auth-error");
    if (!errBox) return;
    errBox.textContent = msg;
    errBox.classList.remove("hidden");
  }

  async function renderUsersTable() {
    const tbody = document.getElementById("users-tbody");
    const countLabel = document.getElementById("users-count-label");
    if (!tbody) return;

    try {
      const [users, detections] = await Promise.all([
        window.DB.listUsers(),
        window.DB.listDetections()
      ]);

      if (countLabel) countLabel.textContent = `${users.length} registered user(s)`;

      if (users.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">No registered users yet.</td></tr>`;
        return;
      }

      tbody.innerHTML = users
        .map((u) => {
          const runCount = detections.filter(
            (d) => (d.user_email || "").toLowerCase() === (u.email || "").toLowerCase()
          ).length;
          const active = u.is_active !== false;
          return `
            <tr>
              <td><strong>${u.full_name}</strong></td>
              <td>${u.email}</td>
              <td>
                <select class="inline-select user-role-select" data-id="${u.id}">
                  <option value="user" ${u.role === "user" ? "selected" : ""}>user</option>
                  <option value="admin" ${u.role === "admin" ? "selected" : ""}>admin</option>
                </select>
              </td>
              <td>
                <span class="badge ${active ? "badge-success" : "badge-danger"}">
                  ${active ? "Active" : "Deactivated"}
                </span>
              </td>
              <td>${runCount}</td>
              <td>
                <button type="button" class="btn btn-xs btn-outline toggle-active-btn" data-id="${u.id}" data-active="${active}">
                  ${active ? "Deactivate" : "Activate"}
                </button>
              </td>
            </tr>
          `;
        })
        .join("");

      tbody.querySelectorAll(".user-role-select").forEach((sel) => {
        sel.addEventListener("change", async (e) => {
          try {
            await window.DB.updateUser(e.target.dataset.id, { role: e.target.value });
            window.AppUI?.toast("User role updated.", "success");
            renderAuthBar();
            renderUsersTable();
          } catch (err) {
            window.AppUI?.toast(err.message, "error");
          }
        });
      });

      tbody.querySelectorAll(".toggle-active-btn").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          const nextActive = e.target.dataset.active !== "true";
          try {
            await window.DB.updateUser(e.target.dataset.id, { is_active: nextActive });
            window.AppUI?.toast(`Account ${nextActive ? "activated" : "deactivated"}.`, "info");
            renderUsersTable();
          } catch (err) {
            window.AppUI?.toast(err.message, "error");
          }
        });
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">Error loading users: ${err.message}</td></tr>`;
    }
  }

  async function initAuth() {
    currentUser = await window.DB.getCurrentUser();
    renderAuthBar();

    document.getElementById("btn-close-auth")?.addEventListener("click", closeAuthModal);
    document.getElementById("tab-login")?.addEventListener("click", () => switchAuthTab("login"));
    document.getElementById("tab-register")?.addEventListener("click", () => switchAuthTab("register"));

    document.getElementById("form-login")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = document.getElementById("login-email").value.trim();
      const password = document.getElementById("login-password").value;
      if (!email || !password) return showAuthError("Please enter both email and password.");

      try {
        currentUser = await window.DB.signIn({ email, password });
        closeAuthModal();
        renderAuthBar();
        renderUsersTable();
        window.AppUI?.toast(`Welcome back, ${currentUser.full_name}!`, "success");
      } catch (err) {
        showAuthError(err.message);
      }
    });

    document.getElementById("btn-demo-admin")?.addEventListener("click", async () => {
      currentUser = await window.DB.signInDemoAdmin();
      closeAuthModal();
      renderAuthBar();
      renderUsersTable();
      window.AppUI?.toast(`Signed in as ${currentUser.full_name} (Admin)`, "success");
    });

    document.getElementById("form-register")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fullName = document.getElementById("reg-name").value.trim();
      const email = document.getElementById("reg-email").value.trim();
      const password = document.getElementById("reg-password").value;
      const role = document.getElementById("reg-role").value;

      if (!fullName || !email || password.length < 6) {
        return showAuthError("Enter your full name, valid email, and a password (min 6 chars).");
      }

      try {
        currentUser = await window.DB.signUp({ fullName, email, password, role });
        closeAuthModal();
        renderAuthBar();
        renderUsersTable();
        window.AppUI?.toast(`Account created for ${fullName}!`, "success");
      } catch (err) {
        showAuthError(err.message);
      }
    });
  }

  window.AuthController = {
    initAuth,
    renderUsersTable,
    getUser: () => currentUser
  };
})();
