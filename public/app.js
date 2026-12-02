// Main Application Controller (app.js)
// Coordinates navigation across all views, Single & Multiple (Batch) Image Detection,
// Bounding Box visualization, Object Counting, Input Validation, Exports (PNG/JSON/CSV),
// No-Object notifications, and Incorrect Detection Feedback submission.

(function () {
  let models = [];
  let currentImageEl = null;
  let currentImageName = "";
  let currentSourceType = "upload";
  let lastDetections = [];
  let lastInferenceMs = 0;
  let lastSavedDetectionId = null;
  let feedbackContext = null;

  const CLASS_COLORS = {
    bolt: "#6cc5ff",
    nut: "#35dca1",
    "rj-type-plug": "#ffb323"
  };

  function getColor(label) {
    return CLASS_COLORS[label] || "#38bdf8";
  }

  function countClasses(detections) {
    let bolt = 0;
    let nut = 0;
    let rj45 = 0;
    for (const d of detections) {
      if (d.label === "bolt") bolt++;
      else if (d.label === "nut") nut++;
      else if (d.label === "rj-type-plug") rj45++;
    }
    return { bolt, nut, rj45 };
  }

  function toast(message, type = "info") {
    const container = document.getElementById("toast-container");
    if (!container) return;
    const el = document.createElement("div");
    el.className = `toast toast-${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.classList.add("fade-out");
      setTimeout(() => el.remove(), 300);
    }, 3400);
  }

  // -------------------- VIEW NAVIGATION --------------------
  function switchView(viewId) {
    // Role guard: a view the current role cannot open is never shown
    if (!window.Roles.canView(viewId)) {
      if (window.Roles.get() === "guest") {
        window.AuthController?.openAuthModal("login", "Please sign in or create a free account to use this feature.");
      } else {
        toast("Your account does not have access to that page.", "error");
      }
      return;
    }
    document.querySelectorAll(".view-section").forEach((sec) => sec.classList.add("hidden"));
    document.querySelectorAll(".nav-btn").forEach((btn) => btn.classList.remove("active"));

    const target = document.getElementById(viewId);
    if (target) target.classList.remove("hidden");

    const activeBtn = document.querySelector(`.nav-btn[data-view="${viewId}"]`);
    if (activeBtn) activeBtn.classList.add("active");

    // Stop webcam automatically when leaving the Camera view to free hardware
    if (viewId !== "view-camera") {
      window.CameraController?.stopCamera();
    }

    if (viewId === "view-dashboard") window.AnalyticsController?.refreshDashboard();
    if (viewId === "view-history") window.AnalyticsController?.refreshHistory();
    if (viewId === "view-analytics") window.AnalyticsController?.refreshAnalytics();
    if (viewId === "view-performance") window.AnalyticsController?.renderModelPerformance();
    if (viewId === "view-users") window.AuthController?.renderUsersTable();

    // Close mobile nav drawer if open
    document.getElementById("main-nav")?.classList.remove("open");
  }

  // -------------------- BOUNDING BOX RENDERER --------------------
  function drawBoxes(ctx, detections) {
    const lineWidth = Math.max(2, Math.round(ctx.canvas.width / 260));
    const fontSize = Math.max(13, Math.round(ctx.canvas.width / 42));
    ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.textBaseline = "top";

    for (const d of detections) {
      const [x1, y1, x2, y2] = d.box;
      const color = getColor(d.label);
      const text = `${d.label} ${Math.round(d.score * 100)}%`;

      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);

      const textMetrics = ctx.measureText(text);
      const pad = 5;
      const boxW = textMetrics.width + pad * 2;
      const boxH = fontSize + pad * 1.5;
      const labelY = y1 - boxH >= 0 ? y1 - boxH : y1;

      ctx.fillStyle = color;
      ctx.fillRect(x1, labelY, boxW, boxH);

      ctx.fillStyle = "#0f172a";
      ctx.fillText(text, x1 + pad, labelY + 3);
    }
  }

  function getSelectedModels(selectId = "detector-select") {
    const sel = document.getElementById(selectId);
    if (!sel || models.length === 0) return [];
    if (sel.value === "all") return models;
    const found = models.find((m) => m.id === sel.value);
    return found ? [found] : [];
  }

  // -------------------- INPUT VALIDATION & IMAGE LOADER --------------------
  function validateImageFile(file) {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.type)) {
      throw new Error(`Unsupported file type (${file.type || "unknown"}). Choose a JPG, PNG, or WebP image.`);
    }
    if (file.size > 15 * 1024 * 1024) {
      throw new Error(`File "${file.name}" exceeds the 15 MB limit.`);
    }
  }

  function loadImageFromUrl(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("This image could not be opened. Choose a valid JPG, PNG, or WebP."));
      img.src = url;
    });
  }

  function loadImageFromFile(file) {
    validateImageFile(file);
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const img = await loadImageFromUrl(reader.result);
          resolve(img);
        } catch (err) {
          reject(err);
        }
      };
      reader.onerror = () => reject(new Error("Failed to read local file."));
      reader.readAsDataURL(file);
    });
  }

  const esc = window.escapeHtml;

  function renderPreviewOnly(img) {
    const canvas = document.getElementById("result-canvas");
    const placeholder = document.getElementById("canvas-placeholder");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    canvas.classList.remove("hidden");
    placeholder.classList.add("hidden");
  }

  // -------------------- SINGLE IMAGE DETECTION --------------------
  async function runSingleDetection() {
    if (!currentImageEl) {
      toast("Please choose an image or click a sample button first.", "error");
      return;
    }

    const activeModels = getSelectedModels("detector-select");
    if (activeModels.length === 0) {
      toast("No detector model loaded.", "error");
      return;
    }

    const thresholdPct = Number(document.getElementById("threshold-slider").value);
    const threshold = thresholdPct / 100;
    const statusEl = document.getElementById("detect-status");
    const detectBtn = document.getElementById("btn-detect");

    detectBtn.disabled = true;
    statusEl.textContent = "Running ONNX inference...";

    try {
      let merged = [];
      let totalMs = 0;

      for (const m of activeModels) {
        const res = await window.Detector.run(currentImageEl, m, threshold);
        merged = merged.concat(res.detections);
        totalMs += res.inferenceMs;
      }

      merged.sort((a, b) => b.score - a.score);
      lastDetections = merged;
      lastInferenceMs = +totalMs.toFixed(2);

      // Draw image and boxes on canvas
      const canvas = document.getElementById("result-canvas");
      canvas.width = currentImageEl.naturalWidth;
      canvas.height = currentImageEl.naturalHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(currentImageEl, 0, 0);
      drawBoxes(ctx, merged);

      // Update Object Counters, Inference Time badge, and Detections list
      const counts = countClasses(merged);
      document.getElementById("res-total-count").textContent = `${merged.length} object(s)`;
      document.getElementById("res-latency-badge").textContent = `${lastInferenceMs} ms`;
      document.getElementById("count-bolt").textContent = counts.bolt;
      document.getElementById("count-nut").textContent = counts.nut;
      document.getElementById("count-rj45").textContent = counts.rj45;

      const noObjBanner = document.getElementById("no-object-banner");
      const listEl = document.getElementById("detections-list");

      if (merged.length === 0) {
        noObjBanner.classList.remove("hidden");
        noObjBanner.textContent = `No target objects detected at ${thresholdPct}% confidence threshold. Try lowering the threshold or switching detectors.`;
        listEl.innerHTML = `<li class="empty-item">No objects met the ${thresholdPct}% threshold.</li>`;
        statusEl.textContent = "No objects met this threshold.";
      } else {
        noObjBanner.classList.add("hidden");
        statusEl.textContent = `Detection complete in ${lastInferenceMs} ms.`;
        listEl.innerHTML = merged
          .map(
            (d) => `
            <li class="detection-item">
              <span class="det-left">
                <span class="dot" style="background:${getColor(d.label)}"></span>
                <strong>${esc(d.label)}</strong>
                <span class="det-model">${esc(d.modelTitle)}</span>
              </span>
              <strong>${Math.round(d.score * 100)}%</strong>
            </li>
          `
          )
          .join("");
      }

      // Enable Export & Feedback action buttons
      const canDownload = window.Roles.can("download");
      document.getElementById("btn-dl-png").disabled = !canDownload;
      document.getElementById("btn-dl-json").disabled = !canDownload;
      document.getElementById("btn-dl-csv").disabled = !canDownload;
      document.getElementById("btn-flag-incorrect").disabled = !window.Roles.can("feedback");

      // Persist record to Database (Supabase or LocalStorage fallback)
      const sel = document.getElementById("detector-select");
      const avgConf =
        merged.length > 0
          ? +((merged.reduce((s, d) => s + d.score, 0) / merged.length) * 100).toFixed(1)
          : 0;

      // Guests can detect but nothing is stored; members and admins are saved to the database.
      if (!window.Roles.can("saveRecords")) {
        lastSavedDetectionId = null;
        statusEl.textContent += " (Guest mode: result not saved. Sign in to keep your history.)";
        return;
      }
      const saved = await window.DB.saveDetection({
        source_type: currentSourceType,
        image_name: currentImageName,
        model_id: sel.value,
        model_title: sel.options[sel.selectedIndex]?.text || "All listed detectors",
        confidence_threshold: thresholdPct,
        inference_ms: lastInferenceMs,
        total_objects: merged.length,
        bolt_count: counts.bolt,
        nut_count: counts.nut,
        rj45_count: counts.rj45,
        avg_confidence: avgConf,
        detections_json: merged
      });
      lastSavedDetectionId = saved ? saved.id : null;
    } catch (err) {
      statusEl.textContent = "Detection error: " + err.message;
      toast(err.message, "error");
    } finally {
      detectBtn.disabled = false;
    }
  }

  // -------------------- MULTIPLE IMAGE (BATCH) DETECTION --------------------
  async function runBatchDetection(files) {
    const grid = document.getElementById("batch-results-grid");
    const summaryBar = document.getElementById("batch-summary-bar");
    if (!files || files.length === 0) return;
    if (!window.Roles.can("batch")) {
      toast("Batch detection is available to signed-in members.", "error");
      return;
    }

    const activeModels = getSelectedModels("detector-select");
    const thresholdPct = Number(document.getElementById("threshold-slider").value);
    const threshold = thresholdPct / 100;
    const sel = document.getElementById("detector-select");
    const modelTitle = sel.options[sel.selectedIndex]?.text || "All listed detectors";

    grid.innerHTML = "";
    summaryBar.classList.remove("hidden");
    summaryBar.textContent = `Processing batch of ${files.length} image(s)...`;

    let totalObjectsAll = 0;
    let totalMsAll = 0;
    let processedCount = 0;

    for (const file of Array.from(files)) {
      try {
        const img = await loadImageFromFile(file);
        let merged = [];
        let ms = 0;

        for (const m of activeModels) {
          const res = await window.Detector.run(img, m, threshold);
          merged = merged.concat(res.detections);
          ms += res.inferenceMs;
        }
        merged.sort((a, b) => b.score - a.score);
        ms = +ms.toFixed(1);

        const counts = countClasses(merged);
        totalObjectsAll += merged.length;
        totalMsAll += ms;
        processedCount++;

        // Render thumbnail canvas with bounding boxes
        const card = document.createElement("div");
        card.className = "batch-card";
        const thumbCanvas = document.createElement("canvas");
        thumbCanvas.width = img.naturalWidth;
        thumbCanvas.height = img.naturalHeight;
        const ctx = thumbCanvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        drawBoxes(ctx, merged);

        const metaDiv = document.createElement("div");
        metaDiv.className = "batch-card-meta";
        metaDiv.innerHTML = `
          <div class="batch-title" title="${esc(file.name)}">${esc(file.name)}</div>
          <div class="batch-stats">
            <strong>${merged.length} obj</strong> · B:${counts.bolt} N:${counts.nut} R:${counts.rj45} · ${ms} ms
          </div>
          ${merged.length === 0 ? `<div class="badge badge-warn">No objects detected</div>` : ""}
        `;

        card.appendChild(thumbCanvas);
        card.appendChild(metaDiv);
        grid.appendChild(card);

        const avgConf =
          merged.length > 0
            ? +((merged.reduce((s, d) => s + d.score, 0) / merged.length) * 100).toFixed(1)
            : 0;

        await window.DB.saveDetection({
          source_type: "batch",
          image_name: file.name,
          model_id: sel.value,
          model_title: modelTitle,
          confidence_threshold: thresholdPct,
          inference_ms: ms,
          total_objects: merged.length,
          bolt_count: counts.bolt,
          nut_count: counts.nut,
          rj45_count: counts.rj45,
          avg_confidence: avgConf,
          detections_json: merged
        });
      } catch (err) {
        toast(`Skipped ${file.name}: ${err.message}`, "error");
      }
    }

    const avgBatchMs = processedCount > 0 ? (totalMsAll / processedCount).toFixed(1) : "0.0";
    summaryBar.textContent = `Batch complete: ${processedCount}/${files.length} image(s) processed · ${totalObjectsAll} total objects detected · Avg ${avgBatchMs} ms/image (Saved to History).`;
    toast(`Batch detection finished (${processedCount} images saved).`, "success");
  }

  // -------------------- DOWNLOAD DETECTION RESULTS (PNG / JSON / CSV) --------------------
  function requireDownloadRights() {
    if (window.Roles.can("download")) return true;
    window.AuthController?.openAuthModal("login", "Sign in to download detection results.");
    return false;
  }

  function downloadAnnotatedPng() {
    if (!requireDownloadRights()) return;
    const canvas = document.getElementById("result-canvas");
    if (!canvas || canvas.classList.contains("hidden")) return;
    const link = document.createElement("a");
    const base = (currentImageName || "detection").replace(/\.[^.]+$/, "");
    link.download = `${base}_detected.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  }

  function downloadJsonResults() {
    if (!requireDownloadRights()) return;
    const payload = {
      image: currentImageName,
      timestamp: new Date().toISOString(),
      inference_ms: lastInferenceMs,
      total_objects: lastDetections.length,
      counts: countClasses(lastDetections),
      detections: lastDetections
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(currentImageName || "detection").replace(/\.[^.]+$/, "")}_results.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function downloadCsvResults() {
    if (!requireDownloadRights()) return;
    const header = "image,model,class,confidence_pct,x1,y1,x2,y2,inference_ms\n";
    const rows = lastDetections
      .map((d) => {
        const [x1, y1, x2, y2] = d.box.map((v) => v.toFixed(1));
        return `"${currentImageName}","${d.modelTitle}","${d.label}",${(d.score * 100).toFixed(2)},${x1},${y1},${x2},${y2},${lastInferenceMs}`;
      })
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(currentImageName || "detection").replace(/\.[^.]+$/, "")}_results.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // -------------------- INCORRECT DETECTION FEEDBACK MODAL --------------------
  function openFeedbackModal(ctx) {
    if (!window.Roles.can("feedback")) {
      window.AuthController?.openAuthModal("login", "Sign in to report an incorrect detection.");
      return;
    }
    feedbackContext = ctx || {
      detection_id: lastSavedDetectionId,
      image_name: currentImageName || "uploaded_image",
      model_title:
        document.getElementById("detector-select")?.selectedOptions[0]?.text || "Detector"
    };
    document.getElementById("fb-target-label").textContent =
      `Image: ${feedbackContext.image_name} (${feedbackContext.model_title})`;
    document.getElementById("fb-notes").value = "";
    document.getElementById("feedback-modal").classList.remove("hidden");
  }

  function closeFeedbackModal() {
    document.getElementById("feedback-modal").classList.add("hidden");
  }

  // -------------------- INITIALIZATION --------------------
  async function start() {
    if (typeof ort === "undefined") {
      toast("ONNX Runtime Web failed to load. Check /vendor/ort.wasm.min.js.", "error");
      // Keep sign-in and navigation working even if the detector engine is unavailable
      document.querySelectorAll(".nav-btn").forEach((btn) => btn.addEventListener("click", () => switchView(btn.dataset.view)));
      document.querySelectorAll("[data-jump-view]").forEach((btn) => btn.addEventListener("click", () => switchView(btn.dataset.jumpView)));
      await window.AuthController?.initAuth();
      window.AnalyticsController?.initAnalytics();
      switchView(window.Roles.defaultView());
      return;
    }
    ort.env.wasm.wasmPaths = "/vendor/";

    // 1. Load registered models from /api/models
    try {
      const res = await fetch("/api/models");
      models = await res.json();
    } catch (err) {
      toast("Failed to load /api/models: " + err.message, "error");
      models = [];
    }

    const mainSelect = document.getElementById("detector-select");
    const camSelect = document.getElementById("camera-detector-select");
    const optionsHtml =
      `<option value="all">All listed detectors</option>` +
      models.map((m) => `<option value="${esc(m.id)}">${esc(m.title)}</option>`).join("");

    if (mainSelect) mainSelect.innerHTML = optionsHtml;
    if (camSelect) camSelect.innerHTML = optionsHtml;

    // 2. Load built-in sample buttons from /samples.json
    try {
      const sRes = await fetch("/samples.json");
      const samples = await sRes.json();
      const sampleContainer = document.getElementById("sample-buttons");
      if (sampleContainer) {
        sampleContainer.innerHTML = samples
          .map(
            (s) =>
              `<button type="button" class="btn btn-sm btn-outline sample-btn" data-file="${esc(s.file)}" data-name="${esc(s.description || s.title)}">${esc(s.title)}</button>`
          )
          .join("");

        sampleContainer.querySelectorAll(".sample-btn").forEach((btn) => {
          btn.addEventListener("click", async () => {
            try {
              const img = await loadImageFromUrl(btn.dataset.file);
              currentImageEl = img;
              currentImageName = btn.dataset.name;
              currentSourceType = "sample";
              document.getElementById("chosen-file-name").textContent = currentImageName;
              document.getElementById("detect-status").textContent = "Photo ready. Select Detect objects.";
              document.getElementById("no-object-banner").classList.add("hidden");
              renderPreviewOnly(img);
            } catch (err) {
              document.getElementById("detect-status").textContent = err.message;
              toast(err.message, "error");
            }
          });
        });
      }
    } catch {
      // Ignore if samples.json is empty
    }

    // 3. Single File Picker
    document.getElementById("photo-input")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const img = await loadImageFromFile(file);
        currentImageEl = img;
        currentImageName = file.name;
        currentSourceType = "upload";
        document.getElementById("chosen-file-name").textContent = file.name;
        document.getElementById("detect-status").textContent = "Photo ready. Select Detect objects.";
        document.getElementById("no-object-banner").classList.add("hidden");
        renderPreviewOnly(img);
      } catch (err) {
        document.getElementById("detect-status").textContent = err.message;
        toast(err.message, "error");
      }
    });

    // 4. Multiple Image (Batch) Picker
    document.getElementById("batch-input")?.addEventListener("change", (e) => {
      if (e.target.files && e.target.files.length > 0) {
        runBatchDetection(e.target.files);
      }
    });

    // 5. Threshold slider & Detect button
    const slider = document.getElementById("threshold-slider");
    const sliderVal = document.getElementById("threshold-val");
    slider?.addEventListener("input", () => {
      sliderVal.textContent = `${slider.value}%`;
    });

    document.getElementById("btn-detect")?.addEventListener("click", runSingleDetection);

    // 6. Export & Feedback buttons
    document.getElementById("btn-dl-png")?.addEventListener("click", downloadAnnotatedPng);
    document.getElementById("btn-dl-json")?.addEventListener("click", downloadJsonResults);
    document.getElementById("btn-dl-csv")?.addEventListener("click", downloadCsvResults);
    document.getElementById("btn-flag-incorrect")?.addEventListener("click", () => openFeedbackModal());
    document.getElementById("btn-close-feedback")?.addEventListener("click", closeFeedbackModal);

    document.getElementById("form-feedback")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!feedbackContext) return;
      try {
        await window.DB.saveFeedback({
          detection_id: feedbackContext.detection_id,
          image_name: feedbackContext.image_name,
          model_title: feedbackContext.model_title,
          feedback_type: document.getElementById("fb-type").value,
          expected_class: document.getElementById("fb-expected").value,
          notes: document.getElementById("fb-notes").value.trim()
        });
        closeFeedbackModal();
        toast("Feedback saved to database. Thank you!", "success");
      } catch (err) {
        toast(err.message, "error");
      }
    });

    // 7. Navigation & Mobile Menu Toggle
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
    document.querySelectorAll("[data-jump-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.jumpView));
    });
    document.getElementById("btn-mobile-menu")?.addEventListener("click", () => {
      document.getElementById("main-nav")?.classList.toggle("open");
    });

    // 8. Initialize sub-controllers
    await window.AuthController?.initAuth();
    window.CameraController?.initCamera();
    window.AnalyticsController?.initAnalytics();

    // 9. Show the landing view for whoever is signed in (guest / member / admin)
    switchView(window.Roles.defaultView());
  }

  window.AppUI = {
    toast,
    switchView,
    drawBoxes,
    countClasses,
    getSelectedModels,
    openFeedbackModal
  };

  window.addEventListener("DOMContentLoaded", start);
})();
