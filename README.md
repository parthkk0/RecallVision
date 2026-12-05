# RecallVision

A personal photo library with authentication, uploads, albums, tags, metadata search, and an optional CLIP-powered semantic search service.

## Stack
- Frontend: React + Vite + Tailwind CSS
- Backend: Node.js + Express + MongoDB + Mongoose
- Image storage: Cloudinary
- Optional AI: Python + FastAPI + OpenAI CLIP

## Requirements
- Node.js 20+
- MongoDB Atlas account or local MongoDB
- Cloudinary account
- Python 3.10+ only if enabling AI

## 1. Configure the backend

```bash
cd server
cp .env.example .env
```

Fill in `MONGO_URI`, `JWT_SECRET`, and Cloudinary credentials.

Install and run:

```bash
npm install
npm run dev
```

Backend runs at `http://localhost:5000`.

## 2. Configure the frontend

In a second terminal:

```bash
cd client
cp .env.example .env
npm install
npm run dev
```

Open the Vite URL, usually `http://localhost:5173`.

Register an account, then upload photos.

## 3. Optional AI service (Semester 2)

In a third terminal:

```bash
cd ai-service
python -m venv .venv
```

Windows:
```powershell
.venv\Scripts\activate
```

macOS/Linux:
```bash
source .venv/bin/activate
```

Install dependencies:

```bash
pip install -r requirements.txt
```

Run:

```bash
uvicorn main:app --reload --port 8000
```

Set `AI_SERVICE_URL=http://localhost:8000` in `server/.env` and restart the backend.
The first CLIP model load downloads model weights and may take time. CPU inference works but can be slow.

## Features included

### Semester 1
- User registration and login
- JWT-protected photo APIs
- Upload photos to Cloudinary
- Photo gallery
- Search by title, album, and tags
- Edit title, album, and tags
- Delete photos
- User-scoped database queries

### Semester 2
- Generate CLIP embeddings for newly uploaded photos (when AI service is enabled)
- Natural-language text-to-image similarity search
- Backfill embeddings for photos uploaded before enabling AI

## API overview

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Create account |
| POST | `/api/auth/login` | Login |
| GET | `/api/auth/me` | Current user |
| POST | `/api/photos/upload` | Upload photo |
| GET | `/api/photos` | List/search photos |
| PATCH | `/api/photos/:id` | Update photo metadata |
| DELETE | `/api/photos/:id` | Delete photo |
| GET | `/api/photos/ai-search?q=...` | Semantic search (AI enabled) |
| POST | `/api/photos/:id/refresh-embedding` | Generate missing embedding |

All `/api/photos` endpoints require `Authorization: Bearer <token>`.

## Important production notes
- Replace the development JWT secret with a long random secret.
- Use HTTPS in deployment.
- Add email verification, password reset, account deletion, rate limiting, and secure HTTP-only cookie authentication before public launch.
- Configure Cloudinary upload restrictions and monitor storage/bandwidth quotas.
- This starter validates file size and MIME type; for production, also decode and re-encode images and consider malware scanning.
- Semantic search runs over the user's stored embeddings in application memory. This is suitable for a student demo, not a large production library. Use a vector database/index for scale.
- Similarity is a ranking score, not a probability or guaranteed accuracy.
