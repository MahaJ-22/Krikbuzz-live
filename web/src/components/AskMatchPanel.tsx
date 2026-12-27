import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';

interface AskMatchPanelProps {
  matchId: string;
  token: string | null;
  draft: string;
  onDraftChange: (next: string) => void;
  onRequestLogin: () => void;
}

const SAMPLE_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current score and run rate?',
  'Who is the best bowler?',
  'How many extras have been bowled?',
];

export function AskMatchPanel({
  matchId,
  token,
  draft,
  onDraftChange,
  onRequestLogin,
}: AskMatchPanelProps) {
  const [answer, setAnswer] = useState<string | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submitQuestion(qText: string) {
    const trimmed = qText.trim();
    if (!trimmed) return;
    if (!token) {
      onDraftChange(trimmed);
      onRequestLogin();
      return;
    }
    setLoading(true);
    setError(null);
    setAnswer(null);
    setAsked(trimmed);
    try {
      const res = await api.askMatch(matchId, trimmed, token);
      setAnswer(res.answer);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to answer right now.');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequestLogin();
      return;
    }
    void submitQuestion(draft);
  }

  return (
    <section aria-label="Ask the Match" className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
        Ask the Match
      </h2>
      <p className="mt-1 text-xs text-slate-400">
        Grounded strictly in recorded match data. Unsupported external questions are declined.
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        {SAMPLE_QUESTIONS.map((sample) => (
          <button
            key={sample}
            type="button"
            disabled={loading}
            onClick={() => {
              onDraftChange(sample);
              if (!token) {
                onRequestLogin();
                return;
              }
              void submitQuestion(sample);
            }}
            className="min-h-11 rounded-full border border-slate-700 bg-slate-950 px-3 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            {sample}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about this match
        </label>
        <input
          id="ask-input"
          type="text"
          maxLength={300}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder={token ? 'Ask about score, batters, bowlers...' : 'Type question, then log in to ask'}
          disabled={loading}
          className="min-h-11 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white placeholder-slate-500 disabled:opacity-60"
        />
        {token ? (
          <button
            type="submit"
            disabled={loading || !draft.trim()}
            className="min-h-11 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {loading ? '...' : 'Ask'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onRequestLogin}
            className="min-h-11 shrink-0 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-500"
          >
            Log in
          </button>
        )}
      </form>

      {error && (
        <p role="alert" className="mt-3 rounded-xl border border-rose-800 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      )}

      {answer && (
        <div role="status" className="mt-3 rounded-xl border border-emerald-800/70 bg-emerald-950/40 p-3">
          {asked && <p className="text-xs text-emerald-300">Q: {asked}</p>}
          <p className="mt-1 text-sm text-slate-100">{answer}</p>
        </div>
      )}
    </section>
  );
}
