import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import { AskMatchPanel } from './components/AskMatchPanel';
import { AuthPanel } from './components/AuthPanel';
import { BallFeedPanel } from './components/BallFeedPanel';
import { ChatPanel } from './components/ChatPanel';
import { PredictionsPanel } from './components/PredictionsPanel';
import type { MatchSummary, PublicUser, WsConnectionState } from './types';
import { useMatchStream } from './useMatchStream';

type PanelTab = 'feed' | 'predict' | 'chat' | 'ask' | 'account';

const TOKEN_STORAGE_KEY = 'krikbuzz_token';
const USER_STORAGE_KEY = 'krikbuzz_user';

function readStoredUser(): PublicUser | null {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PublicUser) : null;
  } catch {
    return null;
  }
}

function StatusBadge({ state, retryCount }: { state: WsConnectionState; retryCount: number }) {
  const styles: Record<WsConnectionState, { dot: string; label: string }> = {
    live: { dot: 'bg-emerald-400', label: 'LIVE' },
    replaying: { dot: 'bg-sky-400 animate-pulse', label: 'SYNCING' },
    connecting: { dot: 'bg-amber-400 animate-pulse', label: 'CONNECTING' },
    reconnecting: {
      dot: 'bg-amber-400 animate-pulse',
      label: retryCount > 0 ? `RECONNECTING (${retryCount})` : 'RECONNECTING',
    },
    offline: { dot: 'bg-rose-500', label: 'OFFLINE' },
  };
  const cfg = styles[state];
  return (
    <span
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-100"
    >
      <span className={`h-2 w-2 rounded-full ${cfg.dot}`} aria-hidden="true" />
      {cfg.label}
    </span>
  );
}

export function App() {
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [user, setUser] = useState<PublicUser | null>(() => readStoredUser());
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(true);
  const [matchesError, setMatchesError] = useState<string | null>(null);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PanelTab>('feed');

  useEffect(() => {
    let active = true;
    async function loadMatches() {
      setMatchesLoading(true);
      setMatchesError(null);
      try {
        const res = await api.listMatches();
        if (!active) return;
        setMatches(res.matches);
        if (res.matches.length > 0) {
          const demo = res.matches.find((m) => m.id === 'demo') ?? res.matches[0]!;
          setSelectedMatchId((prev) => prev ?? demo.id);
        }
      } catch (err) {
        if (active) {
          setMatchesError(err instanceof ApiError ? err.message : 'Unable to load matches.');
        }
      } finally {
        if (active) {
          setMatchesLoading(false);
        }
      }
    }
    void loadMatches();
    return () => {
      active = false;
    };
  }, []);

  const stream = useMatchStream(selectedMatchId);
  const selectedMatch = matches.find((m) => m.id === selectedMatchId) ?? null;

  const displayScore = selectedMatch
    ? {
        runs: stream.liveScore?.runs ?? selectedMatch.runs,
        wickets: stream.liveScore?.wickets ?? selectedMatch.wickets,
        overs: stream.liveScore?.overs ?? selectedMatch.overs,
        runRate: stream.liveScore?.runRate ?? selectedMatch.runRate,
        legalBalls: stream.liveScore?.legalBalls ?? selectedMatch.legalBalls,
        currentInnings: stream.liveScore?.currentInnings ?? selectedMatch.currentInnings,
        targetRuns:
          stream.liveScore !== null ? stream.liveScore.targetRuns : selectedMatch.targetRuns,
        battingTeamId: stream.liveScore?.battingTeamId ?? selectedMatch.battingTeamId,
        loopCount: stream.liveScore?.loopCount ?? selectedMatch.loopCount,
      }
    : null;

  const battingTeam =
    selectedMatch && displayScore
      ? displayScore.battingTeamId === selectedMatch.awayTeam.id
        ? selectedMatch.awayTeam
        : selectedMatch.homeTeam
      : null;

  function handleAuthenticated(nextToken: string, nextUser: PublicUser) {
    setToken(nextToken);
    setUser(nextUser);
    try {
      localStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(nextUser));
    } catch {
      // Ignore storage failures in private browsing.
    }
  }

  function handleLogout() {
    setToken(null);
    setUser(null);
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(USER_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }

  const tabs: Array<{ id: PanelTab; label: string }> = [
    { id: 'feed', label: 'Feed' },
    { id: 'predict', label: 'Predict' },
    { id: 'chat', label: 'Chat' },
    { id: 'ask', label: 'Ask' },
    { id: 'account', label: user ? user.name.split(' ')[0]! : 'Sign in' },
  ];

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-emerald-950/40 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <h1 className="text-base font-bold tracking-tight text-white">Krikbuzz Live</h1>
            <p className="truncate text-xs text-slate-400">
              Stadium console foundation · spectator view next
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge state={stream.connectionState} retryCount={stream.retryCount} />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 px-4 py-4 pb-24">
        {matchesLoading ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 text-center text-sm text-slate-400">
            Loading live matches...
          </div>
        ) : matchesError ? (
          <div
            role="alert"
            className="rounded-2xl border border-rose-800 bg-rose-950/50 p-4 text-sm text-rose-200"
          >
            <p className="font-semibold">Unable to connect to match feed</p>
            <p className="mt-1 text-xs">{matchesError}</p>
          </div>
        ) : matches.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 text-center text-sm text-slate-400">
            No live matches available right now.
          </div>
        ) : (
          <>
            {/* Giant scoreboard placeholder slot — maps directly onto the stadium screen in Milestone 7B */}
            <section
              aria-label="Live stadium scoreboard"
              className="rounded-2xl border border-emerald-800/50 bg-slate-950/90 p-4 shadow-lg"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="match-select" className="sr-only">
                  Select match
                </label>
                <select
                  id="match-select"
                  value={selectedMatchId ?? ''}
                  onChange={(e) => setSelectedMatchId(e.target.value)}
                  className="min-h-10 rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-medium text-slate-100"
                >
                  {matches.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title}
                    </option>
                  ))}
                </select>
                {selectedMatch && (
                  <span className="text-xs text-slate-400">{selectedMatch.venue}</span>
                )}
              </div>

              {selectedMatch && displayScore && (
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                      {battingTeam?.name ?? selectedMatch.homeTeam.name} · Innings{' '}
                      {displayScore.currentInnings}
                      {displayScore.loopCount > 0 ? ` · Cycle #${displayScore.loopCount + 1}` : ''}
                    </p>
                    <p className="mt-1 text-4xl font-extrabold tabular-nums tracking-tight text-white">
                      {displayScore.runs}/{displayScore.wickets}{' '}
                      <span className="text-xl font-semibold text-slate-300">
                        ({displayScore.overs})
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-3 text-right text-xs text-slate-300">
                    <div>
                      <p className="text-slate-400">CRR</p>
                      <p className="text-base font-bold tabular-nums text-white">
                        {displayScore.runRate.toFixed(2)}
                      </p>
                    </div>
                    {displayScore.targetRuns !== null && (
                      <div>
                        <p className="text-slate-400">Target</p>
                        <p className="text-base font-bold tabular-nums text-amber-300">
                          {displayScore.targetRuns}
                        </p>
                      </div>
                    )}
                    <div>
                      <p className="text-slate-400">Seq</p>
                      <p className="text-base font-bold tabular-nums text-slate-200">
                        #{stream.lastSeq}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {stream.streamError && (
                <p
                  role="status"
                  className="mt-3 rounded-xl border border-amber-800/70 bg-amber-950/50 px-3 py-2 text-xs text-amber-200"
                >
                  {stream.streamError}
                </p>
              )}
            </section>

            {/* Accessible mobile-first control bar (becomes the fallback hotspot launcher in Milestone 7B) */}
            <nav aria-label="Match controls" className="grid grid-cols-5 gap-1.5">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={activeTab === tab.id ? 'page' : undefined}
                  onClick={() => setActiveTab(tab.id)}
                  className={`min-h-11 rounded-xl px-1 text-xs font-semibold transition ${
                    activeTab === tab.id
                      ? 'bg-emerald-600 text-white'
                      : 'border border-slate-800 bg-slate-900/90 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>

            {selectedMatch && displayScore && (
              <>
                {activeTab === 'feed' && (
                  <BallFeedPanel
                    balls={stream.balls}
                    loading={
                      stream.connectionState === 'connecting' ||
                      stream.connectionState === 'replaying'
                    }
                  />
                )}
                {activeTab === 'predict' && (
                  <PredictionsPanel
                    matchId={selectedMatch.id}
                    currentInnings={displayScore.currentInnings}
                    oversPerInnings={selectedMatch.oversPerInnings}
                    legalBalls={displayScore.legalBalls}
                    lastSeq={stream.lastSeq}
                    token={token}
                  />
                )}
                {activeTab === 'chat' && (
                  <ChatPanel
                    matchId={selectedMatch.id}
                    messages={stream.chatMessages}
                    token={token}
                  />
                )}
                {activeTab === 'ask' && (
                  <AskMatchPanel matchId={selectedMatch.id} token={token} />
                )}
                {activeTab === 'account' && (
                  <AuthPanel
                    user={user}
                    onAuthenticated={handleAuthenticated}
                    onLogout={handleLogout}
                  />
                )}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
