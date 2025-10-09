# BeyondChats - FSWD (StudyBuddy)

Now with **GLOBAL RAG indexing**, **YouTube suggestions**, and **scope-aware chat**.

## Run locally

### Backend
```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm i
npm run dev
```

### Configure (optional)
- `backend/.env`: `YOUTUBE_API_KEY` for rich video results (fallback links work without key)
- `frontend/.env`: `VITE_API_BASE=http://localhost:8000`

## Endpoints (new)
- `POST /rag/reindex` → builds a **global index** across all PDFs
- `POST /rag/ask` body `{ question, scope }` where `scope` is `"all" | "<pdf_id>" | ["<pdf_id>", ...]`
- `POST /suggest/youtube` body `{ question, scope }` → returns `{ query, videos[] }`

## Flow
1. Upload one or more PDFs.
2. Click **Index All** (or it auto-builds on first global query).
3. Ask in Chat with **All PDFs** or Single PDF scope.
4. Click **YouTube** for suggestions tied to the retrieved context.
5. Generate a quiz on a chosen PDF and submit to record progress.


## 🟢 One-command start
From the project root:
```bash
npm install   # first time only
npm start     # starts backend + frontend together
```

https://github.com/user-attachments/assets/8304cde2-f8d2-4e2f-8807-f531fa7fa45d


- Backend: http://localhost:8000
- Frontend: http://localhost:5173
