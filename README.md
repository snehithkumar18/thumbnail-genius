# Thumbly — AI YouTube Thumbnail Editor

[![CI](https://github.com/snehithkumar18/thumbnail-genius/actions/workflows/ci.yml/badge.svg)](https://github.com/snehithkumar18/thumbnail-genius/actions/workflows/ci.yml)
[![Live App](https://img.shields.io/badge/Live-thumb--ly.vercel.app-8B47FF)](https://thumb-ly.vercel.app)

**[Watch the 60-Second Demo Video](https://github.com/snehithkumar18/thumbnail-genius/releases/download/v1.0.0-demo/thumbly-demo-60s.mp4)** | **[Open Live App](https://thumb-ly.vercel.app)**

Thumbly is a full-stack AI YouTube thumbnail editor that decomposes any reference or generated thumbnail into editable layers (text, subjects, graphics, background) on an interactive **React-Konva** canvas, backed by **FastAPI** computer-vision workers (**YOLOv8**, **Segment Anything**, **EasyOCR / PaddleOCR**, **InsightFace**, **GFPGANv1.4**), **Gemini** generation/scoring, **BullMQ + Redis** async job queues, and **Supabase** auth/storage.

---

## Screenshots

| Landing Page | Smart Editor Workspace |
| :---: | :---: |
| ![Thumbly Landing Page](docs/screenshots/landing.png) | ![Thumbly Smart Editor](docs/screenshots/editor.png) |

| Subject Cutout (Alpha Matte) | Face Restoration Before & After (GFPGANv1.4) |
| :---: | :---: |
| ![Subject Cutout](docs/screenshots/subject-cutout.png) | ![GFPGAN Face Restoration](docs/screenshots/face-restoration.png) |

---

## Architecture

```mermaid
flowchart LR
    U[Creator Browser] --> FE["React + TypeScript + Vite<br/>Tailwind & React-Konva Canvas"]
    FE -->|Auth / Storage / Edge Functions| SB["Supabase<br/>(Postgres, Auth, Storage)"]
    FE -->|REST / Multipart| API["Fastify API Gateway<br/>(smart-editor-service :3001)"]
    API -->|Enqueue Detect & Replace Jobs| Q["Redis + BullMQ Queues"]
    Q -->|Dispatch Vision Tasks| AI["FastAPI Vision Service<br/>(smart-editor-ai :8000 / :7860)"]
    AI -->|Layer Decomposition| DET["YOLOv8 + SAM + EasyOCR/PaddleOCR"]
    AI -->|Face Swap & Restore| FACE["InsightFace + GFPGANv1.4 + LAB Color Transfer"]
    API -->|Generative Edits & Scoring| GEN["Google Gemini / Fal.ai"]
```

---

## Measured Segmentation Pipeline Latency

Benchmarked locally on **10 real 1376x768 thumbnails** resized to `max_dim=1024` (`1024x571`) through `resize_image` + `build_layers` (YOLOv8 + PaddleOCR + contour/layer decomposition) after 1 warmup pass (`5.23s` cold model init):

- **Machine**: Windows 10 (AMD64), Intel64 Family 6 Model 170 Stepping 4 (18 logical cores), 15.4 GB RAM, **CPU only (no CUDA)**
- **Median latency**: **5.12s**
- **Worst (max) latency**: **28.14s** (35 detected layers)
- **Min / Mean latency**: **2.69s** / **7.67s**

> Note: GPU-accelerated (`CUDA`) inference latencies are not measured here `[verify]`.

---

## What Was Scaffolded vs. What I Built

- **Scaffolded with Lovable**: Initial React/Vite project shell, Tailwind + shadcn/ui component primitives, and base marketing/auth/dashboard page layouts.
- **Built by Me**:
  - **FastAPI Vision Pipeline (`smart-editor-ai/`)**: Multi-stage thumbnail layer decomposition (`/detect`) combining YOLOv8, Segment Anything (`sam_vit_b_01ec64.pth`), OCR (`EasyOCR` / `PaddleOCR`), text/subject Navier-Stokes inpainting (`/erase-text`), LAB color-transfer compositing (`/blend-composite`), and InsightFace (`inswapper_128.onnx`) + GFPGANv1.4 (`/face-swap`).
  - **Async Job & API Layer (`smart-editor-service/`)**: Fastify API server with Zod validation, BullMQ + Redis job queues (`smart-editor-detect`, `smart-editor-replace`), and Supabase integration.
  - **Interactive Editor & Billing**: React-Konva layer manipulation integration, Supabase Edge Functions, and dual-gateway checkout routing (Cashfree for India/INR, Dodo Payments for international/USD).

---

## Running Locally

### 1. Frontend (React + Vite)

```bash
cd frontend
npm install
npm run dev
```

Runs on `http://localhost:8080` (configure `frontend/.env` using `.env.example`).

### 2. Backend & Vision Services (Manual)

**FastAPI Vision Service (`smart-editor-ai`)**:
```bash
cd smart-editor-ai
python -m venv .venv
# Windows: .venv\Scripts\activate | macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python download_models.py
uvicorn app:app --host 0.0.0.0 --port 8000
```

**Fastify + BullMQ Service (`smart-editor-service`)** (requires Redis on `6379`):
```bash
cd smart-editor-service
npm install
npm run dev
```

### 3. Docker Compose (Redis + Vision Service + Fastify API)

```bash
cp .env.example .env
# Fill in your API keys in .env
docker compose up --build
```

### 4. Vision API Tests

```bash
pytest smart-editor-ai/tests -v
```

---

## Environment Variables

See [`.env.example`](.env.example) for the template:

- **Supabase**: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
- **API & Queue**: `PORT`, `REDIS_URL`, `SMART_EDITOR_AI_URL`, `BYPASS_CREDITS`, `VITE_SMART_EDITOR_API_BASE`
- **AI Providers**: `GEMINI_API_KEY`, `FAL_KEY`, `HF_TOKEN`
- **Payments**: `DODO_WEBHOOK_SECRET`, `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV`
