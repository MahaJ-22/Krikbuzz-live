import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { api, ApiError } from './api';
import { AskMatchPanel } from './components/AskMatchPanel';
import { AuthPanel } from './components/AuthPanel';
import { BallFeedPanel } from './components/BallFeedPanel';
import { ChatPanel } from './components/ChatPanel';
import { MatchStatsDrawer } from './components/MatchStatsDrawer';
import { PredictionsPanel, type PredictionDraft } from './components/PredictionsPanel';
import {
  StadiumScene,
  type DisplayScore,
  type StadiumHotspot,
} from './components/StadiumScene';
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
  const [returnToDrawer, setReturnToDrawer] = useState<StadiumHotspot | null>(null);
  const [exploreMode, setExploreMode] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  // Lifted drafts so contextual login returns users with their unsent input intact.
  const [predictionDraft, setPredictionDraft] = useState<PredictionDraft>({
    innings: 1,
    over: 2,
    bucket: '6-10',
  });
  const [chatDraft, setChatDraft] = useState('');
  const [askDraft, setAskDraft] = useState('');

  // Mobile bottom-sheet swipe-down dismissal state.
  const [sheetDragY, setSheetDragY] = useState(0);
  const sheetSwipeRef = useRef<{ active: boolean; startY: number }>({ active: false, startY: 0 });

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
        setReturnToDrawer(null);
        setMenuOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const stream = useMatchStream(selectedMatchId);
  const selectedMatch = matches.find((m) => m.id === selectedMatchId) ?? null;

  const displayScore: DisplayScore | null = useMemo(() => {
    if (!selectedMatch) return null;
    const battingTeamId = stream.liveScore?.battingTeamId ?? selectedMatch.battingTeamId;
    const battingTeam =
      battingTeamId === selectedMatch.awayTeam.id ? selectedMatch.awayTeam : selectedMatch.homeTeam;
    const fieldingTeam =
      battingTeam.id === selectedMatch.homeTeam.id ? selectedMatch.awayTeam : selectedMatch.homeTeam;

    const runs = stream.liveScore?.runs ?? selectedMatch.runs;
    const wickets = stream.liveScore?.wickets ?? selectedMatch.wickets;
    const overs = stream.liveScore?.overs ?? selectedMatch.overs;
    const runRate = stream.liveScore?.runRate ?? selectedMatch.runRate;
    const legalBalls = stream.liveScore?.legalBalls ?? selectedMatch.legalBalls;
    const currentInnings = stream.liveScore?.currentInnings ?? selectedMatch.currentInnings;
    const targetRuns =
      stream.liveScore !== null ? stream.liveScore.targetRuns : selectedMatch.targetRuns;
    const loopCount = stream.liveScore?.loopCount ?? selectedMatch.loopCount;

    const isChase = currentInnings === 2 && targetRuns !== null;
    const totalInningsBalls = selectedMatch.oversPerInnings * 6;
    const runsRequired = isChase ? Math.max(0, targetRuns - runs) : null;
    const ballsRemaining = isChase ? Math.max(0, totalInningsBalls - legalBalls) : null;
    const requiredRunRate =
      isChase && runsRequired !== null && ballsRemaining !== null && ballsRemaining > 0
        ? Number(((runsRequired * 6) / ballsRemaining).toFixed(2))
        : null;

    return {
      runs,
      wickets,
      overs,
      runRate,
      legalBalls,
      currentInnings,
      targetRuns,
      runsRequired,
      ballsRemaining,
      requiredRunRate,
      loopCount,
      battingTeamName: battingTeam.shortName,
      bowlingTeamName: fieldingTeam.shortName,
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

  const activeStrikerId = stream.liveScore?.strikerId ?? latestBall?.strikerId ?? 'mar-01';
  const activeNonStrikerId = stream.liveScore?.nonStrikerId ?? latestBall?.nonStrikerId ?? 'mar-02';
  const activeBowlerId = stream.liveScore?.bowlerId ?? latestBall?.bowlerId ?? 'dec-11';

  function handleAuthenticated(nextToken: string, nextUser: PublicUser) {
    setToken(nextToken);
    setUser(nextUser);
    try {
      localStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(nextUser));
    } catch {
      // Ignore storage errors in private browsing.
    }
    if (returnToDrawer) {
      setActiveDrawer(returnToDrawer);
      setReturnToDrawer(null);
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

  // Clicking the same element toggles the panel closed; clicking another switches cleanly.
  function openHotspot(h: StadiumHotspot) {
    setSheetDragY(0);
    setMenuOpen(false);
    setActiveDrawer((prev) => {
      if (prev === h) {
        setReturnToDrawer(null);
        return null;
      }
      if (h !== 'account') {
        setReturnToDrawer(null);
      }
      return h;
    });
  }

  function handleRequestLoginFrom(origin: StadiumHotspot) {
    setReturnToDrawer(origin);
    setSheetDragY(0);
    setMenuOpen(false);
    setActiveDrawer('account');
  }

  function closeDrawer() {
    setActiveDrawer(null);
    setReturnToDrawer(null);
    setSheetDragY(0);
  }

  function handleSheetPointerDown(e: PointerEvent<HTMLDivElement>) {
    sheetSwipeRef.current = { active: true, startY: e.clientY };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture isn't supported.
    }
  }

  function handleSheetPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!sheetSwipeRef.current.active) return;
    const dy = e.clientY - sheetSwipeRef.current.startY;
    setSheetDragY(dy > 0 ? dy : 0);
  }

  function handleSheetPointerUp(e: PointerEvent<HTMLDivElement>) {
    if (!sheetSwipeRef.current.active) return;
    const dy = e.clientY - sheetSwipeRef.current.startY;
    sheetSwipeRef.current.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (dy > 90) {
      closeDrawer();
    } else {
      setSheetDragY(0);
    }
  }

  const allMenuItems: Array<{ id: StadiumHotspot; label: string }> = [
    { id: 'umpire', label: 'Scorecard' },
    { id: 'striker', label: 'Striker Stats' },
    { id: 'bowler', label: 'Bowler Stats' },
    { id: 'pavilion', label: 'Pavilion (XI)' },
    { id: 'commentary', label: 'Commentary' },
    { id: 'predictions', label: 'Predictions' },
    { id: 'leaderboard', label: 'Leaderboard' },
    { id: 'chat', label: 'Stand Chat' },
    { id: 'ask', label: 'Ask the Match' },
    { id: 'account', label: user ? user.name.split(' ')[0]! : 'Sign in' },
  ];

  return (
    <StadiumScene
      match={selectedMatch}
      displayScore={displayScore}
      matches={matches}
      onSelectMatch={setSelectedMatchId}
      connectionState={stream.connectionState}
      retryCount={stream.retryCount}
      lastBallBadge={getLastBallBadge(latestBall)}
      panelOpen={activeDrawer !== null || menuOpen}
      activeHotspot={activeDrawer}
      exploreMode={exploreMode}
      onToggleExplore={() => setExploreMode((prev) => !prev)}
      onOpenHotspot={openHotspot}
      onBackgroundClick={closeDrawer}
    >
      {/* Subtle error / loading status pill without blocking the pitch */}
      {(matchesLoading || matchesError || stream.streamError) && (
        <div
          role={matchesError ? 'alert' : 'status'}
          className="fixed left-1/2 top-36 z-30 -translate-x-1/2 rounded-full border border-amber-500/40 bg-slate-950/88 px-4 py-1.5 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-md sm:top-16"
        >
          {matchesLoading ? 'Loading match...' : matchesError ?? stream.streamError}
        </div>
      )}

      {/* Desktop restrained pill dock (>= sm) with 44px touch targets */}
      <nav
        aria-label="Stadium controls"
        className="fixed bottom-3 left-1/2 z-20 hidden -translate-x-1/2 items-center gap-1 rounded-full border border-white/20 bg-slate-950/78 p-1.5 shadow-2xl backdrop-blur-md sm:flex"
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
            className={`min-h-11 shrink-0 rounded-full px-4 text-xs font-semibold transition ${
              activeDrawer === item.id
                ? 'bg-emerald-600 text-white'
                : 'text-slate-100 hover:bg-white/15'
            }`}
          >
            {item.label}
          </button>
        ))}

        <button
          type="button"
          aria-expanded={menuOpen}
          aria-label="Open all stadium elements menu"
          onClick={() => setMenuOpen((prev) => !prev)}
          className="min-h-11 shrink-0 rounded-full border border-white/20 px-4 text-xs font-semibold text-slate-100 hover:bg-white/15"
        >
          Menu
        </button>
      </nav>

      {/* Mobile compact touch-friendly Explore/Menu dock (< sm) — leaves cricket ground unobstructed */}
      <nav
        aria-label="Mobile stadium menu"
        className="fixed bottom-4 right-4 z-20 flex items-center gap-2 sm:hidden"
      >
        <button
          type="button"
          aria-label="Open spectator account"
          aria-pressed={activeDrawer === 'account'}
          onClick={() => openHotspot('account')}
          className={`flex min-h-11 min-w-11 items-center justify-center rounded-full border px-3.5 text-xs font-semibold shadow-xl backdrop-blur-md transition ${
            activeDrawer === 'account'
              ? 'border-emerald-400 bg-emerald-600 text-white'
              : 'border-white/25 bg-slate-950/82 text-white'
          }`}
        >
          {user ? user.name.split(' ')[0]! : 'Sign in'}
        </button>
        <button
          type="button"
          aria-expanded={menuOpen}
          aria-label="Open stadium sections menu"
          onClick={() => setMenuOpen((prev) => !prev)}
          className={`flex min-h-12 min-w-12 items-center justify-center rounded-full border px-4 text-xs font-bold shadow-xl backdrop-blur-md transition ${
            menuOpen
              ? 'border-emerald-400 bg-emerald-600 text-white'
              : 'border-white/30 bg-slate-950/88 text-white'
          }`}
        >
          {menuOpen ? 'Close' : 'Menu'}
        </button>
      </nav>

      {/* Accessible hotspot launcher menu (desktop & mobile fallback) */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-30 flex items-end justify-center bg-black/30 p-3 pb-20 sm:items-end sm:pb-20"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMenuOpen(false);
          }}
        >
          <div
            role="menu"
            aria-label="Stadium interactive elements"
            className="panel-scroll grid max-h-[65dvh] w-[min(94vw,380px)] grid-cols-2 gap-2 overflow-y-auto rounded-2xl border border-white/20 bg-slate-950/94 p-3 shadow-2xl backdrop-blur-md"
          >
            {allMenuItems.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                onClick={() => openHotspot(item.id)}
                className={`min-h-11 rounded-xl border px-3 text-left text-xs font-semibold transition ${
                  activeDrawer === item.id
                    ? 'border-emerald-500 bg-emerald-600/25 text-emerald-200'
                    : 'border-slate-800 bg-slate-900 text-slate-100 hover:bg-slate-800'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Slide-over panel drawer (desktop right-side drawer allows 1-click hotspot switching / mobile swipe-down bottom sheet) */}
      {activeDrawer && selectedMatch && displayScore && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/38 p-0 backdrop-blur-[1px] sm:pointer-events-none sm:items-center sm:justify-end sm:bg-transparent sm:p-4 sm:backdrop-blur-none"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDrawer();
          }}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={DRAWER_TITLES[activeDrawer]}
            style={
              sheetDragY > 0
                ? { transform: `translateY(${sheetDragY}px)`, transition: 'none' }
                : undefined
            }
            className="flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-slate-700/80 bg-slate-950/96 shadow-2xl transition-transform duration-150 sm:pointer-events-auto sm:max-h-[92dvh] sm:w-[420px] sm:rounded-3xl"
          >
            {/* Mobile swipe-down handle */}
            <div
              onPointerDown={handleSheetPointerDown}
              onPointerMove={handleSheetPointerMove}
              onPointerUp={handleSheetPointerUp}
              onPointerCancel={handleSheetPointerUp}
              aria-hidden="true"
              className="flex touch-none justify-center py-2 sm:hidden"
            >
              <span className="h-1.5 w-12 rounded-full bg-slate-600" />
            </div>

            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5 sm:py-3">
              <h2 className="text-sm font-bold text-white">{DRAWER_TITLES[activeDrawer]}</h2>
              <button
                type="button"
                aria-label="Close panel"
                onClick={closeDrawer}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-800 text-lg font-bold text-slate-200 hover:bg-slate-700"
              >
                ×
              </button>
            </div>

            <div className="panel-scroll flex-1 overflow-y-auto p-4">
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
                  draft={predictionDraft}
                  onDraftChange={setPredictionDraft}
                  onRequestLogin={() => handleRequestLoginFrom(activeDrawer)}
                />
              )}
              {activeDrawer === 'chat' && (
                <ChatPanel
                  matchId={selectedMatch.id}
                  messages={stream.chatMessages}
                  token={token}
                  draft={chatDraft}
                  onDraftChange={setChatDraft}
                  onRequestLogin={() => handleRequestLoginFrom('chat')}
                />
              )}
              {activeDrawer === 'ask' && (
                <AskMatchPanel
                  matchId={selectedMatch.id}
                  token={token}
                  draft={askDraft}
                  onDraftChange={setAskDraft}
                  onRequestLogin={() => handleRequestLoginFrom('ask')}
                />
              )}
              {activeDrawer === 'account' && (
                <AuthPanel
                  user={user}
                  returnLabel={returnToDrawer ? DRAWER_TITLES[returnToDrawer] : null}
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
