// Dashboard KPIs, Detection History Search/Filter, Chart.js Analytics,
// Model Performance Metrics (Precision, Recall, F1-Score, mAP, Confusion Matrix),
// and Report Generation Module (analytics.js)

(function () {
  const esc = window.escapeHtml;
  let classChart = null;
  let timelineChart = null;
  let modelChart = null;
  let latencyChart = null;
  let perfCompareChart = null;

  // Actual validated training evaluation metrics from results.csv (Epoch 6, 137 validation images, 462 instances)
  const MODEL_METRICS = [
    {
      id: "bolt",
      name: "Bolt Detector",
      classes: "bolt (0)",
      images: 137,
      instances: 179,
      precision: 0.936,
      recall: 0.888,
      f1: +((2 * 0.936 * 0.888) / (0.936 + 0.888)).toFixed(3),
      map50: 0.943,
      map50_95: 0.662
    },
    {
      id: "nut",
      name: "Nut Detector",
      classes: "nut (0)",
      images: 137,
      instances: 172,
      precision: 0.959,
      recall: 0.964,
      f1: +((2 * 0.959 * 0.964) / (0.959 + 0.964)).toFixed(3),
      map50: 0.983,
      map50_95: 0.686
    },
    {
      id: "rj45",
      name: "RJ45 Plug Detector",
      classes: "rj-type-plug (0)",
      images: 137,
      instances: 111,
      precision: 0.849,
      recall: 0.892,
      f1: +((2 * 0.849 * 0.892) / (0.849 + 0.892)).toFixed(3),
      map50: 0.919,
      map50_95: 0.776
    },
    {
      id: "hardware",
      name: "Small Hardware (Combined)",
      classes: "bolt (0), nut (1), rj-type-plug (2)",
      images: 137,
      instances: 462,
      precision: 0.895,
      recall: 0.889,
      f1: +((2 * 0.895 * 0.889) / (0.895 + 0.889)).toFixed(3),
      map50: 0.940,
      map50_95: 0.700
    }
  ];

  // -------------------- 1. OVERVIEW DASHBOARD --------------------
  async function refreshDashboard() {
    const role = window.Roles.get();
    const user = window.AuthController?.getUser();
    const titleEl = document.getElementById("dash-title");
    const subEl = document.getElementById("dash-subtitle");
    const roleTag = document.getElementById("dash-role-tag");

    if (roleTag) {
      roleTag.textContent = role.toUpperCase();
      roleTag.className = `role-tag role-${role}`;
    }

    // ----- Guest: static welcome panel only (no stored data is read)
    if (role === "guest") {
      if (titleEl) titleEl.textContent = "Welcome, guest";
      if (subEl) subEl.textContent = "Explore the detector and model information. Sign in to save results and unlock more tools.";
      return;
    }

    const isAdmin = role === "admin";
    if (titleEl) titleEl.textContent = isAdmin ? "Admin dashboard" : `Welcome back, ${user ? user.full_name.split(" ")[0] : "member"}`;
    if (subEl) {
      subEl.textContent = isAdmin
        ? "System-wide summary across every user, model, detection record and feedback report."
        : "Your personal detection activity. Only you (and administrators) can see these records.";
    }
    const runsLabel = document.getElementById("kpi-runs-label");
    if (runsLabel) runsLabel.textContent = isAdmin ? "Total Detection Runs (All Users)" : "My Detection Runs";
    const recentTitle = document.getElementById("recent-title");
    if (recentTitle) recentTitle.textContent = isAdmin ? "Recent Activity (All Users)" : "My Recent Detection Activity";

    const [detections, feedback, users] = await Promise.all([
      window.DB.listDetections(),
      window.DB.listFeedback(),
      isAdmin ? window.DB.listUsers() : Promise.resolve([])
    ]);

    const sum = (key) => detections.reduce((t, d) => t + Number(d[key] || 0), 0);
    const totalRuns = detections.length;
    const totalObjects = sum("total_objects");
    const avgLatency = totalRuns > 0 ? (sum("inference_ms") / totalRuns).toFixed(1) : "0.0";

    document.getElementById("kpi-total-runs").textContent = totalRuns;
    document.getElementById("kpi-total-objects").textContent = totalObjects;
    document.getElementById("kpi-avg-latency").textContent = `${avgLatency} ms`;
    document.getElementById("kpi-class-breakdown").textContent =
      `Bolts: ${sum("bolt_count")} · Nuts: ${sum("nut_count")} · RJ45: ${sum("rj45_count")}`;

    if (isAdmin) {
      document.getElementById("kpi-feedback-count").textContent = feedback.filter((f) => f.status !== "reviewed").length;
      document.getElementById("kpi-users-count").textContent = users.length;

      const active = users.filter((u) => u.is_active !== false).length;
      const admins = users.filter((u) => u.role === "admin").length;
      const empty = detections.filter((d) => Number(d.total_objects) === 0).length;
      const byUser = {};
      detections.forEach((d) => { byUser[d.user_email] = (byUser[d.user_email] || 0) + 1; });
      const top = Object.entries(byUser).sort((a, b) => b[1] - a[1])[0];
      const pills = document.getElementById("admin-pills");
      if (pills) {
        pills.innerHTML = `
          <span class="pill pill-total">Active accounts: <strong>${active}</strong></span>
          <span class="pill pill-total">Admins: <strong>${admins}</strong></span>
          <span class="pill pill-total">Deactivated: <strong>${users.length - active}</strong></span>
          <span class="pill pill-total">Runs with no objects: <strong>${empty}</strong></span>
          <span class="pill pill-total">Most active: <strong>${top ? esc(top[0]) + " (" + top[1] + ")" : "—"}</strong></span>`;
      }
    } else {
      document.getElementById("kpi-myfeedback-count").textContent = feedback.length;
    }

    const recentBody = document.getElementById("dashboard-recent-tbody");
    if (!recentBody) return;
    if (detections.length === 0) {
      recentBody.innerHTML = `<tr><td colspan="6" class="empty-cell">No detections logged yet. Run a sample or upload an image to populate the dashboard.</td></tr>`;
      return;
    }
    recentBody.innerHTML = detections
      .slice(0, 8)
      .map(
        (d) => `
        <tr>
          <td>${new Date(d.created_at).toLocaleString()}</td>
          <td><strong>${esc(d.image_name)}</strong> <span class="badge badge-neutral">${esc(d.source_type)}</span></td>
          <td>${esc(d.model_title)}</td>
          <td><strong>${d.total_objects}</strong> (B:${d.bolt_count}, N:${d.nut_count}, R:${d.rj45_count})</td>
          <td>${Number(d.inference_ms).toFixed(1)} ms</td>
          <td>${esc(d.user_email || "—")}</td>
        </tr>`
      )
      .join("");
  }

  // -------------------- 2. DETECTION HISTORY + SEARCH & FILTERING --------------------
  async function refreshHistory() {
    if (!window.Roles.can("saveRecords")) return;
    const detections = await window.DB.listDetections();
    const tbody = document.getElementById("history-tbody");
    const summaryEl = document.getElementById("history-filter-summary");
    if (!tbody) return;

    const q = (document.getElementById("hist-search")?.value || "").trim().toLowerCase();
    const modelFilter = document.getElementById("hist-model-filter")?.value || "all";
    const sourceFilter = document.getElementById("hist-source-filter")?.value || "all";
    const statusFilter = document.getElementById("hist-status-filter")?.value || "all";

    const filtered = detections.filter((d) => {
      if (modelFilter !== "all" && d.model_id !== modelFilter) return false;
      if (sourceFilter !== "all" && d.source_type !== sourceFilter) return false;
      if (statusFilter === "detected" && Number(d.total_objects) === 0) return false;
      if (statusFilter === "empty" && Number(d.total_objects) > 0) return false;

      if (q) {
        const hay = `${d.image_name} ${d.model_title} ${d.user_email} ${JSON.stringify(d.detections_json)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (summaryEl) {
      summaryEl.textContent = `Showing ${filtered.length} of ${detections.length} saved detection record(s)`;
    }

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">No detection records match your current search/filter criteria.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map(
        (d) => `
        <tr>
          <td>${new Date(d.created_at).toLocaleString()}</td>
          <td><strong>${esc(d.image_name)}</strong>${window.Roles.can("viewAll") ? `<div class="muted-small">${esc(d.user_email)}</div>` : ""}</td>
          <td><span class="badge badge-neutral">${esc(d.source_type)}</span></td>
          <td>${esc(d.model_title)}</td>
          <td>${d.confidence_threshold}%</td>
          <td>
            <strong>${d.total_objects}</strong>
            <span class="muted-small">(B:${d.bolt_count} · N:${d.nut_count} · R:${d.rj45_count})</span>
          </td>
          <td>${Number(d.inference_ms).toFixed(1)} ms</td>
          <td class="action-cell">
            <button type="button" class="btn btn-xs btn-outline hist-flag-btn"
              data-id="${esc(d.id)}" data-img="${esc(d.image_name)}" data-model="${esc(d.model_title)}">
              Flag
            </button>
            <button type="button" class="btn btn-xs btn-danger hist-del-btn" data-id="${esc(d.id)}">
              Delete
            </button>
          </td>
        </tr>
      `
      )
      .join("");

    tbody.querySelectorAll(".hist-flag-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        window.AppUI.openFeedbackModal({
          detection_id: btn.dataset.id,
          image_name: btn.dataset.img,
          model_title: btn.dataset.model
        });
      });
    });

    tbody.querySelectorAll(".hist-del-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await window.DB.deleteDetection(btn.dataset.id);
          window.AppUI.toast("Detection record deleted.", "info");
        } catch (err) {
          window.AppUI.toast(err.message, "error");
        }
        refreshHistory();
        refreshDashboard();
      });
    });
  }

  // -------------------- 3. DETECTION ANALYTICS (CHART.JS) --------------------
  async function refreshAnalytics() {
    if (typeof Chart === "undefined" || !window.Roles.can("saveRecords")) return;
    const [detections, feedback] = await Promise.all([
      window.DB.listDetections(),
      window.DB.listFeedback()
    ]);

    const totalBolts = detections.reduce((s, d) => s + Number(d.bolt_count || 0), 0);
    const totalNuts = detections.reduce((s, d) => s + Number(d.nut_count || 0), 0);
    const totalRj45 = detections.reduce((s, d) => s + Number(d.rj45_count || 0), 0);

    // Chart 1: Detected Objects by Class
    const ctxClass = document.getElementById("chart-classes");
    if (ctxClass) {
      if (classChart) classChart.destroy();
      classChart = new Chart(ctxClass, {
        type: "doughnut",
        data: {
          labels: ["Bolt", "Nut", "RJ45 Plug"],
          datasets: [
            {
              data: [totalBolts, totalNuts, totalRj45],
              backgroundColor: ["#6cc5ff", "#35dca1", "#ffb323"],
              borderWidth: 1
            }
          ]
        },
        options: { responsive: true, plugins: { legend: { position: "bottom" } } }
      });
    }

    // Chart 2: Detections Over Recent Sessions
    const recent = detections.slice(0, 12).reverse();
    const ctxTime = document.getElementById("chart-timeline");
    if (ctxTime) {
      if (timelineChart) timelineChart.destroy();
      timelineChart = new Chart(ctxTime, {
        type: "bar",
        data: {
          labels: recent.map((d) => String(d.image_name).slice(0, 14)),
          datasets: [
            {
              label: "Bolts",
              data: recent.map((d) => d.bolt_count),
              backgroundColor: "#6cc5ff"
            },
            {
              label: "Nuts",
              data: recent.map((d) => d.nut_count),
              backgroundColor: "#35dca1"
            },
            {
              label: "RJ45 Plugs",
              data: recent.map((d) => d.rj45_count),
              backgroundColor: "#ffb323"
            }
          ]
        },
        options: {
          responsive: true,
          scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } }
        }
      });
    }

    // Chart 3 & 4: Model Usage & Average Inference Latency (ms)
    const groups = {};
    for (const d of detections) {
      const k = d.model_title || d.model_id;
      if (!groups[k]) groups[k] = { count: 0, totalMs: 0 };
      groups[k].count += 1;
      groups[k].totalMs += Number(d.inference_ms || 0);
    }
    const labels = Object.keys(groups);
    const counts = labels.map((k) => groups[k].count);
    const avgMs = labels.map((k) => +(groups[k].totalMs / groups[k].count).toFixed(1));

    const ctxModel = document.getElementById("chart-models");
    if (ctxModel) {
      if (modelChart) modelChart.destroy();
      modelChart = new Chart(ctxModel, {
        type: "bar",
        data: {
          labels: labels.length ? labels : ["No Data Yet"],
          datasets: [
            {
              label: "Detection Runs",
              data: counts.length ? counts : [0],
              backgroundColor: "#1f6e58"
            }
          ]
        },
        options: { responsive: true, scales: { y: { beginAtZero: true } } }
      });
    }

    const ctxLat = document.getElementById("chart-latency");
    if (ctxLat) {
      if (latencyChart) latencyChart.destroy();
      latencyChart = new Chart(ctxLat, {
        type: "bar",
        data: {
          labels: labels.length ? labels : ["No Data Yet"],
          datasets: [
            {
              label: "Avg Inference Time (ms)",
              data: avgMs.length ? avgMs : [0],
              backgroundColor: "#3b82f6"
            }
          ]
        },
        options: { responsive: true, scales: { y: { beginAtZero: true } } }
      });
    }

    // Also refresh Feedback Log table inside Analytics
    const fbBody = document.getElementById("feedback-tbody");
    if (fbBody) {
      if (feedback.length === 0) {
        fbBody.innerHTML = `<tr><td colspan="6" class="empty-cell">No incorrect detection feedback submitted yet.</td></tr>`;
      } else {
        fbBody.innerHTML = feedback
          .map(
            (f) => `
            <tr>
              <td>${new Date(f.created_at).toLocaleString()}</td>
              <td><strong>${esc(f.image_name)}</strong>${window.Roles.can("viewAll") ? `<div class="muted-small">${esc(f.user_email)}</div>` : ""}</td>
              <td>${esc(f.model_title)}</td>
              <td><span class="badge badge-warn">${esc(f.feedback_type)}</span> (Expected: <strong>${esc(f.expected_class)}</strong>)</td>
              <td>${esc(f.notes || "-")}</td>
              <td>
                ${
                  f.status === "reviewed"
                    ? `<span class="badge badge-success">Reviewed</span>`
                    : !window.Roles.can("reviewFeedback")
                    ? `<span class="badge badge-warn">Open</span>`
                    : `<button type="button" class="btn btn-xs btn-outline fb-review-btn" data-id="${esc(f.id)}">Mark Reviewed</button>`
                }
              </td>
            </tr>
          `
          )
          .join("");

        fbBody.querySelectorAll(".fb-review-btn").forEach((btn) => {
          btn.addEventListener("click", async () => {
            try {
              await window.DB.markFeedbackReviewed(btn.dataset.id);
              window.AppUI.toast("Feedback marked as reviewed.", "success");
              refreshAnalytics();
            } catch (err) {
              window.AppUI.toast(err.message, "error");
            }
          });
        });
      }
    }
  }

  // -------------------- 4. MODEL PERFORMANCE DASHBOARD --------------------
  function renderModelPerformance() {
    const tbody = document.getElementById("perf-metrics-tbody");
    if (tbody) {
      tbody.innerHTML = MODEL_METRICS.map(
        (m) => `
        <tr>
          <td><strong>${m.name}</strong></td>
          <td>${m.classes}</td>
          <td>${m.images}</td>
          <td>${m.instances}</td>
          <td>${(m.precision * 100).toFixed(1)}% (${m.precision.toFixed(3)})</td>
          <td>${(m.recall * 100).toFixed(1)}% (${m.recall.toFixed(3)})</td>
          <td><strong>${(m.f1 * 100).toFixed(1)}% (${m.f1.toFixed(3)})</strong></td>
          <td><strong>${(m.map50 * 100).toFixed(1)}% (${m.map50.toFixed(3)})</strong></td>
          <td>${(m.map50_95 * 100).toFixed(1)}% (${m.map50_95.toFixed(3)})</td>
        </tr>
      `
      ).join("");
    }

    const ctxPerf = document.getElementById("chart-model-performance");
    if (ctxPerf && typeof Chart !== "undefined") {
      if (perfCompareChart) perfCompareChart.destroy();
      perfCompareChart = new Chart(ctxPerf, {
        type: "bar",
        data: {
          labels: MODEL_METRICS.map((m) => m.name),
          datasets: [
            {
              label: "Precision",
              data: MODEL_METRICS.map((m) => m.precision),
              backgroundColor: "#1f6e58"
            },
            {
              label: "Recall",
              data: MODEL_METRICS.map((m) => m.recall),
              backgroundColor: "#35dca1"
            },
            {
              label: "F1-Score",
              data: MODEL_METRICS.map((m) => m.f1),
              backgroundColor: "#6cc5ff"
            },
            {
              label: "mAP50",
              data: MODEL_METRICS.map((m) => m.map50),
              backgroundColor: "#ffb323"
            }
          ]
        },
        options: {
          responsive: true,
          scales: { y: { beginAtZero: true, max: 1.0 } }
        }
      });
    }
  }

  // -------------------- 5. REPORT GENERATION (PRINTABLE HTML/PDF REPORT) --------------------
  async function generateSystemReport() {
    if (!window.Roles.can("report")) {
      window.AuthController?.openAuthModal("login", "Sign in to generate reports.");
      return;
    }
    const scopeLabel = window.Roles.can("viewAll") ? "All users (administrator report)" : "My records only";
    const detections = await window.DB.listDetections();
    const feedback = await window.DB.listFeedback();
    const user = window.AuthController?.getUser();

    const totalBolts = detections.reduce((s, d) => s + Number(d.bolt_count || 0), 0);
    const totalNuts = detections.reduce((s, d) => s + Number(d.nut_count || 0), 0);
    const totalRj45 = detections.reduce((s, d) => s + Number(d.rj45_count || 0), 0);
    const avgMs =
      detections.length > 0
        ? (detections.reduce((s, d) => s + Number(d.inference_ms || 0), 0) / detections.length).toFixed(2)
        : "0.00";

    const reportHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Object Detection System Report - ${new Date().toLocaleDateString()}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #1e293b; margin: 32px; line-height: 1.5; }
    h1 { color: #132c25; border-bottom: 2px solid #1f6e58; padding-bottom: 8px; }
    h2 { color: #132c25; margin-top: 24px; }
    .meta { background: #f0f7f4; padding: 14px; border-left: 4px solid #1f6e58; margin-bottom: 20px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 16px 0; }
    .kpi { border: 1px solid #cbd5e1; padding: 12px; border-radius: 6px; text-align: center; }
    .kpi strong { display: block; font-size: 20px; color: #1f6e58; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
    th { background: #132c25; color: #fff; text-align: left; padding: 8px; }
    td { border-bottom: 1px solid #cbd5e1; padding: 8px; }
    @media print { .no-print { display: none; } }
  </style>
</head>
<body>
  <button class="no-print" onclick="window.print()" style="padding:10px 16px;background:#1f6e58;color:#fff;border:none;border-radius:6px;cursor:pointer;margin-bottom:16px;">Print / Save as PDF</button>
  <h1>Object Detection Inspection & Analytics Report</h1>
  <div class="meta">
    <div><strong>Project:</strong> Object Detection Website for Nut, Bolt, and RJ45 Plug (YOLO11n ONNX)</div>
    <div><strong>Generated By:</strong> ${user ? esc(`${user.full_name} (${user.email}) - ${user.role}`) : "—"}</div>
    <div><strong>Data Scope:</strong> ${scopeLabel}</div>
    <div><strong>Generated At:</strong> ${new Date().toLocaleString()}</div>
    <div><strong>Deployed URL:</strong> https://object-detection-for-nut-bolt-and-r.vercel.app/</div>
  </div>

  <h2>1. Summary Statistics</h2>
  <div class="kpi-grid">
    <div class="kpi"><span>Total Runs</span><strong>${detections.length}</strong></div>
    <div class="kpi"><span>Bolts / Nuts / RJ45</span><strong>${totalBolts} / ${totalNuts} / ${totalRj45}</strong></div>
    <div class="kpi"><span>Avg Inference Time</span><strong>${avgMs} ms</strong></div>
    <div class="kpi"><span>Feedback Flags</span><strong>${feedback.length}</strong></div>
  </div>

  <h2>2. Recent Detection Records</h2>
  <table>
    <thead>
      <tr>
        <th>Timestamp</th>
        <th>Image / Source</th>
        <th>Model</th>
        <th>Threshold</th>
        <th>Objects (B / N / RJ45)</th>
        <th>Latency</th>
      </tr>
    </thead>
    <tbody>
      ${detections
        .slice(0, 30)
        .map(
          (d) => `
        <tr>
          <td>${new Date(d.created_at).toLocaleString()}</td>
          <td>${esc(d.image_name)} (${esc(d.source_type)})</td>
          <td>${esc(d.model_title)}</td>
          <td>${d.confidence_threshold}%</td>
          <td>${d.total_objects} (${d.bolt_count} / ${d.nut_count} / ${d.rj45_count})</td>
          <td>${Number(d.inference_ms).toFixed(1)} ms</td>
        </tr>`
        )
        .join("")}
    </tbody>
  </table>
</body>
</html>`;

    const win = window.open("", "_blank");
    if (win) {
      win.document.write(reportHtml);
      win.document.close();
    } else {
      // Fallback download if popup blocked
      const blob = new Blob([reportHtml], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `detection-report-${Date.now()}.html`;
      a.click();
      URL.revokeObjectURL(url);
    }
  }

  function initAnalytics() {
    document.getElementById("hist-search")?.addEventListener("input", refreshHistory);
    document.getElementById("hist-model-filter")?.addEventListener("change", refreshHistory);
    document.getElementById("hist-source-filter")?.addEventListener("change", refreshHistory);
    document.getElementById("hist-status-filter")?.addEventListener("change", refreshHistory);
    document.getElementById("btn-generate-report")?.addEventListener("click", generateSystemReport);
    document.getElementById("btn-dash-report")?.addEventListener("click", generateSystemReport);

    renderModelPerformance();
  }

  window.AnalyticsController = {
    initAnalytics,
    refreshDashboard,
    refreshHistory,
    refreshAnalytics,
    renderModelPerformance,
    generateSystemReport
  };
})();
