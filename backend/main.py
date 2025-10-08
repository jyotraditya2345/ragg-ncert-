from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from sqlmodel import SQLModel, Field, Session, create_engine, select
from typing import Optional, List, Dict, Any, Tuple, Union
import os, io, uuid, json, os.path as p, re, time
from pypdf import PdfReader
from pdfminer.high_level import extract_text
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
from dataclasses import dataclass
import requests

DATABASE_URL = "sqlite:///./app.db"
engine = create_engine(DATABASE_URL, echo=False)

STORAGE_DIR = p.join(p.dirname(__file__), "storage")
PDF_DIR = p.join(STORAGE_DIR, "pdfs")
os.makedirs(PDF_DIR, exist_ok=True)

YOUTUBE_API_KEY = os.getenv("YOUTUBE_API_KEY")

app = FastAPI(title="BeyondChats-FSWD Backend", version="0.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------- Models ----------

class QuizAttempt(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    pdf_id: str
    quiz_type: str  # MCQ, SAQ, LAQ or MIXED
    score: float
    total: int
    details: str  # JSON
    strengths: str  # JSON list
    weaknesses: str  # JSON list

class PDFDoc(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    pdf_id: str
    filename: str
    pages: int
    meta_json: str

def init_db():
    SQLModel.metadata.create_all(engine)

@app.on_event("startup")
def on_startup():
    init_db()

# ---------- Utils ----------

def pdf_path(pdf_id: str) -> str:
    return p.join(PDF_DIR, f"{pdf_id}.pdf")

def save_upload(file: UploadFile) -> str:
    ext = p.splitext(file.filename)[1].lower()
    if ext not in [".pdf"]:
        raise HTTPException(status_code=400, detail="Only PDF files allowed.")
    pdf_id = str(uuid.uuid4())
    path = pdf_path(pdf_id)
    with open(path, "wb") as f:
        f.write(file.file.read())
    return pdf_id

def load_text_by_page(path: str) -> List[str]:
    reader = PdfReader(path)
    per_page = []
    for i in range(len(reader.pages)):
        text = reader.pages[i].extract_text() or ""
        if not text.strip():
            try:
                txt = extract_text(path, page_numbers=[i]) or ""
                per_page.append(txt)
            except Exception:
                per_page.append("")
        else:
            per_page.append(text)
    return per_page

def chunk_pages(pages: List[str], window:int=1, stride:int=1, pdf_id:str="") -> List[Dict[str, Any]]:
    chunks = []
    for i in range(0, len(pages), stride):
        text = "\n".join(p.strip() for p in pages[i:i+window] if p)
        if text.strip():
            chunks.append({
                "pdf_id": pdf_id,
                "page_start": i+1,
                "page_end": min(i+window, len(pages)),
                "text": text
            })
    return chunks

def build_tfidf_index(chunks: List[Dict[str, Any]]):
    corpus = [c["text"] for c in chunks]
    if not corpus:
        raise ValueError("No text to index")
    vect = TfidfVectorizer(stop_words="english", max_df=0.9)
    X = vect.fit_transform(corpus)
    return vect, X

# Cache (simple, in-memory)
DOC_CACHE: Dict[str, Dict[str, Any]] = {}
GLOBAL_INDEX: Dict[str, Any] = {}  # {"chunks":[...], "vect":..., "X":...}

# ---------- API ----------

@app.get("/health")
def health():
    return {"ok": True, "indexed_pdfs": list(DOC_CACHE.keys()), "global_index_size": len(GLOBAL_INDEX.get("chunks", []))}

@app.post("/upload")
async def upload_pdf(file: UploadFile = File(...)):
    pdf_id = save_upload(file)
    path = pdf_path(pdf_id)
    try:
        pages = load_text_by_page(path)
        meta = {"original_filename": file.filename}
        with Session(engine) as s:
            doc = PDFDoc(pdf_id=pdf_id, filename=file.filename, pages=len(pages), meta_json=json.dumps(meta))
            s.add(doc); s.commit()
        DOC_CACHE[pdf_id] = {"pages": pages}  # minimal cache
        return {"pdf_id": pdf_id, "pages": len(pages), "filename": file.filename}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/pdfs")
def list_pdfs():
    with Session(engine) as s:
        docs = s.exec(select(PDFDoc)).all()
        return [{"pdf_id": d.pdf_id, "filename": d.filename, "pages": d.pages} for d in docs]

@app.get("/pdf/{pdf_id}")
def get_pdf(pdf_id: str):
    path = pdf_path(pdf_id)
    if not os.path.exists(path):
        raise HTTPException(404, "Not found")
    return FileResponse(path, media_type="application/pdf")

# ---------- RAG Indexing ----------

def ensure_pdf_index(pdf_id: str):
    entry = DOC_CACHE.get(pdf_id)
    path = pdf_path(pdf_id)
    if not os.path.exists(path):
        raise HTTPException(404, f"PDF {pdf_id} not found")
    if not entry or "chunks" not in entry or "vect" not in entry:
        pages = entry["pages"] if entry and "pages" in entry else load_text_by_page(path)
        chunks = chunk_pages(pages, window=1, stride=1, pdf_id=pdf_id)
        vect, X = build_tfidf_index(chunks) if chunks else (None, None)
        DOC_CACHE[pdf_id] = {"pages": pages, "chunks": chunks, "vect": vect, "X": X}

def build_global_index():
    # Merge chunks of all PDFs
    all_chunks: List[Dict[str, Any]] = []
    with Session(engine) as s:
        docs = s.exec(select(PDFDoc)).all()
        for d in docs:
            ensure_pdf_index(d.pdf_id)
            all_chunks.extend(DOC_CACHE[d.pdf_id]["chunks"])
    if not all_chunks:
        raise HTTPException(400, "No text available to index.")
    vect, X = build_tfidf_index(all_chunks)
    GLOBAL_INDEX.clear()
    GLOBAL_INDEX.update({"chunks": all_chunks, "vect": vect, "X": X})
    return {"ok": True, "documents": len(set(c['pdf_id'] for c in all_chunks)), "chunks": len(all_chunks)}

@app.post("/rag/reindex")
def rag_reindex():
    return build_global_index()

def query_index(question: str, scope: Union[str, List[str]]) -> Tuple[str, List[Dict[str, Any]]]:
    # scope: "all" | pdf_id | list[pdf_id]
    if isinstance(scope, list) or (isinstance(scope, str) and scope != "all"):
        # Restricted to subset
        pdf_ids = scope if isinstance(scope, list) else [scope]
        sub_chunks = []
        for pid in pdf_ids:
            ensure_pdf_index(pid)
            sub_chunks.extend(DOC_CACHE[pid]["chunks"])
        if not sub_chunks:
            raise HTTPException(400, "No chunks for the selected scope.")
        vect, X = build_tfidf_index(sub_chunks)
        q = vect.transform([question])
        sims = cosine_similarity(q, X).flatten()
        top_idx = sims.argsort()[::-1][:5]
        hits, answer_bits = [], []
        for idx in top_idx:
            ch = sub_chunks[idx]
            snippet = ch["text"][:400].replace("\n", " ")
            hits.append({"pdf_id": ch["pdf_id"], "page_start": ch["page_start"], "page_end": ch["page_end"], "snippet": snippet})
            answer_bits.append(snippet)
        answer = " ".join(answer_bits)[:1200]
        return answer, hits

    # Global
    if not GLOBAL_INDEX.get("chunks"):
        build_global_index()
    vect, X, chunks = GLOBAL_INDEX["vect"], GLOBAL_INDEX["X"], GLOBAL_INDEX["chunks"]
    q = vect.transform([question])
    sims = cosine_similarity(q, X).flatten()
    top_idx = sims.argsort()[::-1][:5]
    hits, answer_bits = [], []
    for idx in top_idx:
        ch = chunks[idx]
        snippet = ch["text"][:400].replace("\n", " ")
        hits.append({"pdf_id": ch["pdf_id"], "page_start": ch["page_start"], "page_end": ch["page_end"], "snippet": snippet})
        answer_bits.append(snippet)
    answer = " ".join(answer_bits)[:1200]
    return answer, hits

@app.post("/rag/ask")
async def rag_ask(payload: Dict[str, Any]):
    question = payload.get("question", "")
    scope = payload.get("scope", "all")  # "all" | pdf_id | [pdf_id]
    if not question:
        raise HTTPException(400, "question required")
    answer, hits = query_index(question, scope)
    return {"answer": answer, "citations": hits}

# ---------- Quiz (per-PDF) ----------

from random import choice, randint, sample

def make_mcq_from_sentence(sent: str) -> Dict[str, Any]:
    words = [w for w in re.findall(r"[A-Za-z]{5,}", sent)][:8]
    if len(words) < 4:
        words = list(set(words + ["concept", "theory", "energy", "motion", "vector", "momentum", "entropy"]))
    correct = choice(words)
    distract = list(set(words + ["mass", "force", "work", "power", "charge", "field", "density", "pressure"]))
    options = list(dict.fromkeys(sample(distract, k=min(4, len(distract)))))
    if correct not in options:
        if options:
            options[randint(0, len(options)-1)] = correct
        else:
            options = [correct]
    return {
        "type": "MCQ",
        "question": f"What is the most relevant keyword related to this line?\n\"{sent.strip()}\"",
        "options": options,
        "answer": correct,
        "explanation": f"The sentence discusses '{correct}', which is central to the idea."
    }

def make_saq_from_sentence(sent: str) -> Dict[str, Any]:
    return {
        "type": "SAQ",
        "question": f"Explain the meaning of: \"{sent.strip()}\" in 2-3 lines.",
        "answer": None,
        "explanation": "Look for definitions, laws, or relationships indicated in the line."
    }

def make_laq_from_paragraph(para: str) -> Dict[str, Any]:
    return {
        "type": "LAQ",
        "question": f"Write a short note (6-8 lines) on the following topic based on the text:\n\"{para[:180].strip()}...\"",
        "answer": None,
        "explanation": "Include key principles, formulas (if any), and examples."
    }

@app.post("/quiz/generate")
async def quiz_generate(payload: Dict[str, Any]):
    pdf_id = payload.get("pdf_id")
    quiz_type = payload.get("quiz_type", "MIXED")
    num_questions = int(payload.get("num_questions", 10))
    if not pdf_id:
        raise HTTPException(400, "pdf_id required")
    path = pdf_path(pdf_id)
    if not os.path.exists(path):
        raise HTTPException(404, "PDF not found")
    entry = DOC_CACHE.get(pdf_id)
    if not entry or "pages" not in entry:
        pages = load_text_by_page(path)
        DOC_CACHE[pdf_id] = {"pages": pages}
    pages = DOC_CACHE[pdf_id]["pages"]
    lines = []
    for ptxt in pages:
        for line in re.split(r"[.\n]\s+", ptxt):
            if len(line.strip()) > 40:
                lines.append(line.strip())
    if not lines:
        raise HTTPException(500, "Could not extract text from PDF.")
    qs = []
    pool = sample(lines, min(len(lines), max(10, num_questions)))
    for ln in pool[:num_questions]:
        if quiz_type == "MCQ":
            qs.append(make_mcq_from_sentence(ln))
        elif quiz_type == "SAQ":
            qs.append(make_saq_from_sentence(ln))
        elif quiz_type == "LAQ":
            qs.append(make_laq_from_paragraph(ln))
        else:
            kind = choice(["MCQ", "SAQ", "LAQ"])
            qs.append(make_mcq_from_sentence(ln) if kind=="MCQ" else make_saq_from_sentence(ln) if kind=="SAQ" else make_laq_from_paragraph(ln))
    return {"questions": qs}

@app.post("/quiz/submit")
async def quiz_submit(payload: Dict[str, Any]):
    pdf_id = payload.get("pdf_id", "unknown")
    quiz_type = payload.get("quiz_type", "MIXED")
    answers = payload.get("answers", [])
    if not isinstance(answers, list):
        raise HTTPException(400, "answers must be a list")
    correct = 0
    total = 0
    details = []
    for a in answers:
        total += 1
        if a.get("type") == "MCQ":
            user = a.get("user_answer")
            cor = a.get("correct")
            ok = (user == cor)
            if ok: correct += 1
            details.append({"ok": ok, "q": a.get("question"), "user": user, "correct": cor})
        else:
            details.append({"ok": None, "q": a.get("question"), "note": "Manual review suggested"})
    score = (correct/total)*100 if total else 0.0
    strengths = ["mastery"] if score >= 60 else []
    weaknesses = [] if score >= 60 else ["revise-basics"]
    with Session(engine) as s:
        att = QuizAttempt(pdf_id=pdf_id, quiz_type=quiz_type, score=score, total=total,
                          details=json.dumps(details), strengths=json.dumps(strengths), weaknesses=json.dumps(weaknesses))
        s.add(att); s.commit()
    return {"score": score, "total": total, "details": details, "strengths": strengths, "weaknesses": weaknesses}

@app.get("/progress")
def progress():
    with Session(engine) as s:
        attempts = s.exec(select(QuizAttempt).order_by(QuizAttempt.id.desc())).all()
        return [{
            "id": a.id, "pdf_id": a.pdf_id, "quiz_type": a.quiz_type, "score": a.score, "total": a.total,
            "strengths": json.loads(a.strengths), "weaknesses": json.loads(a.weaknesses)
        } for a in attempts]

# ---------- YouTube Suggester ----------

def top_keywords_from_hits(hits: List[Dict[str, Any]], k:int=6) -> List[str]:
    text = " ".join(h["snippet"] for h in hits)
    tokens = re.findall(r"[A-Za-z]{4,}", text.lower())
    stop = set(("this that with from into over under about above because while when which their there these those such therefore however where whose among using based upon being shall could would might into upon into between within through"))
    freq = {}
    for t in tokens:
        if t in stop: continue
        freq[t] = freq.get(t, 0) + 1
    keys = sorted(freq.items(), key=lambda x: x[1], reverse=True)[:k]
    return [w for w,_ in keys]

@app.post("/suggest/youtube")
def suggest_youtube(payload: Dict[str, Any]):
    question = payload.get("question") or payload.get("topic") or ""
    scope = payload.get("scope", "all")
    if not question:
        raise HTTPException(400, "question/topic required")

    # Use the same retrieval to find context, then build query
    answer, hits = query_index(question, scope)
    keywords = top_keywords_from_hits(hits) or re.findall(r"[A-Za-z]{4,}", question)[:6]
    query = " ".join(keywords) or question

    results = []
    if YOUTUBE_API_KEY:
        try:
            url = f"https://www.googleapis.com/youtube/v3/search"
            params = {"key": YOUTUBE_API_KEY, "part": "snippet", "q": query, "type": "video", "maxResults": 6, "safeSearch":"none"}
            r = requests.get(url, params=params, timeout=8)
            r.raise_for_status()
            data = r.json()
            for item in data.get("items", []):
                vid = item["id"]["videoId"]
                title = item["snippet"]["title"]
                channel = item["snippet"]["channelTitle"]
                results.append({"title": title, "channel": channel, "url": f"https://www.youtube.com/watch?v={vid}"})
        except Exception as e:
            # fail open to non-API links
            pass

    if not results:
        # Fallback to plain YouTube search URLs
        base = "https://www.youtube.com/results?search_query="
        results = [{"title": f"Search: {query}", "channel": "YouTube", "url": base + requests.utils.quote(query)}]

    return {"query": query, "videos": results}
