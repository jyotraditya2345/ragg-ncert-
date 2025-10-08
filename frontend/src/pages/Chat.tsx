import { FormEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';

type Doc = { pdf_id: string; filename: string; pages?: number };
type Citation = { pdf_id?: string; page_start?: number; page_end?: number; snippet?: string };
type Message = { id: string; role: 'user' | 'assistant'; content: string; citations?: Citation[] };

const makeId = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;

const cleanSnippet = (value?: string, limit = 160) => {
  if (!value) return '';
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  return normalized.length > limit ? `${normalized.slice(0, limit)}...` : normalized;
};

export default function Chat() {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [scopeMode, setScopeMode] = useState<'all' | 'single'>('all');
  const [active, setActive] = useState('');
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content: 'Hi! Ask me anything about your PDFs. I will cite the sources I rely on.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const hasDocs = docs.length > 0;
  const activeDoc = useMemo(() => docs.find((d) => d.pdf_id === active), [docs, active]);
  const lastUserQuestion = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'user') {
        return messages[i].content;
      }
    }
    return '';
  }, [messages]);

  const listDocs = async () => {
    try {
      const res = await api.get('/pdfs');
      const items: Doc[] = Array.isArray(res.data) ? res.data : [];
      setDocs(items);
      if (items.length && !active) {
        setActive(items[0].pdf_id);
      }
    } catch (err) {
      console.error('Failed to load PDFs', err);
      setErrorBanner('Unable to load your PDFs right now. Please refresh in a moment.');
    }
  };

  useEffect(() => {
    listDocs();
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  useEffect(() => {
    if (!docs.length) {
      setActive('');
      return;
    }
    if (!active) {
      setActive(docs[0].pdf_id);
    }
  }, [docs, active]);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const scopeValue = scopeMode === 'all' ? 'all' : active;

  const handleScopeChange = (mode: 'all' | 'single') => {
    if (mode === scopeMode) return;
    if (mode === 'single' && !hasDocs) {
      setErrorBanner('Upload a PDF before switching to single document mode.');
      return;
    }
    setErrorBanner(null);
    setScopeMode(mode);
    if (mode === 'single' && hasDocs && !active) {
      setActive(docs[0].pdf_id);
    }
  };

  const ask = async () => {
    const question = input.trim();
    if (!question) return;
    if (loading) return;
    if (scopeMode === 'single' && !activeDoc) {
      setErrorBanner('Select a PDF before asking a focused question.');
      return;
    }
    setErrorBanner(null);

    const userMessage: Message = { id: makeId(), role: 'user', content: question };
    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setLoading(true);

    try {
      const res = await api.post('/rag/ask', { scope: scopeValue, question });
      const answer = res.data?.answer?.trim() || "I wasn't able to find an answer yet.";
      const citations: Citation[] = Array.isArray(res.data?.citations) ? res.data.citations : [];
      const assistantMessage: Message = {
        id: makeId(),
        role: 'assistant',
        content: answer,
        citations,
      };
      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err) {
      console.error('Failed to ask question', err);
      setErrorBanner('Something went wrong while fetching the answer. Try again in a moment.');
      setMessages((prev) => [
        ...prev,
        {
          id: makeId(),
          role: 'assistant',
          content: "Sorry, I couldn't fetch that answer. Please try again shortly.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const suggestYT = async () => {
    if (loading) return;
    if (scopeMode === 'single' && !activeDoc) {
      setErrorBanner('Select a PDF before requesting YouTube suggestions.');
      return;
    }
    const topic = input.trim() || lastUserQuestion.trim();
    if (!topic) {
      setErrorBanner('Ask a question or type a topic before requesting YouTube videos.');
      return;
    }
    setErrorBanner(null);
    setLoading(true);
    try {
      const res = await api.post('/suggest/youtube', { scope: scopeValue, question: topic });
      const items = Array.isArray(res.data?.videos) ? res.data.videos : [];
      const topicLabel: string = res.data?.query || topic;
      if (!items.length) {
        setMessages((prev) => [
          ...prev,
          {
            id: makeId(),
            role: 'assistant',
            content: `I could not find relevant YouTube videos for "${topicLabel}".`,
          },
        ]);
        return;
      }
      const list = items
        .map((v: any, idx: number) => `${idx + 1}. ${v.title} — ${v.url}`)
        .join('\n');
      setMessages((prev) => [
        ...prev,
        {
          id: makeId(),
          role: 'assistant',
          content: `Here are YouTube videos for "${topicLabel}":\n\n${list}`,
        },
      ]);
    } catch (err) {
      console.error('Failed to load YouTube suggestions', err);
      setErrorBanner('Unable to fetch YouTube suggestions right now.');
    } finally {
      setLoading(false);
    }
  };

  const onTextareaChange = (value: string) => {
    setInput(value);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    ask();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      ask();
    }
  };

  const placeholderText =
    scopeMode === 'all'
      ? 'Ask anything across your entire PDF library...'
      : activeDoc
      ? `Ask about "${activeDoc.filename}"...`
      : 'Select a PDF to ask about...';

  const disableAsk = loading || !input.trim() || (scopeMode === 'single' && !activeDoc);
  const disableSuggest = loading || (!input.trim() && !lastUserQuestion.trim());
  const scopeHelper =
    scopeMode === 'all'
      ? 'Searching across every PDF'
      : activeDoc
      ? `Focused on ${activeDoc.filename}`
      : 'Select a PDF to focus your questions';

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex">
      <aside className="hidden lg:flex w-72 flex-col border-r border-slate-200 bg-white">
        <div className="px-5 py-6 border-b border-slate-200">
          <h2 className="text-lg font-semibold">Knowledge base</h2>
          <p className="mt-1 text-sm text-slate-500">
            Choose what I reference while answering. Upload more material from the Learn page.
          </p>
          <Link
            to="/learn"
            className="mt-3 inline-block text-xs font-medium text-slate-700 underline decoration-slate-400 decoration-dotted"
          >
            Go to uploads
          </Link>
        </div>
        <div className="px-5 py-4 border-b border-slate-200 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Scope</div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => handleScopeChange('all')}
              className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-1 ${scopeMode === 'all' ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white hover:border-slate-400'}`}
            >
              All PDFs
            </button>
            <button
              type="button"
              onClick={() => handleScopeChange('single')}
              className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-1 ${scopeMode === 'single' ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white hover:border-slate-400'}`}
            >
              Single PDF
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2">
          {hasDocs ? (
            docs.map((doc) => (
              <button
                key={doc.pdf_id}
                type="button"
                onClick={() => setActive(doc.pdf_id)}
                className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-1 ${
                  active === doc.pdf_id ? 'border-slate-900 bg-slate-900/5' : 'border-slate-200 bg-white hover:border-slate-400'
                }`}
              >
                <div className="font-medium">{doc.filename}</div>
                {typeof doc.pages === 'number' && (
                  <div className="text-xs text-slate-500">{doc.pages} pages</div>
                )}
              </button>
            ))
          ) : (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-500">
              Upload PDFs from the Learn page to ask targeted questions here.
            </div>
          )}
        </div>
      </aside>
      <main className="flex-1 flex flex-col">
        <header className="border-b border-slate-200 bg-white/80 backdrop-blur px-4 py-4">
          <div className="mx-auto flex max-w-3xl flex-col gap-1">
            <h1 className="text-xl font-semibold">Chat with your PDFs</h1>
            <p className="text-sm text-slate-500">{scopeHelper}</p>
          </div>
        </header>
        {errorBanner && (
          <div className="bg-rose-50 text-rose-600 border-b border-rose-100 px-4 py-3 text-sm">
            {errorBanner}
          </div>
        )}
        <div className="lg:hidden border-b border-slate-200 bg-white px-4 py-4 space-y-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => handleScopeChange('all')}
              className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-1 ${scopeMode === 'all' ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white hover:border-slate-400'}`}
            >
              All PDFs
            </button>
            <button
              type="button"
              onClick={() => handleScopeChange('single')}
              className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-1 ${scopeMode === 'single' ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white hover:border-slate-400'}`}
            >
              Single PDF
            </button>
          </div>
          {scopeMode === 'single' && hasDocs && (
            <select
              value={active}
              onChange={(event) => setActive(event.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-400"
            >
              {docs.map((doc) => (
                <option key={doc.pdf_id} value={doc.pdf_id}>
                  {doc.filename}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-6">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[80%] rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-sm ${
                    message.role === 'user'
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  <div className="mb-1 text-xs font-semibold uppercase tracking-wide opacity-70">
                    {message.role === 'user' ? 'You' : 'StudyBuddy'}
                  </div>
                  <div className="whitespace-pre-wrap">{message.content}</div>
                  {message.citations && message.citations.length > 0 && (
                    <div className="mt-3 space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Citations
                      </div>
                      {message.citations.map((citation, index) => {
                        const snippet = cleanSnippet(citation.snippet);
                        const hasSnippet = Boolean(snippet);
                        let pageLabel = '';
                        if (citation.page_start != null) {
                          pageLabel =
                            citation.page_end != null && citation.page_end !== citation.page_start
                              ? `p. ${citation.page_start}–${citation.page_end}`
                              : `p. ${citation.page_start}`;
                        }
                        return (
                          <div
                            key={`${message.id}-citation-${index}`}
                            className="rounded-lg border border-slate-200 bg-white/80 px-3 py-2 text-xs text-slate-600"
                          >
                            <div className="font-semibold text-slate-700">
                              {citation.pdf_id || 'Document'}
                              {pageLabel ? ` • ${pageLabel}` : ''}
                            </div>
                            {hasSnippet && <div className="mt-1">{snippet}</div>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex justify-start">
                <div className="rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm text-slate-500 shadow-sm">
                  StudyBuddy is thinking...
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>
        <form onSubmit={onSubmit} className="border-t border-slate-200 bg-white/80 backdrop-blur px-4 py-4">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(event) => onTextareaChange(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={placeholderText}
              disabled={loading && !input}
              className="w-full resize-none rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm leading-relaxed shadow-sm focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-400 disabled:cursor-not-allowed disabled:opacity-60"
            />
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs text-slate-500">
                Press Enter to send, Shift+Enter for a new line.
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={suggestYT}
                  disabled={disableSuggest}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-slate-400 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  YouTube
                </button>
                <button
                  type="submit"
                  disabled={disableAsk}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Send
                </button>
              </div>
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}
