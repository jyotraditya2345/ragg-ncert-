import { useEffect, useState } from 'react'
import { api, API_BASE } from '../api'

type Doc = { pdf_id: string, filename: string, pages: number }
type Question = { type: string, question: string, options?: string[], answer?: string, explanation?: string }

export default function Learn(){
  const [docs, setDocs] = useState<Doc[]>([])
  const [active, setActive] = useState<string>('')
  const [questions, setQuestions] = useState<Question[]>([])
  const [answers, setAnswers] = useState<Record<number, string>>({})

  const listDocs = async () => {
    const res = await api.get('/pdfs')
    setDocs(res.data)
    if(res.data?.length && !active){ setActive(res.data[0].pdf_id) }
  }

  useEffect(() => { listDocs() }, [])

  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if(!e.target.files?.length) return
    const fd = new FormData()
    fd.append('file', e.target.files[0])
    await api.post('/upload', fd)
    await listDocs()
  }

  const genQuiz = async () => {
    if(!active) return
    const res = await api.post('/quiz/generate', { pdf_id: active, quiz_type: 'MIXED', num_questions: 8 })
    setQuestions(res.data.questions)
    setAnswers({})
  }

  const submit = async () => {
    const payload = questions.map((q, idx) => ({
      type: q.type,
      question: q.question,
      user_answer: answers[idx],
      correct: q.answer
    }))
    const res = await api.post('/quiz/submit', { pdf_id: active, quiz_type: 'MIXED', answers: payload })
    alert(`Score: ${res.data.score.toFixed(1)} / 100`)
  }

  const reindex = async () => {
    await api.post('/rag/reindex', {})
    alert('Global index rebuilt from all uploaded PDFs.')
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 min-h-screen">
      <div className="border-r p-4 space-y-4">
        <h2 className="font-semibold text-xl">Source Selector</h2>
        <input type="file" accept="application/pdf" onChange={onUpload} />
        <div className="space-y-2">
          {docs.map(d => (
            <div key={d.pdf_id} className={`p-2 rounded border ${active===d.pdf_id?'border-black':'border-gray-300'}`}>
              <button onClick={()=>setActive(d.pdf_id)} className="text-left w-full">
                <div className="font-medium">{d.filename}</div>
                <div className="text-sm text-gray-500">{d.pages} pages</div>
              </button>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <button onClick={genQuiz} className="px-3 py-2 bg-black text-white rounded">Generate Quiz</button>
          <button onClick={submit} className="px-3 py-2 bg-gray-800 text-white rounded">Submit</button>
          <button onClick={reindex} className="px-3 py-2 bg-gray-700 text-white rounded">Index All</button>
        </div>

        <div className="space-y-3 pt-4">
          {questions.map((q, idx) => (
            <div key={idx} className="p-3 border rounded">
              <div className="text-xs uppercase text-gray-500">{q.type}</div>
              <div className="font-medium whitespace-pre-wrap">{q.question}</div>
              {q.type === 'MCQ' && q.options && (
                <div className="mt-2 space-y-1">
                  {q.options.map((opt, k) => (
                    <label key={k} className="block">
                      <input type="radio" name={`q${idx}`} onChange={()=>setAnswers(a=>({...a, [idx]: opt}))}/> <span>{opt}</span>
                    </label>
                  ))}
                </div>
              )}
              {q.explanation && <div className="text-xs text-gray-500 mt-2">Hint: {q.explanation}</div>}
            </div>
          ))}
        </div>
      </div>
      <div className="p-4">
        <h2 className="font-semibold mb-2">PDF Viewer</h2>
        {active ? (
          <iframe className="w-full h-[85vh] border rounded" src={`${API_BASE}/pdf/${active}`} />
        ) : <div className="text-gray-500">Upload or select a PDF to preview</div>}
      </div>
    </div>
  )
}
