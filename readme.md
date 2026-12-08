# Hardware & Network Component Object Detection System (Bolt, Nut & RJ45)

A full-stack Node.js web application for real-time and batch object detection of **bolts**, **nuts**, and **RJ45** modular connectors. The application runs three independently trained **Ultralytics YOLO11n** models directly in the user's browser via **ONNX Runtime Web (WebAssembly SIMD)** and persists user accounts, detection histories, analytics, and user feedback in **Supabase**.

---

## Live Deployment & Links

* **Live Vercel Application:** `[https://object-detection-for-nut-bolt-and-r.vercel.app/]`
* **GitHub Repository:** `[https://github.com/AHHHHH0/object-detection-for-nut-bolt-and-RJ45]`
* **Models API Endpoint:** `https://object-detection-for-nut-bolt-and-r.vercel.app/api/models` 
---

## Key Features

1. **Multi-Model Selection:** Switch between individual detectors (`Bolt`, `Nut`, `RJ45`) or run combined detection across all registered models.
2. **Multiple Input Modes:** Supports single-image upload, multi-image batch processing, built-in sample images (`Bolt.jpg`, `Nut.jpg`, `RJ45.jpg`), and real-time webcam/mobile camera streams.
3. **Client-Side ONNX Inference:** Preprocesses images (`320x320` letterbox resize, normalization to Float32 tensor `[1, 3, 320, 320]`) and executes inference locally in the browser with per-class Non-Maximum Suppression (`IoU > 0.45`) and millisecond inference timing (`inference_ms`).
4. **Interactive Controls & Visualization:** Adjustable confidence threshold slider, real-time bounding-box canvas overlay, per-class object counters (`bolt_count`, `nut_count`, `rj45_count`), zero-object detection alerts, and annotated image downloads.
5. **Authentication & Role-Based Access Control (RBAC):** Powered by Supabase Auth and `public.profiles` supporting `member` and `admin` roles.
6. **History, Analytics & Reporting:** Persistent detection logs with search/filtering, visual analytics dashboard, model evaluation metrics view, CSV/PDF report generation, and incorrect-detection feedback reporting (`false_positive`, `missed_detection`, `wrong_class`).

---

## Project Structure

```text
object-detection-for-nut-bolt-and-RJ45-main/
├── api/
│   └── models.js               # Serverless API endpoint serving models.json
├── public/
│   ├── example/
│   │   ├── Bolt.jpg            # Sample test image for Bolt detector
│   │   ├── Nut.jpg             # Sample test image for Nut detector
│   │   └── RJ45.jpg            # Sample test image for RJ45 detector
│   ├── models/
│   │   ├── bolt.onnx           # Trained YOLO11n ONNX model for Bolt (class 0)
│   │   ├── nut.onnx            # Trained YOLO11n ONNX model for Nut (class 0)
│   │   ├── rj45.onnx           # Trained YOLO11n ONNX model for RJ45 (class 0)
│   │   └── hardware.onnx       # Combined multi-class hardware ONNX model
│   ├── vendor/                 # ONNX Runtime Web 1.22.0 WASM binaries & licenses
│   ├── analytics.js            # Detection analytics charts and report export logic
│   ├── app.js                  # Main UI controller, batch handler, and box rendering
│   ├── auth.js                 # Supabase authentication (login, register, logout)
│   ├── camera.js               # Real-time camera stream and frame capture
│   ├── config.js               # Supabase project URL and public Anon Key configuration
│   ├── credits.html            # Software and dataset attribution page
│   ├── db.js                   # Supabase CRUD operations for detections and feedback
│   ├── detector.js             # Tensor preprocessing, ONNX inference session, and NMS
│   ├── index.html              # Single-page responsive web interface
│   ├── roles.js                # Role verification and admin access management
│   ├── samples.json            # Metadata manifest for built-in sample images
│   └── style.css               # Responsive desktop and mobile stylesheet
├── supabase/
│   └── schema.sql              # PostgreSQL tables, constraints, triggers, and RLS policies
├── DATABASE_STRUCTURE.md       # Relational schema and ERD documentation
├── local.cjs                   # Local Node.js development server
├── models.json                 # Active model registry (IDs, titles, paths, input size, labels)
├── package.json                # Node.js project manifest and scripts
├── package-lock.json           # Dependency lockfile
└── vercel.json                 # Vercel routing and static output configuration
```

---

## Prerequisites

* **Node.js:** v20.x or v24.x (includes `npm`)
* **Web Browser:** Modern browser with WebAssembly SIMD support (Chrome, Edge, Firefox, Safari)
* **Supabase Account:** Active project with PostgreSQL database and Email/Password Auth enabled

---

## Local Setup & Execution Instructions

### 1. Clone the Repository
```bash
git clone [INSERT YOUR GITHUB REPOSITORY URL]
cd object-detection-for-nut-bolt-and-RJ45-main
```

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Supabase Database
1. Open your **Supabase Dashboard** $\rightarrow$ **SQL Editor**.
2. Copy the contents of `supabase/schema.sql` and run the query to create the `public.profiles`, `public.detections`, and `public.feedback` tables along with their foreign keys and Row-Level Security (RLS) policies.
3. Open `public/config.js` and verify your Supabase project credentials are set (do not commit private `service_role` keys):
   ```javascript
   window.APP_CONFIG = {
     SUPABASE_URL: "https://your-project-id.supabase.co",
     SUPABASE_ANON_KEY: "your-public-anon-key"
   };
   ```

### 4. Start the Local Node.js Server
```bash
npm start
```
* Open `http://localhost:3000` in your browser to access the web application.
* Open `http://localhost:3000/api/models` to verify the JSON model registry loads properly.

---

## Deployment on Vercel

1. Push the repository contents to your GitHub `main` branch.
2. Log in to **Vercel** and click **Add New... $\rightarrow$ Project**, then import your GitHub repository.
3. Confirm the build settings (pre-configured via `vercel.json`):
   * **Framework Preset:** `Other`
   * **Root Directory:** `./`
   * **Output Directory:** `public`
4. Click **Deploy** and verify that both the homepage and `/api/models` resolve on your production domain.

---

## License & Acknowledgments

* Built with **Ultralytics YOLO11n** and **Microsoft ONNX Runtime Web 1.22.0** (see `public/vendor/LICENSE.txt` and `public/vendor/ThirdPartyNotices.txt`).