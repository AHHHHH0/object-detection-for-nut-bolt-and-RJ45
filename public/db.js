// Unified Database & Persistence Layer (db.js)
// Automatically connects to Supabase PostgreSQL + Auth when configured in public/config.js.
// Includes a built-in LocalStorage fallback engine so all 25 features work seamlessly offline or before keys are pasted.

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

  // LocalStorage keys used when running in Local Fallback Mode
  const LS_USERS = "cvlab_users_v2";
  const LS_SESSION = "cvlab_session_v2";
  const LS_DETECTIONS = "cvlab_detections_v2";
  const LS_FEEDBACK = "cvlab_feedback_v2";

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

  // Seed a default admin account in Local Fallback Mode so User Management is immediately testable
  function ensureLocalSeed() {
    const users = readLS(LS_USERS, []);
    if (users.length === 0) {
      users.push({
        id: "user-admin-01",
        email: "kurt.donadio@pup.edu.ph",
        full_name: "Kurt Benedict B. Donadio",
        role: "admin",
        is_active: true,
        created_at: new Date().toISOString()
      });
      writeLS(LS_USERS, users);
    }
  }
  ensureLocalSeed();

  window.DB = {
    isSupabase: Boolean(client),
    client,

    // -------------------- AUTHENTICATION --------------------
    async getCurrentUser() {
      if (client) {
        const { data } = await client.auth.getUser();
        if (!data || !data.user) return null;
        const { data: profile } = await client
          .from("profiles")
          .select("*")
          .eq("id", data.user.id)
          .single();
        return (
          profile || {
            id: data.user.id,
            email: data.user.email,
            full_name: data.user.user_metadata?.full_name || data.user.email.split("@")[0],
            role: data.user.user_metadata?.role || "user",
            is_active: true
          }
        );
      }
      return readLS(LS_SESSION, null);
    },

    async signUp({ fullName, email, password, role = "user" }) {
      if (client) {
        const { data, error } = await client.auth.signUp({
          email,
          password,
          options: { data: { full_name: fullName, role } }
        });
        if (error) throw error;
        return data.user;
      }

      const users = readLS(LS_USERS, []);
      if (users.some((u) => u.email.toLowerCase() === email.toLowerCase())) {
        throw new Error("An account with this email already exists.");
      }
      const newUser = {
        id: makeId(),
        email,
        full_name: fullName,
        role: users.length === 0 ? "admin" : role,
        is_active: true,
        created_at: new Date().toISOString()
      };
      users.push(newUser);
      writeLS(LS_USERS, users);
      writeLS(LS_SESSION, newUser);
      return newUser;
    },

    async signIn({ email, password }) {
      if (client) {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        const profile = await this.getCurrentUser();
        if (profile && profile.is_active === false) {
          await client.auth.signOut();
          throw new Error("This account has been deactivated by an administrator.");
        }
        return profile;
      }

      const users = readLS(LS_USERS, []);
      let found = users.find((u) => u.email.toLowerCase() === email.toLowerCase());
      if (!found) {
        throw new Error("Account not found. Please register first or use Demo Admin Sign-In.");
      }
      if (found.is_active === false) {
        throw new Error("This account has been deactivated by an administrator.");
      }
      writeLS(LS_SESSION, found);
      return found;
    },

    async signInDemoAdmin() {
      ensureLocalSeed();
      const users = readLS(LS_USERS, []);
      const admin = users[0];
      writeLS(LS_SESSION, admin);
      return admin;
    },

    async signOut() {
      if (client) {
        await client.auth.signOut();
      }
      localStorage.removeItem(LS_SESSION);
    },

    // -------------------- USER MANAGEMENT --------------------
    async listUsers() {
      if (client) {
        const { data, error } = await client
          .from("profiles")
          .select("*")
          .order("created_at", { ascending: false });
        if (error) throw error;
        return data || [];
      }
      return readLS(LS_USERS, []);
    },

    async updateUser(userId, patch) {
      if (client) {
        const { error } = await client.from("profiles").update(patch).eq("id", userId);
        if (error) throw error;
        return;
      }
      const users = readLS(LS_USERS, []);
      const idx = users.findIndex((u) => u.id === userId);
      if (idx !== -1) {
        users[idx] = { ...users[idx], ...patch };
        writeLS(LS_USERS, users);
        const sess = readLS(LS_SESSION, null);
        if (sess && sess.id === userId) {
          writeLS(LS_SESSION, users[idx]);
        }
      }
    },

    // -------------------- DETECTIONS HISTORY --------------------
    async saveDetection(record) {
      const user = await this.getCurrentUser();
      const payload = {
        user_id: user ? user.id : null,
        user_email: user ? user.email : "guest@local",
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
        const { data, error } = await client
          .from("detections")
          .insert(payload)
          .select()
          .single();
        if (error) throw error;
        return data;
      }

      const row = {
        id: makeId(),
        ...payload,
        created_at: new Date().toISOString()
      };
      const rows = readLS(LS_DETECTIONS, []);
      rows.unshift(row);
      writeLS(LS_DETECTIONS, rows.slice(0, 300));
      return row;
    },

    async listDetections() {
      if (client) {
        const { data, error } = await client
          .from("detections")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(200);
        if (error) throw error;
        return data || [];
      }
      return readLS(LS_DETECTIONS, []);
    },

    async deleteDetection(id) {
      if (client) {
        const { error } = await client.from("detections").delete().eq("id", id);
        if (error) throw error;
        return;
      }
      const rows = readLS(LS_DETECTIONS, []).filter((r) => r.id !== id);
      writeLS(LS_DETECTIONS, rows);
    },

    // -------------------- INCORRECT DETECTION FEEDBACK --------------------
    async saveFeedback(fb) {
      const user = await this.getCurrentUser();
      const payload = {
        detection_id: fb.detection_id || null,
        user_id: user ? user.id : null,
        user_email: user ? user.email : "guest@local",
        image_name: fb.image_name || "unknown",
        model_title: fb.model_title || "Unknown Model",
        feedback_type: fb.feedback_type || "false_positive",
        expected_class: fb.expected_class || "none",
        notes: fb.notes || "",
        status: "open"
      };

      if (client) {
        const { data, error } = await client
          .from("feedback")
          .insert(payload)
          .select()
          .single();
        if (error) throw error;
        return data;
      }

      const row = {
        id: makeId(),
        ...payload,
        created_at: new Date().toISOString()
      };
      const list = readLS(LS_FEEDBACK, []);
      list.unshift(row);
      writeLS(LS_FEEDBACK, list);
      return row;
    },

    async listFeedback() {
      if (client) {
        const { data, error } = await client
          .from("feedback")
          .select("*")
          .order("created_at", { ascending: false });
        if (error) throw error;
        return data || [];
      }
      return readLS(LS_FEEDBACK, []);
    },

    async markFeedbackReviewed(id) {
      if (client) {
        const { error } = await client
          .from("feedback")
          .update({ status: "reviewed" })
          .eq("id", id);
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
})();
