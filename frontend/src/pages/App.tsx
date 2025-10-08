import { Link } from 'react-router-dom'

export default function App(){
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-6">
      <h1 className="text-3xl font-bold">StudyBuddy • BeyondChats</h1>
      <p className="max-w-xl text-center">Upload NCERT PDFs, view them, generate quizzes (MCQ/SAQ/LAQ), chat with RAG citations, and track your progress.</p>
      <div className="flex gap-4">
        <Link to="/learn" className="px-4 py-2 rounded-xl bg-black text-white">Start Learning</Link>
        <Link to="/chat" className="px-4 py-2 rounded-xl bg-gray-800 text-white">Chat</Link>
        <Link to="/progress" className="px-4 py-2 rounded-xl bg-gray-700 text-white">Progress</Link>
      </div>
    </div>
  )
}
