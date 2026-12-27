import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { ChatMessageDto } from '../types';

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessageDto[];
  token: string | null;
  draft: string;
  onDraftChange: (next: string) => void;
  onRequestLogin: () => void;
}

export function ChatPanel({
  matchId,
  messages,
  token,
  draft,
  onDraftChange,
  onRequestLogin,
}: ChatPanelProps) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequestLogin();
      return;
    }
    const trimmed = draft.trim();
    if (!trimmed) return;
    setSending(true);
    setError(null);
    try {
      await api.postChat(matchId, trimmed, token);
      onDraftChange('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setError(`Blocked by moderation: ${err.message}`);
        } else if (err.status === 429) {
          setError('Slow down — max 5 messages every 10 seconds.');
        } else {
          setError(err.message);
        }
      } else {
        setError('Could not send message.');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section aria-label="Live fan chat" className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
          Stand Chat
        </h2>
        <span className="text-xs text-slate-400">Moderated · 5 msgs / 10s</span>
      </div>

      <div className="panel-scroll mb-3 max-h-72 space-y-2 overflow-y-auto rounded-xl border border-slate-800/80 bg-slate-950/70 p-3">
        {messages.length === 0 ? (
          <p className="py-4 text-center text-sm text-slate-400">
            No live chat messages yet. Say hello to the stands!
          </p>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="text-sm">
              <span className="font-semibold text-emerald-400">{msg.userName}: </span>
              <span className="text-slate-100">{msg.text}</span>
              {msg.moderationStatus === 'fallback_allowed' && (
                <span className="ml-2 text-[10px] uppercase text-amber-400" title="Local safety filter">
                  local-check
                </span>
              )}
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-2">
        <div className="flex gap-2">
          <label htmlFor="chat-input" className="sr-only">
            Chat message
          </label>
          <input
            id="chat-input"
            type="text"
            maxLength={500}
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            placeholder={token ? 'Cheer for your team...' : 'Write a message, then log in to send'}
            disabled={sending}
            className="min-h-11 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white placeholder-slate-500 disabled:opacity-60"
          />
          {token ? (
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              className="min-h-11 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {sending ? '...' : 'Send'}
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
        </div>
        {error && (
          <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}
