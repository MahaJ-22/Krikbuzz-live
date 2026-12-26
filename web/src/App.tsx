import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from './api';
import { AskMatchPanel } from './components/AskMatchPanel';
import { AuthPanel } from './components/AuthPanel';
import { BallFeedPanel } from './components/BallFeedPanel';
import { ChatPanel } from './components/ChatPanel';
import { MatchStatsDrawer } from './components/MatchStatsDrawer';
import { PredictionsPanel } from './components/PredictionsPanel';
import { StadiumScene, type StadiumHotspot } from './components/StadiumScene';
import { computeLiveScorecard } from './stats';
import type { BallDto, MatchSummary, PublicUser } from './types';
import { useMatchStream } from './useMatchStream';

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

function getLastBallBadge(ball: BallDto | undefined): string | null {
  if (!ball) return null;
  if (ball.wicket) return 'W';
  if (ball.extrasType === 'wide') return `${ball.extrasRuns}wd`;
  if (ball.extrasType === 'no_ball') return `${ball.totalRuns}nb`;
  if (ball.extrasType === 'bye') return `${ball.extrasRuns}b`;
  if (ball.extrasType === 'leg_bye') return `${ball.extrasRuns}lb`;
  return String(ball.totalRuns);
}

const DRAWER_TITLES: Record<StadiumHotspot, string> = {
  striker: 'Striker · Batting Stats',
  bowler: 'Bowler · Bowling Stats',
  umpire: 'Full Match Scorecard',
  pavilion: 'Pavilion · Playing XI',
  commentary: 'Commentary Box',
  predictions: 'Over Predictions',
  leaderboard: 'Prediction Leaderboard',
  chat: 'Stand Chat',
  ask: 'Ask the Match',
  account: 'Spectator Account',
};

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
  const [activeDrawer, setActiveDrawer] = useState<StadiumHotspot | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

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

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setActiveDrawer(null);
        setMenuOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const stream = useMatchStream(selectedMatchId);
  const selectedMatch = matches.find((m) => m.id === selectedMatchId) ?? null;

  const displayScore = useMemo(() => {
    if (!selectedMatch) return null;
    const battingTeamId = stream.liveScore?.battingTeamId ?? selectedMatch.battingTeamId;
    const battingTeam =
      battingTeamId === selectedMatch.awayTeam.id ? selectedMatch.awayTeam : selectedMatch.homeTeam;
    const fieldingTeam =
      battingTeam.id === selectedMatch.homeTeam.id ? selectedMatch.awayTeam : selectedMatch.homeTeam;
    return {
      runs: stream.liveScore?.runs ?? selectedMatch.runs,
      wickets: stream.liveScore?.wickets ?? selectedMatch.wickets,
      overs: stream.liveScore?.overs ?? selectedMatch.overs,
      runRate: stream.liveScore?.runRate ?? selectedMatch.runRate,
      legalBalls: stream.liveScore?.legalBalls ?? selectedMatch.legalBalls,
      currentInnings: stream.liveScore?.currentInnings ?? selectedMatch.currentInnings,
      targetRuns:
        stream.liveScore !== null ? stream.liveScore.targetRuns : selectedMatch.targetRuns,
      loopCount: stream.liveScore?.loopCount ?? selectedMatch.loopCount,
      battingTeamName: battingTeam.shortName,
      battingColor: battingTeam.primaryColor,
      fieldingColor: fieldingTeam.primaryColor,
    };
  }, [selectedMatch, stream.liveScore]);

  const latestBall = stream.balls[stream.balls.length - 1];
  const currentLoop = displayScore?.loopCount ?? 0;
  const currentInnings = displayScore?.currentInnings ?? 1;

  const scorecard = useMemo(
    () => computeLiveScorecard(stream.balls, currentLoop, currentInnings),
    [stream.balls, currentLoop, currentInnings],
  );

  const activeStrikerId =
    stream.liveScore?.strikerId ?? latestBall?.strikerId ?? 'mar-01';
  const activeNonStrikerId =
    stream.liveScore?.nonStrikerId ?? latestBall?.nonStrikerId ?? 'mar-02';
  const activeBowlerId =
    stream.liveScore?.bowlerId ?? latestBall?.bowlerId ?? 'dec-11';

  function handleAuthenticated(nextToken: string, nextUser: PublicUser) {
    setToken(nextToken);
    setUser(nextUser);
    try {
      localStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(nextUser));
    } catch {
      // Ignore storage errors in private browsing.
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

  function openHotspot(h: StadiumHotspot) {
    setActiveDrawer(h);
    setMenuOpen(false);
  }

  return (
    <StadiumScene
      match={selectedMatch}
      displayScore={displayScore}
      matches={matches}
      onSelectMatch={setSelectedMatchId}
      connectionState={stream.connectionState}
      retryCount={stream.retryCount}
      lastBallBadge={getLastBallBadge(latestBall)}
      onOpenHotspot={openHotspot}
    >
      {/* Subtle error / loading indicator without blocking the stadium */}
      {(matchesLoading || matchesError || stream.streamError) && (
        <div
          role={matchesError ? 'alert' : 'status'}
          className="fixed left-1/2 top-14 z-30 -translate-x-1/2 rounded-full border border-amber-500/40 bg-slate-950/85 px-4 py-1.5 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-md"
        >
          {matchesLoading
            ? 'Loading match...'
            : matchesError ?? stream.streamError}
        </div>
      )}

      {/* Restrained floating bottom dock — stadium controls + accessible fallback */}
      <nav
        aria-label="Stadium controls"
        className="fixed bottom-3 left-1/2 z-20 flex max-w-[95vw] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-full border border-white/20 bg-slate-950/75 p-1.5 shadow-2xl backdrop-blur-md"
      >
        {(
          [
            { id: 'commentary', label: 'Feed' },
            { id: 'predictions', label: 'Predict' },
            { id: 'chat', label: 'Chat' },
            { id: 'ask', label: 'Ask' },
            { id: 'account', label: user ? user.name.split(' ')[0]! : 'Sign in' },
          ] as Array<{ id: StadiumHotspot; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={activeDrawer === item.id}
            onClick={() => openHotspot(item.id)}
            className={`min-h-10 shrink-0 rounded-full px-3.5 text-xs font-semibold transition ${
              activeDrawer === item.id
                ? 'bg-emerald-600 text-white'
                : 'text-slate-100 hover:bg-white/15'
            }`}
          >
            {item.label}
          </button>
        ))}

        {/* Accessible fallback listing ALL stadium hotspots for mobile/keyboard users */}
        <button
          type="button"
          aria-expanded={menuOpen}
          aria-label="Open all stadium elements menu"
          onClick={() => setMenuOpen((prev) => !prev)}
          className="min-h-10 shrink-0 rounded-full border border-white/20 px-3 text-xs font-semibold text-slate-100 hover:bg-white/15"
        >
          More
        </button>
      </nav>

      {/* Accessible hotspot launcher menu (small-screen & keyboard fallback) */}
      {menuOpen && (
        <div
          role="menu"
          aria-label="Stadium interactive elements"
          className="fixed bottom-18 left-1/2 z-30 grid w-[min(92vw,340px)] -translate-x-1/2 grid-cols-2 gap-1.5 rounded-2xl border border-white/20 bg-slate-950/92 p-3 shadow-2xl backdrop-blur-md"
        >
          {(
            [
              { id: 'striker', label: 'Striker Stats' },
              { id: 'bowler', label: 'Bowler Stats' },
              { id: 'umpire', label: 'Full Scorecard' },
              { id: 'pavilion', label: 'Pavilion (XI)' },
              { id: 'commentary', label: 'Commentary Box' },
              { id: 'leaderboard', label: 'Leaderboard' },
            ] as Array<{ id: StadiumHotspot; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              onClick={() => openHotspot(item.id)}
              className="min-h-11 rounded-xl border border-slate-800 bg-slate-900 px-3 text-left text-xs font-semibold text-slate-100 hover:bg-slate-800"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Slide-over panel drawer */}
      {activeDrawer && selectedMatch && displayScore && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[2px] sm:items-center sm:justify-end sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveDrawer(null);
          }}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={DRAWER_TITLES[activeDrawer]}
            className="flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-slate-700/80 bg-slate-950/96 shadow-2xl sm:max-h-[92dvh] sm:w-[420px] sm:rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
              <h2 className="text-sm font-bold text-white">{DRAWER_TITLES[activeDrawer]}</h2>
              <button
                type="button"
                aria-label="Close panel"
                onClick={() => setActiveDrawer(null)}
                className="min-h-9 min-w-9 rounded-full bg-slate-800 text-sm font-bold text-slate-200 hover:bg-slate-700"
              >
                ×
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              {(activeDrawer === 'striker' ||
                activeDrawer === 'bowler' ||
                activeDrawer === 'umpire' ||
                activeDrawer === 'pavilion') && (
                <MatchStatsDrawer
                  mode={activeDrawer === 'umpire' ? 'scorecard' : activeDrawer}
                  match={selectedMatch}
                  strikerId={activeStrikerId}
                  nonStrikerId={activeNonStrikerId}
                  bowlerId={activeBowlerId}
                  innings={currentInnings}
                  score={{
                    runs: displayScore.runs,
                    wickets: displayScore.wickets,
                    overs: displayScore.overs,
                    runRate: displayScore.runRate,
                  }}
                  batters={scorecard.batters}
                  bowlers={scorecard.bowlers}
                  extras={scorecard.extras}
                />
              )}
              {activeDrawer === 'commentary' && (
                <BallFeedPanel
                  balls={stream.balls}
                  loading={
                    stream.connectionState === 'connecting' ||
                    stream.connectionState === 'replaying'
                  }
                />
              )}
              {(activeDrawer === 'predictions' || activeDrawer === 'leaderboard') && (
                <PredictionsPanel
                  matchId={selectedMatch.id}
                  currentInnings={displayScore.currentInnings}
                  oversPerInnings={selectedMatch.oversPerInnings}
                  legalBalls={displayScore.legalBalls}
                  lastSeq={stream.lastSeq}
                  token={token}
                />
              )}
              {activeDrawer === 'chat' && (
                <ChatPanel
                  matchId={selectedMatch.id}
                  messages={stream.chatMessages}
                  token={token}
                />
              )}
              {activeDrawer === 'ask' && (
                <AskMatchPanel matchId={selectedMatch.id} token={token} />
              )}
              {activeDrawer === 'account' && (
                <AuthPanel
                  user={user}
                  onAuthenticated={handleAuthenticated}
                  onLogout={handleLogout}
                />
              )}
            </div>
          </aside>
        </div>
      )}
    </StadiumScene>
  );
}
