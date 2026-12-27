import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { LeaderboardEntry, PredictionBucket } from '../types';

export interface PredictionDraft {
  innings: number;
  over: number;
  bucket: PredictionBucket;
}

interface PredictionsPanelProps {
  matchId: string;
  currentInnings: number;
  oversPerInnings: number;
  legalBalls: number;
  lastSeq: number;
  token: string | null;
  draft: PredictionDraft;
  onDraftChange: (next: PredictionDraft) => void;
  onRequestLogin: () => void;
}

const BUCKETS: PredictionBucket[] = ['0-5', '6-10', '11+'];

export function PredictionsPanel({
  matchId,
  currentInnings,
  oversPerInnings,
  lastSeq,
  token,
  draft,
  onDraftChange,
  onRequestLogin,
}: PredictionsPanelProps) {
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [lbLoading, setLbLoading] = useState(true);
  const [lbError, setLbError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLbError(null);
      try {
        const res = await api.getLeaderboard(matchId);
        if (active) {
          setLeaderboard(res.leaderboard);
        }
      } catch (err) {
        if (active) {
          setLbError(err instanceof ApiError ? err.message : 'Unable to load leaderboard.');
        }
      } finally {
        if (active) {
          setLbLoading(false);
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [matchId, lastSeq]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequestLogin();
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      const res = await api.submitPrediction(
        matchId,
        { innings: draft.innings, over: draft.over, bucket: draft.bucket },
        token,
      );
      setNotice({
        kind: 'ok',
        text: `Locked in "${res.prediction.bucket}" for Innings ${res.prediction.innings}, Over ${res.prediction.over} (loop #${res.prediction.loopNumber}).`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Could not submit prediction.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <section aria-label="Over predictions" className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
            Predict Runs in an Over
          </h2>
          <span className="text-[11px] text-emerald-400">Live Inn {currentInnings}</span>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Locks immediately on the first ball of the over (including wides & no-balls). +10 exact, +3 adjacent.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="pred-innings" className="mb-1 block text-xs font-medium text-slate-300">
                Innings
              </label>
              <select
                id="pred-innings"
                value={draft.innings}
                onChange={(e) => onDraftChange({ ...draft, innings: Number(e.target.value) })}
                className="min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white"
              >
                <option value={1}>Innings 1</option>
                <option value={2}>Innings 2</option>
              </select>
            </div>
            <div>
              <label htmlFor="pred-over" className="mb-1 block text-xs font-medium text-slate-300">
                Over (1–{oversPerInnings})
              </label>
              <input
                id="pred-over"
                type="number"
                min={1}
                max={oversPerInnings}
                value={draft.over}
                onChange={(e) =>
                  onDraftChange({
                    ...draft,
                    over: Math.max(1, Math.min(oversPerInnings, Number(e.target.value) || 1)),
                  })
                }
                className="min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white"
              />
            </div>
          </div>

          <fieldset>
            <legend className="mb-1 block text-xs font-medium text-slate-300">Runs bucket</legend>
            <div className="grid grid-cols-3 gap-2">
              {BUCKETS.map((b) => (
                <button
                  key={b}
                  type="button"
                  aria-pressed={draft.bucket === b}
                  onClick={() => onDraftChange({ ...draft, bucket: b })}
                  className={`min-h-11 rounded-xl border text-sm font-semibold transition ${
                    draft.bucket === b
                      ? 'border-emerald-500 bg-emerald-600 text-white'
                      : 'border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>
          </fieldset>

          {notice && (
            <p
              role={notice.kind === 'err' ? 'alert' : 'status'}
              className={`rounded-xl border px-3 py-2 text-xs ${
                notice.kind === 'ok'
                  ? 'border-emerald-700 bg-emerald-950/60 text-emerald-200'
                  : 'border-rose-800 bg-rose-950/60 text-rose-200'
              }`}
            >
              {notice.text}
            </p>
          )}

          {token ? (
            <button
              type="submit"
              disabled={submitting}
              className="min-h-11 w-full rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Lock Prediction'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onRequestLogin}
              className="min-h-11 w-full rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-500"
            >
              Log in to predict
            </button>
          )}
        </form>
      </section>

      <section aria-label="Leaderboard" className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
          Prediction Leaderboard
        </h2>
        {lbLoading ? (
          <p className="py-4 text-center text-sm text-slate-400">Loading leaderboard...</p>
        ) : lbError ? (
          <p role="alert" className="text-sm text-rose-300">
            {lbError}
          </p>
        ) : leaderboard.length === 0 ? (
          <p className="py-4 text-center text-sm text-slate-400">
            No scored predictions yet. Make a pick before the next over begins!
          </p>
        ) : (
          <ol className="space-y-2">
            {leaderboard.map((entry) => (
              <li
                key={entry.userId}
                className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-sm"
              >
                <div className="flex items-center gap-3">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-emerald-300">
                    {entry.rank}
                  </span>
                  <div>
                    <p className="font-medium text-white">{entry.name}</p>
                    <p className="text-xs text-slate-400">
                      {entry.exactHits} exact · {entry.scoredPredictions} scored
                    </p>
                  </div>
                </div>
                <span className="font-bold text-emerald-400">{entry.totalPoints} pts</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
