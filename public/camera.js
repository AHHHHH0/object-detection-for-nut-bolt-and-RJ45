// Real-Time Webcam Detection Module (camera.js)
// Streams live frames via navigator.mediaDevices.getUserMedia(), runs ONNX inference continuously,
// draws live bounding boxes, monitors FPS and latency (ms), and saves snapshots to Detection History.

(function () {
  let stream = null;
  let running = false;
  let lastDetections = [];
  let lastInferenceMs = 0;

  async function startCamera() {
    if (!window.Roles.can("camera")) {
      window.AuthController?.openAuthModal("login", "Sign in to use real-time camera detection.");
      return;
    }
    const video = document.getElementById("camera-video");
    const canvas = document.getElementById("camera-canvas");
    const statusEl = document.getElementById("camera-status");
    const btnStart = document.getElementById("btn-cam-start");
    const btnStop = document.getElementById("btn-cam-stop");
    const btnSnap = document.getElementById("btn-cam-capture");

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      window.AppUI?.toast("Camera API is not supported in this browser.", "error");
      return;
    }

    try {
      statusEl.textContent = "Requesting camera access...";
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });

      video.srcObject = stream;
      await video.play();

      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 480;

      running = true;
      btnStart.disabled = true;
      btnStop.disabled = false;
      btnSnap.disabled = false;
      statusEl.textContent = "Live detection active.";
      loop();
    } catch (err) {
      statusEl.textContent = "Camera access denied or unavailable: " + err.message;
      window.AppUI?.toast("Could not access camera: " + err.message, "error");
    }
  }

  function stopCamera() {
    running = false;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    const video = document.getElementById("camera-video");
    if (video) video.srcObject = null;

    document.getElementById("btn-cam-start").disabled = false;
    document.getElementById("btn-cam-stop").disabled = true;
    document.getElementById("btn-cam-capture").disabled = true;
    document.getElementById("camera-status").textContent = "Camera stopped.";
  }

  async function loop() {
    const video = document.getElementById("camera-video");
    const canvas = document.getElementById("camera-canvas");
    const ctx = canvas.getContext("2d");

    while (running && video && video.readyState >= 2) {
      const models = window.AppUI.getSelectedModels("camera-detector-select");
      const threshold = Number(document.getElementById("camera-threshold").value) / 100;

      if (models.length > 0) {
        const tStart = performance.now();
        let merged = [];
        for (const m of models) {
          const res = await window.Detector.run(video, m, threshold);
          merged = merged.concat(res.detections);
        }
        merged.sort((a, b) => b.score - a.score);
        lastDetections = merged;
        lastInferenceMs = +(performance.now() - tStart).toFixed(1);

        // Draw live video frame + bounding boxes
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        window.AppUI.drawBoxes(ctx, merged);

        // Update live telemetry badges
        const fps = lastInferenceMs > 0 ? (1000 / lastInferenceMs).toFixed(1) : "0.0";
        document.getElementById("cam-latency-badge").textContent = `${lastInferenceMs} ms`;
        document.getElementById("cam-fps-badge").textContent = `${fps} FPS`;
        document.getElementById("cam-count-badge").textContent = `${merged.length} object(s)`;

        const counts = window.AppUI.countClasses(merged);
        document.getElementById("cam-class-summary").innerHTML = `
          <span class="pill pill-bolt">Bolts: ${counts.bolt}</span>
          <span class="pill pill-nut">Nuts: ${counts.nut}</span>
          <span class="pill pill-rj45">RJ45: ${counts.rj45}</span>
        `;
      }

      // Yield briefly to keep UI responsive
      await new Promise((r) => setTimeout(r, 40));
    }
  }

  async function captureSnapshot() {
    if (!window.Roles.can("download")) {
      window.AuthController?.openAuthModal("login", "Sign in to capture and save snapshots.");
      return;
    }
    const canvas = document.getElementById("camera-canvas");
    const select = document.getElementById("camera-detector-select");
    const threshold = Number(document.getElementById("camera-threshold").value);
    const counts = window.AppUI.countClasses(lastDetections);
    const avgConf =
      lastDetections.length > 0
        ? +(
            (lastDetections.reduce((s, d) => s + d.score, 0) / lastDetections.length) *
            100
          ).toFixed(1)
        : 0;

    const snapName = `webcam_capture_${new Date().toISOString().replace(/[:.]/g, "-")}.png`;

    try {
      await window.DB.saveDetection({
      source_type: "camera",
      image_name: snapName,
      model_id: select.value,
      model_title: select.options[select.selectedIndex]?.text || "Live Camera",
      confidence_threshold: threshold,
      inference_ms: lastInferenceMs,
      total_objects: lastDetections.length,
      bolt_count: counts.bolt,
      nut_count: counts.nut,
      rj45_count: counts.rj45,
      avg_confidence: avgConf,
      detections_json: lastDetections
      });
    } catch (err) {
      window.AppUI?.toast("Snapshot downloaded, but saving to history failed: " + err.message, "error");
    }

    // Also trigger PNG download of the captured frame
    const link = document.createElement("a");
    link.download = snapName;
    link.href = canvas.toDataURL("image/png");
    link.click();

    window.AppUI?.toast("Camera snapshot saved to History and downloaded!", "success");
  }

  function initCamera() {
    document.getElementById("btn-cam-start")?.addEventListener("click", startCamera);
    document.getElementById("btn-cam-stop")?.addEventListener("click", stopCamera);
    document.getElementById("btn-cam-capture")?.addEventListener("click", captureSnapshot);

    const slider = document.getElementById("camera-threshold");
    const label = document.getElementById("camera-threshold-val");
    slider?.addEventListener("input", () => {
      label.textContent = `${slider.value}%`;
    });
  }

  window.CameraController = {
    initCamera,
    stopCamera
  };
})();
