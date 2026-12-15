import React, { FormEvent, useState } from 'react';
import { Bot, Send, ShieldCheck, Loader2 } from 'lucide-react';
import { auth } from '../firebase/firebase';

type Message = { role: 'user' | 'assistant'; text: string };

const API_URL = (import.meta.env.VITE_AGENT_API_URL || (import.meta.env.DEV ? 'http://127.0.0.1:8081' : '')).replace(/\/$/, '');

export const AgentChat: React.FC<{ title?: string }> = ({ title = 'PARTBRIDGE AI Agent' }) => {
  const [messages, setMessages] = useState<Message[]>([
    { role: 'assistant', text: 'Hello! Describe the spare part or supplier task you need help with. I will only use actions permitted for your signed-in account.' },
  ]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const message = draft.trim();
    if (!message || busy) return;
    const user = auth.currentUser;
    if (!user) {
      setError('Please sign in again to use the AI agent.');
      return;
    }
    if (!API_URL) {
      setError('AI service URL is not configured for this deployment.');
      return;
    }
    setDraft('');
    setError('');
    setMessages((items) => [...items, { role: 'user', text: message }]);
    setBusy(true);
    try {
      const idToken = await user.getIdToken();
      const response = await fetch(`${API_URL}/v1/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ message, session_id: sessionId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'The AI service could not complete this request.');
      if (typeof data.reply !== 'string') throw new Error('The AI service returned an invalid response.');
      if (typeof data.session_id === 'string') setSessionId(data.session_id);
      setMessages((items) => [...items, { role: 'assistant', text: data.reply }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to contact the AI service.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-white/10 bg-[#101a2e] p-5 shadow-xl">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="rounded-xl bg-cyan-400/10 p-2 text-cyan-300"><Bot className="h-5 w-5" /></span>
          <div>
            <h3 className="text-sm font-semibold text-white">{title}</h3>
            <p className="text-[11px] text-slate-400">Authenticated • Role selected by server</p>
          </div>
        </div>
        <span className="flex items-center gap-1 text-[10px] text-emerald-300"><ShieldCheck className="h-3.5 w-3.5" /> Server-side role checks</span>
      </div>
      <div className="mb-4 max-h-80 space-y-3 overflow-y-auto rounded-xl bg-[#091222] p-3" aria-live="polite">
        {messages.map((item, index) => (
          <div key={`${item.role}-${index}`} className={`max-w-[90%] rounded-xl px-3 py-2 text-sm whitespace-pre-wrap ${item.role === 'user' ? 'ml-auto bg-blue-600/30 text-blue-50' : 'bg-white/5 text-slate-200'}`}>
            {item.text}
          </div>
        ))}
        {busy && <div className="flex items-center gap-2 text-xs text-cyan-200"><Loader2 className="h-4 w-4 animate-spin" /> Checking permitted marketplace actions…</div>}
      </div>
      {error && <p role="alert" className="mb-3 text-xs text-rose-300">{error}</p>}
      <form onSubmit={send} className="flex gap-2">
        <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={4000} placeholder="Ask about a part, enquiry or quotation…" className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#091222] px-3 py-3 text-sm text-white outline-none focus:border-cyan-400" />
        <button type="submit" disabled={busy || !draft.trim()} aria-label="Send message" className="rounded-xl bg-cyan-500 px-4 text-white disabled:cursor-not-allowed disabled:opacity-40"><Send className="h-4 w-4" /></button>
      </form>
      <p className="mt-2 text-[10px] text-slate-500">AI suggestions are not approvals. Quotes, orders and calls require separate authorized actions.</p>
    </section>
  );
};
