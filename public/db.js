// Unified Database & Persistence Layer (db.js)
// Uses Supabase (PostgreSQL + Auth) when public/config.js has real keys.
// Otherwise falls back to a browser-only LocalStorage engine so the whole site still works for demos.
// All access rules (who can read/write what) are enforced HERE and again by Supabase RLS.

(function () {
  const cfg = window.APP_CONFIG || {};
  const hasSupabaseKeys =
    typeof window.supabase !== "undefined" &&
    cfg.SUPABASE_URL &&
    cfg.SUPABASE_URL.startsWith("https://") &&
    !cfg.SUPABASE_URL.includes("YOUR_SUPABASE") &&
    cfg.SUPABASE_ANON_KEY &&
    !cfg.SUPABASE_ANON_KEY.includes("YOUR_SUPABASE");

  const client = hasSupabaseKeys
    ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)
    : null;

  // LocalStorage keys (v3: passwords are now stored as salted hashes)
  const LS_USERS = "cvlab_users_v3";
  const LS_SESSION = "cvlab_session_v3";
  const LS_DETECTIONS = "cvlab_detections_v3";
  const LS_FEEDBACK = "cvlab_feedback_v3";

  // Demo accounts that exist only in Local Mode (never used with Supabase)
  const LOCAL_DEMO_ACCOUNTS = [
    { full_name: "Kurt Benedict B. Donadio", email: "admin@demo.local", password: "Admin@123", role: "admin" },
    { full_name: "Demo Member", email: "member@demo.local", password: "Member@123", role: "member" }
  ];

  function readLS(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  function writeLS(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }
  function makeId() {
    return "id-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
  }
  function normRole(r) {
    return r === "admin" ? "admin" : "member";
  }
  function normEmail(e) {
    return String(e || "").trim().toLowerCase();
  }
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // ---------- password hashing (PBKDF2-SHA256 via Web Crypto) ----------
  function toHex(buf) {
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  async function hashPassword(password, saltHex) {
    const enc = new TextEncoder();
    const salt = saltHex
      ? Uint8Array.from(saltHex.match(/.{2}/g).map((h) => parseInt(h, 16)))
      : crypto.getRandomValues(new Uint8Array(16));
    const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, key, 256
    );
    return { salt: toHex(salt), hash: toHex(bits) };
  }

  // Remove secret fields before a user object leaves this module
  function publicUser(u) {
    if (!u) return null;
    const { pw_hash, pw_salt, ...safe } = u;
    return { ...safe, role: normRole(safe.role) };
  }

  let seedPromise = null;
  function ensureLocalSeed() {
    if (client) return Promise.resolve();
    if (!seedPromise) {
      seedPromise = (async () => {
        const users = readLS(LS_USERS, []);
        if (users.length > 0) return;
        for (const acc of LOCAL_DEMO_ACCOUNTS) {
          const { salt, hash } = await hashPassword(acc.password);
          users.push({
            id: makeId(),
            email: acc.email,
            full_name: acc.full_name,
            role: acc.role,
            is_active: true,
            pw_salt: salt,
            pw_hash: hash,
            created_at: new Date().toISOString()
          });
        }
        writeLS(LS_USERS, users);
      })();
    }
    return seedPromise;
  }

  window.DB = {
    isSupabase: Boolean(client),
    client,
    localDemoAccounts: LOCAL_DEMO_ACCOUNTS.map(({ email, password, role }) => ({ email, password, role })),

    // -------------------- AUTHENTICATION --------------------
    // Returns the signed-in user (with role) or null for a guest.
    async getCurrentUser() {
      if (client) {
        const { data } = await client.auth.getUser();
        if (!data || !data.user) return null;
        const { data: profile, error: profileError } = await client.from("profiles").select("*").eq("id", data.user.id).maybeSingle();
window.DB.lastProfileError = profileError ? profileError.message : (profile ? null : "No profile row found for this login.");
if (window.DB.lastProfileError) console.error("[profiles] could not load your role:", window.DB.lastProfileError);
        if (profile && profile.is_active === false) {
          await client.auth.signOut();
          return null;
        }
        // The role ALWAYS comes from the profiles table, never from user-editable metadata.
        return publicUser(
          profile || {
            id: data.user.id,
            email: data.user.email,
            full_name: data.user.user_metadata?.full_name || data.user.email.split("@")[0],
            role: "member",
            is_active: true
          }
        );
      }
      await ensureLocalSeed();
      const sess = readLS(LS_SESSION, null);
      if (!sess) return null;
      const user = readLS(LS_USERS, []).find((u) => u.id === sess.id);
      if (!user || user.is_active === false) {
        localStorage.removeItem(LS_SESSION);
        return null;
      }
      return publicUser(user);
    },

    // New accounts are ALWAYS members. Admins are promoted by an existing admin (or via SQL).
    async signUp({ fullName, email, password }) {
      email = normEmail(email);
      fullName = String(fullName || "").trim();
      if (fullName.length < 2) throw new Error("Please enter your full name.");
      if (!EMAIL_RE.test(email)) throw new Error("Please enter a valid email address.");
      if (String(password || "").length < 6) throw new Error("Password must be at least 6 characters.");

      if (client) {
        const { data, error } = await client.auth.signUp({
          email,
          password,
          options: { data: { full_name: fullName } }
        });
        if (error) throw error;
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
  throw new Error("An account with this email already exists. Please sign in instead.");
}
        // When "Confirm email" is ON in Supabase there is no session yet.
        if (!data.session) return { user: null, needsConfirmation: true };
        return { user: await this.getCurrentUser(), needsConfirmation: false };
      }

      await ensureLocalSeed();
      const users = readLS(LS_USERS, []);
      if (users.some((u) => normEmail(u.email) === email)) {
        throw new Error("An account with this email already exists.");
      }
      const { salt, hash } = await hashPassword(password);
      const newUser = {
        id: makeId(),
        email,
        full_name: fullName,
        role: "member",
        is_active: true,
        pw_salt: salt,
        pw_hash: hash,
        created_at: new Date().toISOString()
      };
      users.push(newUser);
      writeLS(LS_USERS, users);
      writeLS(LS_SESSION, { id: newUser.id });
      return { user: publicUser(newUser), needsConfirmation: false };
    },

    async signIn({ email, password }) {
      email = normEmail(email);
      if (!email || !password) throw new Error("Please enter both email and password.");

      if (client) {
        const { error } = await client.auth.signInWithPassword({ email, password });
        if (error) {
          if (/email not confirmed/i.test(error.message)) {
            throw new Error("Please confirm your email first (check your inbox), then sign in.");
          }
          throw new Error("Incorrect email or password.");
        }
        const profile = await this.getCurrentUser();
        if (!profile) throw new Error("This account has been deactivated by an administrator.");
        return profile;
      }

      await ensureLocalSeed();
      const found = readLS(LS_USERS, []).find((u) => normEmail(u.email) === email);
      // Same message for unknown email and wrong password (avoids revealing which emails exist)
      if (!found) throw new Error("Incorrect email or password.");
      const { hash } = await hashPassword(password, found.pw_salt);
      if (hash !== found.pw_hash) throw new Error("Incorrect email or password.");
      if (found.is_active === false) throw new Error("This account has been deactivated by an administrator.");
      writeLS(LS_SESSION, { id: found.id });
      return publicUser(found);
    },

    async signOut() {
      if (client) await client.auth.signOut();
      localStorage.removeItem(LS_SESSION);
    },

    // -------------------- USER MANAGEMENT (admin only) --------------------
    async listUsers() {
      const me = await this.getCurrentUser();
      if (!me || me.role !== "admin") throw new Error("Only administrators can view users.");
      if (client) {
        const { data, error } = await client.from("profiles").select("*").order("created_at", { ascending: false });
        if (error) throw error;
        return (data || []).map(publicUser);
      }
      await ensureLocalSeed();
      return readLS(LS_USERS, []).map(publicUser);
    },

    async updateUser(userId, patch) {
      const me = await this.getCurrentUser();
      if (!me || me.role !== "admin") throw new Error("Only administrators can modify accounts.");
      if (userId === me.id && (patch.role === "member" || patch.is_active === false)) {
        throw new Error("You cannot demote or deactivate your own admin account.");
      }
      const safePatch = {};
      if (patch.role !== undefined) safePatch.role = normRole(patch.role);
      if (patch.is_active !== undefined) safePatch.is_active = Boolean(patch.is_active);

      if (client) {
        const { error } = await client.from("profiles").update(safePatch).eq("id", userId);
        if (error) throw error;
        return;
      }
      const users = readLS(LS_USERS, []);
      const idx = users.findIndex((u) => u.id === userId);
      if (idx === -1) throw new Error("User not found.");
      users[idx] = { ...users[idx], ...safePatch };
      writeLS(LS_USERS, users);
    },

    // -------------------- DETECTION HISTORY --------------------
    // Guests are never saved. Members save to their own history. Admins can read everything.
    async saveDetection(record) {
      const user = await this.getCurrentUser();
      if (!user) return null;
      const payload = {
        user_id: user.id,
        user_email: user.email,
        source_type: record.source_type || "upload",
        image_name: record.image_name || "untitled.jpg",
        model_id: record.model_id || "all",
        model_title: record.model_title || "All listed detectors",
        confidence_threshold: Number(record.confidence_threshold || 25),
        inference_ms: Number(record.inference_ms || 0),
        total_objects: Number(record.total_objects || 0),
        bolt_count: Number(record.bolt_count || 0),
        nut_count: Number(record.nut_count || 0),
        rj45_count: Number(record.rj45_count || 0),
        avg_confidence: Number(record.avg_confidence || 0),
        detections_json: record.detections_json || []
      };

      if (client) {
        const { data, error } = await client.from("detections").insert(payload).select().single();
        if (error) throw error;
        return data;
      }
      const row = { id: makeId(), ...payload, created_at: new Date().toISOString() };
      const rows = readLS(LS_DETECTIONS, []);
      rows.unshift(row);
      writeLS(LS_DETECTIONS, rows.slice(0, 500));
      return row;
    },

    async listDetections() {
      const user = await this.getCurrentUser();
      if (!user) return [];
      if (client) {
        let q = client.from("detections").select("*").order("created_at", { ascending: false }).limit(300);
        if (user.role !== "admin") q = q.eq("user_id", user.id);
        const { data, error } = await q;
        if (error) throw error;
        return data || [];
      }
      const rows = readLS(LS_DETECTIONS, []);
      return user.role === "admin" ? rows : rows.filter((r) => r.user_id === user.id);
    },

    async deleteDetection(id) {
      const user = await this.getCurrentUser();
      if (!user) throw new Error("Please sign in first.");
      if (client) {
        let q = client.from("detections").delete().eq("id", id);
        if (user.role !== "admin") q = q.eq("user_id", user.id);
        const { error } = await q;
        if (error) throw error;
        return;
      }
      const rows = readLS(LS_DETECTIONS, []);
      const target = rows.find((r) => r.id === id);
      if (!target) return;
      if (user.role !== "admin" && target.user_id !== user.id) {
        throw new Error("You can only delete your own records.");
      }
      writeLS(LS_DETECTIONS, rows.filter((r) => r.id !== id));
    },

    // -------------------- INCORRECT DETECTION FEEDBACK --------------------
    async saveFeedback(fb) {
      const user = await this.getCurrentUser();
      if (!user) throw new Error("Please sign in to report an incorrect detection.");
      const payload = {
        detection_id: fb.detection_id || null,
        user_id: user.id,
        user_email: user.email,
        image_name: fb.image_name || "unknown",
        model_title: fb.model_title || "Unknown Model",
        feedback_type: fb.feedback_type || "false_positive",
        expected_class: fb.expected_class || "none",
        notes: String(fb.notes || "").slice(0, 1000),
        status: "open"
      };
      if (client) {
        const { data, error } = await client.from("feedback").insert(payload).select().single();
        if (error) throw error;
        return data;
      }
      const row = { id: makeId(), ...payload, created_at: new Date().toISOString() };
      const list = readLS(LS_FEEDBACK, []);
      list.unshift(row);
      writeLS(LS_FEEDBACK, list);
      return row;
    },

    async listFeedback() {
      const user = await this.getCurrentUser();
      if (!user) return [];
      if (client) {
        let q = client.from("feedback").select("*").order("created_at", { ascending: false });
        if (user.role !== "admin") q = q.eq("user_id", user.id);
        const { data, error } = await q;
        if (error) throw error;
        return data || [];
      }
      const list = readLS(LS_FEEDBACK, []);
      return user.role === "admin" ? list : list.filter((f) => f.user_id === user.id);
    },

    async markFeedbackReviewed(id) {
      const user = await this.getCurrentUser();
      if (!user || user.role !== "admin") throw new Error("Only administrators can review feedback.");
      if (client) {
        const { error } = await client.from("feedback").update({ status: "reviewed" }).eq("id", id);
        if (error) throw error;
        return;
      }
      const list = readLS(LS_FEEDBACK, []);
      const idx = list.findIndex((f) => f.id === id);
      if (idx !== -1) {
        list[idx].status = "reviewed";
        writeLS(LS_FEEDBACK, list);
      }
    }
  };

  ensureLocalSeed();
})();
