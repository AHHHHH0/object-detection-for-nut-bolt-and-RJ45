// Role & Permission Model (roles.js)
// Three access levels:
//   guest  - not signed in. Can try the single-image detector, see model metrics and model info.
//   member - registered account. Adds camera, batch, downloads, feedback, and a private history/dashboard.
//   admin  - everything, plus system-wide data, user management, and feedback review.
//
// NOTE: This file controls what the UI shows. Real enforcement for stored data is done
// by Supabase Row-Level Security (see supabase/schema.sql); the UI rules mirror those policies.

(function () {
  const ROLE_LABELS = { guest: "Guest", member: "Member", admin: "Admin" };

  const VIEWS = {
    guest: ["view-dashboard", "view-detect", "view-performance", "view-models-info"],
    member: [
      "view-dashboard", "view-detect", "view-camera", "view-history",
      "view-analytics", "view-performance", "view-models-info"
    ],
    admin: [
      "view-dashboard", "view-detect", "view-camera", "view-history",
      "view-analytics", "view-performance", "view-models-info", "view-users"
    ]
  };

  const CAPS = {
    guest:  { saveRecords: false, batch: false, camera: false, download: false, feedback: false, report: false, viewAll: false, manageUsers: false, reviewFeedback: false, deleteAny: false },
    member: { saveRecords: true,  batch: true,  camera: true,  download: true,  feedback: true,  report: true,  viewAll: false, manageUsers: false, reviewFeedback: false, deleteAny: false },
    admin:  { saveRecords: true,  batch: true,  camera: true,  download: true,  feedback: true,  report: true,  viewAll: true,  manageUsers: true,  reviewFeedback: true,  deleteAny: true }
  };

  let current = "guest";

  function normalize(role) {
    if (role === "admin") return "admin";
    if (role === "member" || role === "user") return "member"; // "user" = legacy role name
    return "guest";
  }

  window.Roles = {
    LABELS: ROLE_LABELS,
    normalize,
    set(role) { current = normalize(role); },
    get() { return current; },
    label() { return ROLE_LABELS[current]; },
    canView(viewId) { return VIEWS[current].includes(viewId); },
    can(cap) { return Boolean(CAPS[current][cap]); },
    defaultView() { return "view-dashboard"; }
  };

  // Escape text before putting it in innerHTML (names, emails, filenames are user-controlled).
  window.escapeHtml = function (value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  };
})();
