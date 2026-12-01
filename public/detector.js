// Core ONNX Runtime Web Detection Engine (detector.js)
// Handles 320x320 aspect-ratio-preserving letterboxing, WASM inference, coordinate decoding,
// 0.45 IoU Non-Maximum Suppression (NMS), and client-side inference time monitoring (ms).

(function () {
  const sessionCache = new Map();

  // Resizes image onto a 320x320 gray (114,114,114) square and builds a normalized [1, 3, H, W] Float32 tensor
  function prepare(source, inputSize) {
    const srcW = source.videoWidth || source.naturalWidth || source.width;
    const srcH = source.videoHeight || source.naturalHeight || source.height;

    const scale = Math.min(inputSize / srcW, inputSize / srcH);
    const newW = Math.round(srcW * scale);
    const newH = Math.round(srcH * scale);
    const padX = Math.floor((inputSize - newW) / 2);
    const padY = Math.floor((inputSize - newH) / 2);

    const canvas = document.createElement("canvas");
    canvas.width = inputSize;
    canvas.height = inputSize;
    const ctx = canvas.getContext("2d");

    // Fill letterbox background with YOLO standard neutral gray (114, 114, 114)
    ctx.fillStyle = "rgb(114, 114, 114)";
    ctx.fillRect(0, 0, inputSize, inputSize);
    ctx.drawImage(source, 0, 0, srcW, srcH, padX, padY, newW, newH);

    const imageData = ctx.getImageData(0, 0, inputSize, inputSize).data;
    const area = inputSize * inputSize;
    const floatData = new Float32Array(3 * area);

    // Convert RGBA interleaved pixels into NCHW planar RGB normalized to [0, 1]
    for (let i = 0; i < area; i++) {
      const p = i * 4;
      floatData[i] = imageData[p] / 255.0;
      floatData[area + i] = imageData[p + 1] / 255.0;
      floatData[2 * area + i] = imageData[p + 2] / 255.0;
    }

    const tensor = new ort.Tensor("float32", floatData, [1, 3, inputSize, inputSize]);
    return { tensor, scale, padX, padY, srcW, srcH };
  }

  // Computes Intersection-over-Union (IoU) between two [left, top, right, bottom] boxes
  function overlap(boxA, boxB) {
    const x1 = Math.max(boxA[0], boxB[0]);
    const y1 = Math.max(boxA[1], boxB[1]);
    const x2 = Math.min(boxA[2], boxB[2]);
    const y2 = Math.min(boxA[3], boxB[3]);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    if (inter <= 0) return 0;
    const areaA = (boxA[2] - boxA[0]) * (boxA[3] - boxA[1]);
    const areaB = (boxB[2] - boxB[0]) * (boxB[3] - boxB[1]);
    return inter / (areaA + areaB - inter);
  }

  // Decodes raw YOLO11 ONNX output [1, 4 + numClasses, numPreds] into original image coordinates
  function decode(output, meta, labels, threshold) {
    const dims = output.dims;
    const data = output.data;
    const numChannels = dims[1];
    const numPreds = dims[2];
    const numClasses = labels.length;

    if (numChannels !== 4 + numClasses) {
      throw new Error(
        `Model output shape mismatch: expected ${4 + numClasses} channels for labels [${labels.join(", ")}], got ${numChannels}.`
      );
    }

    const candidates = [];
    for (let i = 0; i < numPreds; i++) {
      let bestClass = 0;
      let bestScore = -Infinity;

      for (let c = 0; c < numClasses; c++) {
        const score = data[(4 + c) * numPreds + i];
        if (score > bestScore) {
          bestScore = score;
          bestClass = c;
        }
      }

      if (bestScore < threshold) continue;

      const cx = data[0 * numPreds + i];
      const cy = data[1 * numPreds + i];
      const w = data[2 * numPreds + i];
      const h = data[3 * numPreds + i];

      // Undo letterbox offset and scaling back to original source image dimensions
      const left = Math.max(0, (cx - w / 2 - meta.padX) / meta.scale);
      const top = Math.max(0, (cy - h / 2 - meta.padY) / meta.scale);
      const right = Math.min(meta.srcW, (cx + w / 2 - meta.padX) / meta.scale);
      const bottom = Math.min(meta.srcH, (cy + h / 2 - meta.padY) / meta.scale);

      if (right > left && bottom > top) {
        candidates.push({
          label: labels[bestClass],
          score: bestScore,
          box: [left, top, right, bottom]
        });
      }
    }

    // Non-Maximum Suppression (IoU threshold = 0.45, max 300 detections)
    candidates.sort((a, b) => b.score - a.score);
    const kept = [];
    for (const cand of candidates) {
      const suppressed = kept.some(
        (existing) => existing.label === cand.label && overlap(existing.box, cand.box) > 0.45
      );
      if (!suppressed) {
        kept.push(cand);
        if (kept.length >= 300) break;
      }
    }

    return kept;
  }

  async function getSession(modelFile) {
    if (sessionCache.has(modelFile)) {
      return sessionCache.get(modelFile);
    }
    const session = await ort.InferenceSession.create(modelFile, {
      executionProviders: ["wasm"]
    });
    sessionCache.set(modelFile, session);
    return session;
  }

  // Runs detection for a single model and returns { detections, inferenceMs }
  async function run(source, model, threshold = 0.25) {
    const t0 = performance.now();
    const session = await getSession(model.file);
    const meta = prepare(source, model.size || 320);

    try {
      const feeds = { [session.inputNames[0]]: meta.tensor };
      const results = await session.run(feeds);
      const output = results[session.outputNames[0]];
      const detections = decode(output, meta, model.labels, threshold).map((d) => ({
        ...d,
        modelId: model.id,
        modelTitle: model.title
      }));
      const inferenceMs = +(performance.now() - t0).toFixed(2);
      return { detections, inferenceMs };
    } finally {
      if (meta.tensor && typeof meta.tensor.dispose === "function") {
        meta.tensor.dispose();
      }
    }
  }

  window.Detector = { run };
})();
