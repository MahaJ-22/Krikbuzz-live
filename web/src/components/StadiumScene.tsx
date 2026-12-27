import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type { MatchSummary, WsConnectionState } from '../types';

export type StadiumHotspot =
  | 'striker'
  | 'bowler'
  | 'umpire'
  | 'pavilion'
  | 'commentary'
  | 'predictions'
  | 'leaderboard'
  | 'chat'
  | 'ask'
  | 'account';

export interface DisplayScore {
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  legalBalls: number;
  currentInnings: number;
  targetRuns: number | null;
  runsRequired: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  battingTeamName: string;
  bowlingTeamName: string;
  battingColor: string;
  fieldingColor: string;
  loopCount: number;
}

interface StadiumSceneProps {
  match: MatchSummary | null;
  displayScore: DisplayScore | null;
  matches: MatchSummary[];
  onSelectMatch: (id: string) => void;
  connectionState: WsConnectionState;
  retryCount: number;
  lastBallBadge: string | null;
  panelOpen: boolean;
  activeHotspot: StadiumHotspot | null;
  exploreMode: boolean;
  onToggleExplore: () => void;
  onOpenHotspot: (hotspot: StadiumHotspot) => void;
  onBackgroundClick?: () => void;
  children?: ReactNode;
}

/**
 * Calibrated percentage coordinates locked strictly to the 16:9 stadium backdrop
 * (`web/public/assets/stadium-bg.jpg`).
 *
 * Viewpoint: Fixed spectator seat behind the bowler's end looking across the oval.
 * - Far stumps (striker's end): (50.0, 60.5)
 * - Near stumps (bowler's end): (50.0, 78.2)
 * - For a right-handed batter facing the bowler (viewer):
 *     OFF side = viewer's LEFT | LEG side = viewer's RIGHT.
 * - Personnel count:
 *     11 fielding players = 1 bowler + 1 wicketkeeper + 9 fielders
 *     2 batters = striker + non-striker
 *     2 on-field umpires = bowler's-end umpire + square-leg umpire
 */
export const FIELD_ANCHORS = {
  scoreboard: { left: 32.7, top: 26.8, width: 12.2, height: 9.4 },
  pavilion: { left: 0.4, top: 28.5, width: 22.8, height: 29.0 },
  commentary: { left: 79.4, top: 22.8, width: 15.6, height: 8.6 },
  // 2 Batters
  striker: { x: 48.9, y: 61.8 },
  nonStriker: { x: 53.6, y: 78.4 },
  // Bowler & Wicketkeeper (2 of 11 fielders)
  bowler: { x: 47.0, y: 85.2 },
  wicketkeeper: { x: 50.0, y: 58.2 },
  // 2 On-field Umpires
  umpireBowlerEnd: { x: 50.2, y: 83.2 },
  umpireSquareLeg: { x: 61.6, y: 61.5 }, // leg side (viewer's RIGHT for RHB)
  // 9 Remaining Fielders (total fielders = 11)
  fielders: [
    { id: 'f-slip', role: 'First slip', x: 46.7, y: 58.4 },
    { id: 'f-point', role: 'Backward point', x: 34.2, y: 61.4 },
    { id: 'f-cover', role: 'Cover', x: 28.2, y: 69.0 },
    { id: 'f-mid-off', role: 'Mid-off', x: 38.8, y: 75.6 },
    { id: 'f-mid-on', role: 'Mid-on', x: 61.4, y: 75.6 },
    { id: 'f-mid-wicket', role: 'Mid-wicket', x: 70.6, y: 69.0 },
    { id: 'f-square-leg', role: 'Square leg', x: 68.8, y: 61.2 },
    { id: 'f-fine-leg', role: 'Fine leg', x: 58.6, y: 56.2 },
    { id: 'f-long-off', role: 'Long-off', x: 26.2, y: 82.4 },
  ],
} as const;

const ASPECT_RATIO = 16 / 9;
const MIN_ZOOM = 1;
const MAX_ZOOM = 2.4;

function clampPanPx(
  nextX: number,
  nextY: number,
  zoom: number,
  viewportW: number,
  viewportH: number,
): { x: number; y: number } {
  const baseW = Math.max(viewportW, viewportH * ASPECT_RATIO);
  const baseH = Math.max(viewportH, viewportW / ASPECT_RATIO);
  const maxX = Math.max(0, (baseW * zoom - viewportW) / 2);
  const maxY = Math.max(0, (baseH * zoom - viewportH) / 2);
  return {
    x: Math.min(maxX, Math.max(-maxX, nextX)),
    y: Math.min(maxY, Math.max(-maxY, nextY)),
  };
}

function FigureMarker({
  x,
  y,
  jerseyColor,
  pantsColor = '#f8fafc',
  helmetColor,
  trimColor = '#fbbf24',
  scale = 1,
  bat = false,
  crouched = false,
  isUmpire = false,
  keeper = false,
  isBatting = false,
  label,
  exploreMode = false,
  isActive = false,
  labelPosition = 'top',
  onClick,
}: {
  x: number;
  y: number;
  jerseyColor: string;
  pantsColor?: string;
  helmetColor?: string;
  trimColor?: string;
  scale?: number;
  bat?: boolean;
  crouched?: boolean;
  isUmpire?: boolean;
  keeper?: boolean;
  isBatting?: boolean;
  label?: string;
  exploreMode?: boolean;
  isActive?: boolean;
  labelPosition?: 'top' | 'bottom' | 'left' | 'right';
  onClick?: () => void;
}) {
  const interactive = Boolean(onClick);
  const showPads = isBatting || keeper;
  const content = (
    <svg
      viewBox="0 0 36 56"
      className="h-full w-full overflow-visible"
      aria-hidden="true"
    >
      {/* Angled daylight ground shadow */}
      <ellipse cx="19" cy="51.5" rx="9.5" ry="2.8" fill="rgba(10,20,12,0.34)" />
      <ellipse cx="18" cy="51.2" rx="6.2" ry="1.9" fill="rgba(10,20,12,0.28)" />

      {/* Boots */}
      <ellipse cx="13.8" cy="50.2" rx="2.6" ry="1.4" fill="#1e293b" />
      <ellipse cx="22.2" cy="50.2" rx="2.6" ry="1.4" fill="#1e293b" />

      {/* Legs & optional batting/keeper pads */}
      <path
        d={crouched ? 'M14.5 34 L12.5 41.5 L13.8 49.5' : 'M15.2 31 L14.2 49.5'}
        stroke={pantsColor}
        strokeWidth={showPads ? 5.6 : 4.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d={crouched ? 'M21.5 34 L23.5 41.5 L22.2 49.5' : 'M20.8 31 L21.8 49.5'}
        stroke={pantsColor}
        strokeWidth={showPads ? 5.6 : 4.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      {showPads && (
        <>
          <rect
            x={crouched ? 10.2 : 11.7}
            y={crouched ? 37.5 : 36.2}
            width="4.6"
            height="12"
            rx="1.8"
            fill="#f8fafc"
            stroke="#cbd5e1"
            strokeWidth="0.6"
          />
          <rect
            x={crouched ? 21.2 : 19.7}
            y={crouched ? 37.5 : 36.2}
            width="4.6"
            height="12"
            rx="1.8"
            fill="#f8fafc"
            stroke="#cbd5e1"
            strokeWidth="0.6"
          />
        </>
      )}

      {/* Arms / Sleeves */}
      <path
        d={
          crouched
            ? 'M11.5 22.5 L8.2 30.5 L12.5 34'
            : bat
              ? 'M12 19 L9.8 27 L15 29.5'
              : 'M12 19 L8.8 29.5'
        }
        stroke={jerseyColor}
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d={
          crouched
            ? 'M24.5 22.5 L27.8 30.5 L23.5 34'
            : bat
              ? 'M24 19 L26.2 26.5 L22.5 29.5'
              : 'M24 19 L27.2 29.5'
        }
        stroke={jerseyColor}
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />

      {/* Torso with team uniform shading & stripe */}
      <path
        d={
          crouched
            ? 'M11.2 19 Q18 16.5 24.8 19 L24.2 34.5 Q18 36 11.8 34.5 Z'
            : 'M11.2 16 Q18 14 24.8 16 L24.0 32.5 Q18 33.8 12.0 32.5 Z'
        }
        fill={jerseyColor}
        stroke="rgba(15,23,42,0.3)"
        strokeWidth="0.7"
      />
      {/* Subtle jersey trim */}
      <path
        d={crouched ? 'M14 20 L18 23.5 L22 20' : 'M14 16.5 L18 20.5 L22 16.5'}
        stroke={isUmpire ? '#e2e8f0' : trimColor}
        strokeWidth="1.2"
        fill="none"
        strokeLinecap="round"
      />

      {/* Hands / Keeper gloves */}
      {keeper ? (
        <>
          <circle cx="12.6" cy="34.2" r="2.1" fill="#f8fafc" stroke="#475569" strokeWidth="0.6" />
          <circle cx="23.4" cy="34.2" r="2.1" fill="#f8fafc" stroke="#475569" strokeWidth="0.6" />
        </>
      ) : !bat ? (
        <>
          <circle cx="8.8" cy="30.2" r="1.4" fill="#d6a57c" />
          <circle cx="27.2" cy="30.2" r="1.4" fill="#d6a57c" />
        </>
      ) : null}

      {/* Head / Helmet / Umpire sun hat */}
      <circle
        cx="18"
        cy={crouched ? 13.8 : 10.6}
        r="4.7"
        fill={helmetColor ?? '#d6a57c'}
        stroke="rgba(15,23,42,0.22)"
        strokeWidth="0.6"
      />
      {isUmpire ? (
        <ellipse
          cx="18"
          cy={crouched ? 11.4 : 8.2}
          rx="7.4"
          ry="2"
          fill="#f8fafc"
          stroke="#cbd5e1"
          strokeWidth="0.7"
        />
      ) : showPads && helmetColor ? (
        <path
          d={`M14 ${crouched ? 14.5 : 11.2} Q18 ${crouched ? 16.8 : 13.5} 22 ${crouched ? 14.5 : 11.2}`}
          stroke="#475569"
          strokeWidth="1.1"
          fill="none"
        />
      ) : null}

      {/* Cricket bat */}
      {bat && (
        <g>
          <line
            x1="21.5"
            y1="27.5"
            x2="24.2"
            y2="34.5"
            stroke="#1e293b"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <rect
            x="23.2"
            y="33.8"
            width="4.2"
            height="14.2"
            rx="1"
            transform="rotate(-14 25.3 40.9)"
            fill="#d9a65d"
            stroke="#784f24"
            strokeWidth="0.6"
          />
        </g>
      )}
    </svg>
  );

  // True perspective size relative to the 16:9 canvas.
  const figureW = 2.35 * scale;
  const figureH = 6.2 * scale;
  const figureStyle = {
    left: `${x}%`,
    top: `${y}%`,
    width: `${figureW}%`,
    height: `${figureH}%`,
    transform: 'translate(-50%, -90%)',
  };

  if (!interactive) {
    return (
      <div className="pointer-events-none absolute" style={figureStyle} title={label}>
        {content}
      </div>
    );
  }

  // Keep the visible figure locked to exact perspective size while giving the
  // invisible button hit-target at least 44x44 CSS px for touch accessibility.
  const hitW = Math.max(figureW, 3.6);
  const hitH = Math.max(figureH, 6.4);
  const innerWPct = (figureW / hitW) * 100;
  const innerHPct = (figureH / hitH) * 100;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={isActive}
      style={{
        left: `${x}%`,
        top: `${y}%`,
        width: `${hitW}%`,
        height: `${hitH}%`,
        minWidth: '44px',
        minHeight: '44px',
        transform: 'translate(-50%, -88%)',
      }}
      className={`group absolute flex cursor-pointer items-end justify-center rounded-full border-0 bg-transparent p-0 transition-transform duration-150 hover:z-20 hover:scale-110 focus-visible:z-20 focus-visible:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
        exploreMode || isActive ? 'z-10' : ''
      }`}
    >
      {/* Subtle explore ring (only shown in Explore mode or when panel is active) */}
      {(exploreMode || isActive) && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 rounded-full border-2 ${
            isActive
              ? 'border-emerald-300 bg-emerald-400/20 shadow-[0_0_16px_rgba(52,211,153,0.65)]'
              : 'animate-pulse border-amber-300/90 bg-amber-300/12 shadow-[0_0_12px_rgba(252,211,77,0.45)]'
          }`}
        />
      )}
      <span
        className="pointer-events-none block"
        style={{
          width: `${innerWPct}%`,
          height: `${innerHPct}%`,
          maxWidth: `${2.35 * scale * 16}px`,
        }}
      >
        {content}
      </span>
      <span
        className={`pointer-events-none absolute whitespace-nowrap rounded-md bg-slate-950/92 px-2 py-0.5 text-[10px] font-semibold text-white shadow-md transition-opacity duration-150 ${
          labelPosition === 'bottom'
            ? '-bottom-6 left-1/2 -translate-x-1/2'
            : labelPosition === 'left'
              ? 'right-full top-1/2 mr-1.5 -translate-y-1/2'
              : labelPosition === 'right'
                ? 'left-full top-1/2 ml-1.5 -translate-y-1/2'
                : '-top-7 left-1/2 -translate-x-1/2'
        } ${
          exploreMode || isActive
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
        }`}
      >
        {label}
      </span>
    </button>
  );
}

export function StadiumScene({
  match,
  displayScore,
  matches,
  onSelectMatch,
  connectionState,
  retryCount,
  lastBallBadge,
  panelOpen,
  activeHotspot,
  exploreMode,
  onToggleExplore,
  onOpenHotspot,
  onBackgroundClick,
  children,
}: StadiumSceneProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));
  const [zoom, setZoom] = useState(1.0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(1.0);
  const viewportRef = useRef(viewport);
  const panelOpenRef = useRef(panelOpen);
  const isDraggingRef = useRef(false);

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    panelOpenRef.current = panelOpen;
    if (panelOpen) {
      dragRef.current.active = false;
      isDraggingRef.current = false;
    }
  }, [panelOpen]);

  // Measure actual stage viewport and re-clamp pan whenever window resizes or rotates.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const next = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
      viewportRef.current = next;
      setViewport(next);
      setPan((p) => clampPanPx(p.x, p.y, zoomRef.current, next.width, next.height));
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    window.addEventListener('resize', updateSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  const applyZoom = useCallback((nextRaw: number) => {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(nextRaw.toFixed(2))));
    zoomRef.current = clamped;
    setZoom(clamped);
    setPan((p) =>
      clampPanPx(p.x, p.y, clamped, viewportRef.current.width, viewportRef.current.height),
    );
  }, []);

  // Native non-passive wheel listener eliminates Edge's passive preventDefault warning
  // and leaves scrolling inside open drawers/menus completely untouched.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (panelOpenRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[role="dialog"], [role="menu"], .panel-scroll')) return;
      e.preventDefault();
      applyZoom(zoomRef.current - e.deltaY * 0.0012);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [applyZoom]);

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target.closest('button, select, input, a, [role="dialog"], [role="menu"], nav')) {
      return;
    }
    if (panelOpen) {
      onBackgroundClick?.();
      return;
    }
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
    isDraggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without pointer capture support.
    }
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!dragRef.current.active || panelOpen) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPan(
      clampPanPx(
        dragRef.current.origX + dx,
        dragRef.current.origY + dy,
        zoomRef.current,
        viewportRef.current.width,
        viewportRef.current.height,
      ),
    );
  }

  function handlePointerUp(e: PointerEvent<HTMLDivElement>) {
    dragRef.current.active = false;
    isDraggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  const canvasW = Math.max(viewport.width, viewport.height * ASPECT_RATIO);
  const canvasH = Math.max(viewport.height, viewport.width / ASPECT_RATIO);

  const battingJersey = displayScore?.battingColor ?? '#0E7490';
  const fieldingJersey = displayScore?.fieldingColor ?? '#B91C1C';

  const statusColor =
    connectionState === 'live'
      ? 'bg-emerald-400'
      : connectionState === 'replaying'
        ? 'bg-sky-400 animate-pulse'
        : connectionState === 'offline'
          ? 'bg-rose-500'
          : 'bg-amber-400 animate-pulse';

  const statusLabel =
    connectionState === 'live'
      ? 'LIVE'
      : connectionState === 'replaying'
        ? 'SYNC'
        : connectionState === 'offline'
          ? 'OFFLINE'
          : retryCount > 0
            ? `RETRY ${retryCount}`
            : 'CONNECT';

  const isChase =
    displayScore !== null &&
    displayScore.currentInnings === 2 &&
    displayScore.targetRuns !== null;

  return (
    <div
      ref={stageRef}
      className={`relative flex h-[100dvh] w-full select-none items-center justify-center overflow-hidden bg-[#1e3521] ${
        panelOpen ? 'touch-auto' : 'touch-none'
      }`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      role="region"
      aria-label="Interactive Krikbuzz Live cricket stadium from spectator seat"
    >
      {/* Pannable & zoomable fixed-aspect 16:9 canvas strictly clamped to viewport edges */}
      <div
        className={`relative flex h-full w-full items-center justify-center ${
          panelOpen ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
        }`}
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          transformOrigin: 'center center',
          transition: isDraggingRef.current ? 'none' : 'transform 160ms ease-out',
        }}
      >
        <div
          className="relative shrink-0"
          style={{
            width: `${canvasW}px`,
            height: `${canvasH}px`,
          }}
        >
          <img
            src="/assets/stadium-bg.jpg"
            alt="Daytime cricket stadium viewed from a spectator seat"
            draggable={false}
            className="h-full w-full object-fill"
          />

          {/* Giant Electronic LED Scoreboard rendered strictly INSIDE the stadium's dark screen */}
          {match && displayScore && (
            <button
              type="button"
              onClick={() => onOpenHotspot('umpire')}
              aria-pressed={activeHotspot === 'umpire'}
              aria-label={`Live score ${displayScore.battingTeamName} versus ${displayScore.bowlingTeamName}, ${displayScore.runs} for ${displayScore.wickets} in ${displayScore.overs} overs. Click for full scorecard.`}
              className={`absolute flex cursor-pointer flex-col justify-between overflow-hidden rounded-[2px] border bg-slate-950/94 px-[0.6%] py-[0.35%] text-left text-white shadow-[inset_0_0_12px_rgba(0,0,0,0.92)] transition focus-visible:outline-2 focus-visible:outline-amber-300 ${
                exploreMode || activeHotspot === 'umpire'
                  ? 'border-amber-300 shadow-[0_0_16px_rgba(252,211,77,0.55)]'
                  : 'border-slate-700/50 hover:border-amber-300/80'
              }`}
              style={{
                left: `${FIELD_ANCHORS.scoreboard.left}%`,
                top: `${FIELD_ANCHORS.scoreboard.top}%`,
                width: `${FIELD_ANCHORS.scoreboard.width}%`,
                height: `${FIELD_ANCHORS.scoreboard.height}%`,
                containerType: 'inline-size',
              }}
            >
              {/* Row 1: Teams, innings, live status */}
              <div
                className="flex w-full items-center justify-between font-bold uppercase tracking-wider text-emerald-300"
                style={{ fontSize: 'clamp(5px, 6.4cqw, 13px)', lineHeight: 1.05 }}
              >
                <span className="truncate">
                  {displayScore.battingTeamName} v {displayScore.bowlingTeamName} · I{displayScore.currentInnings}
                </span>
                <span className="inline-flex shrink-0 items-center gap-[3px] text-slate-100">
                  <span
                    className={`inline-block rounded-full ${statusColor}`}
                    style={{ width: 'clamp(4px, 4.4cqw, 8px)', height: 'clamp(4px, 4.4cqw, 8px)' }}
                    aria-hidden="true"
                  />
                  {statusLabel}
                </span>
              </div>

              {/* Row 2: Main Score + Overs + Last Ball */}
              <div className="flex w-full items-center justify-between gap-1">
                <div className="flex items-baseline gap-[3px]">
                  <span
                    className="font-mono font-black tabular-nums tracking-tight text-amber-300"
                    style={{ fontSize: 'clamp(10px, 19cqw, 36px)', lineHeight: 1 }}
                  >
                    {displayScore.runs}/{displayScore.wickets}
                  </span>
                  <span
                    className="font-mono font-bold tabular-nums text-slate-200"
                    style={{ fontSize: 'clamp(6px, 9.8cqw, 18px)', lineHeight: 1 }}
                  >
                    ({displayScore.overs})
                  </span>
                </div>
                {lastBallBadge && (
                  <span
                    className="shrink-0 rounded-[2px] bg-emerald-600 px-[4px] py-[1px] font-mono font-bold text-white"
                    style={{ fontSize: 'clamp(5px, 6.5cqw, 12px)', lineHeight: 1.1 }}
                  >
                    {lastBallBadge}
                  </span>
                )}
              </div>

              {/* Row 3: CRR + 2nd-innings Target / Need / Balls / RRR */}
              <div
                className="flex w-full items-center justify-between border-t border-slate-800 pt-[2px] font-mono text-slate-200"
                style={{ fontSize: 'clamp(4.8px, 5.8cqw, 11px)', lineHeight: 1.08 }}
              >
                <span className="truncate">CRR {displayScore.runRate.toFixed(2)}</span>
                {isChase ? (
                  <span className="truncate text-amber-200">
                    T:{displayScore.targetRuns} N:{displayScore.runsRequired}/{displayScore.ballsRemaining}b
                    {displayScore.requiredRunRate !== null
                      ? ` RRR ${displayScore.requiredRunRate.toFixed(1)}`
                      : ''}
                  </span>
                ) : (
                  <span className="truncate text-slate-400">INN 1</span>
                )}
              </div>
            </button>
          )}

          {/* Subtle clickable Pavilion hotspot */}
          <button
            type="button"
            aria-label="Open Pavilion: Playing XI and player records"
            aria-pressed={activeHotspot === 'pavilion'}
            onClick={() => onOpenHotspot('pavilion')}
            className={`group absolute cursor-pointer rounded-xl border transition-colors focus-visible:border-white focus-visible:bg-white/15 ${
              exploreMode || activeHotspot === 'pavilion'
                ? 'border-2 border-dashed border-amber-300 bg-amber-300/12'
                : 'border-transparent bg-transparent hover:border-white/75 hover:bg-white/10'
            }`}
            style={{
              left: `${FIELD_ANCHORS.pavilion.left}%`,
              top: `${FIELD_ANCHORS.pavilion.top}%`,
              width: `${FIELD_ANCHORS.pavilion.width}%`,
              height: `${FIELD_ANCHORS.pavilion.height}%`,
            }}
          >
            <span
              className={`pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-950/92 px-2.5 py-1 text-[11px] font-semibold text-white shadow-md transition-opacity ${
                exploreMode || activeHotspot === 'pavilion'
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
              }`}
            >
              Pavilion · Playing XI
            </span>
          </button>

          {/* Subtle clickable Commentary Box hotspot */}
          <button
            type="button"
            aria-label="Open Commentary Box: Ball-by-ball feed"
            aria-pressed={activeHotspot === 'commentary'}
            onClick={() => onOpenHotspot('commentary')}
            className={`group absolute cursor-pointer rounded-lg border transition-colors focus-visible:border-white focus-visible:bg-white/15 ${
              exploreMode || activeHotspot === 'commentary'
                ? 'border-2 border-dashed border-amber-300 bg-amber-300/12'
                : 'border-transparent bg-transparent hover:border-white/75 hover:bg-white/10'
            }`}
            style={{
              left: `${FIELD_ANCHORS.commentary.left}%`,
              top: `${FIELD_ANCHORS.commentary.top}%`,
              width: `${FIELD_ANCHORS.commentary.width}%`,
              height: `${FIELD_ANCHORS.commentary.height}%`,
            }}
          >
            <span
              className={`pointer-events-none absolute -bottom-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-950/92 px-2.5 py-1 text-[11px] font-semibold text-white shadow-md transition-opacity ${
                exploreMode || activeHotspot === 'commentary'
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
              }`}
            >
              Commentary Box
            </span>
          </button>

          {/* 9 Outfield / Infield Fielders */}
          {FIELD_ANCHORS.fielders.map((f) => (
            <FigureMarker
              key={f.id}
              x={f.x}
              y={f.y}
              jerseyColor={fieldingJersey}
              scale={f.y < 59 ? 0.64 : f.y < 66 ? 0.74 : f.y < 76 ? 0.87 : 1.0}
              label={f.role}
            />
          ))}

          {/* Wicketkeeper crouched behind far (striker's) stumps */}
          <FigureMarker
            x={FIELD_ANCHORS.wicketkeeper.x}
            y={FIELD_ANCHORS.wicketkeeper.y}
            jerseyColor={fieldingJersey}
            helmetColor="#334155"
            crouched
            keeper
            scale={0.7}
            label="Wicketkeeper"
          />

          {/* Striker at far crease facing the bowler (clickable -> batting stats) */}
          <FigureMarker
            x={FIELD_ANCHORS.striker.x}
            y={FIELD_ANCHORS.striker.y}
            jerseyColor={battingJersey}
            helmetColor="#f8fafc"
            bat
            isBatting
            scale={0.82}
            label="Striker · Batting Stats"
            exploreMode={exploreMode}
            isActive={activeHotspot === 'striker'}
            onClick={() => onOpenHotspot('striker')}
          />

          {/* Square-leg Umpire perpendicular to striker's crease (leg side) */}
          <FigureMarker
            x={FIELD_ANCHORS.umpireSquareLeg.x}
            y={FIELD_ANCHORS.umpireSquareLeg.y}
            jerseyColor="#e2e8f0"
            pantsColor="#1e293b"
            helmetColor="#d6a57c"
            isUmpire
            scale={0.78}
            label="Umpire · Scorecard"
            exploreMode={exploreMode}
            isActive={activeHotspot === 'umpire'}
            onClick={() => onOpenHotspot('umpire')}
          />

          {/* Non-striker near bowler's end */}
          <FigureMarker
            x={FIELD_ANCHORS.nonStriker.x}
            y={FIELD_ANCHORS.nonStriker.y}
            jerseyColor={battingJersey}
            helmetColor="#f8fafc"
            bat
            isBatting
            scale={0.98}
            label="Non-striker"
          />

          {/* Bowler's-end Umpire behind near stumps (clickable -> full scorecard) */}
          <FigureMarker
            x={FIELD_ANCHORS.umpireBowlerEnd.x}
            y={FIELD_ANCHORS.umpireBowlerEnd.y}
            jerseyColor="#e2e8f0"
            pantsColor="#1e293b"
            helmetColor="#d6a57c"
            isUmpire
            scale={1.02}
            label="Umpire · Scorecard"
            labelPosition="right"
            exploreMode={exploreMode}
            isActive={activeHotspot === 'umpire'}
            onClick={() => onOpenHotspot('umpire')}
          />

          {/* Bowler approaching from behind bowler's end (clickable -> bowling stats) */}
          <FigureMarker
            x={FIELD_ANCHORS.bowler.x}
            y={FIELD_ANCHORS.bowler.y}
            jerseyColor={fieldingJersey}
            scale={1.1}
            label="Bowler · Bowling Stats"
            labelPosition="left"
            exploreMode={exploreMode}
            isActive={activeHotspot === 'bowler'}
            onClick={() => onOpenHotspot('bowler')}
          />
        </div>
      </div>

      {/* Discreet corner brand & optional match selector */}
      <div className="fixed left-3 top-3 z-20 flex items-center gap-2">
        <span className="inline-flex min-h-11 items-center rounded-full border border-white/25 bg-slate-950/68 px-3.5 text-xs font-bold tracking-tight text-white shadow backdrop-blur-md">
          Krikbuzz Live
        </span>
        {match && matches.length > 1 && (
          <select
            aria-label="Select match"
            value={match.id}
            onChange={(e) => onSelectMatch(e.target.value)}
            className="min-h-11 rounded-full border border-white/25 bg-slate-950/68 px-3 text-xs font-medium text-white backdrop-blur-md"
          >
            {matches.map((m) => (
              <option key={m.id} value={m.id} className="bg-slate-900">
                {m.homeTeam.shortName} v {m.awayTeam.shortName}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Top-right controls: Explore toggle + compact zoom buttons (44x44 touch targets) */}
      <div className="fixed right-3 top-3 z-20 flex items-center gap-1.5">
        <button
          type="button"
          aria-pressed={exploreMode}
          aria-label={exploreMode ? 'Turn off Explore mode' : 'Turn on Explore mode to highlight clickable stadium elements'}
          onClick={onToggleExplore}
          className={`min-h-11 rounded-full border px-3 text-xs font-semibold backdrop-blur-md transition ${
            exploreMode
              ? 'border-amber-300 bg-amber-400 text-slate-950 shadow-[0_0_16px_rgba(251,191,36,0.5)]'
              : 'border-white/25 bg-slate-950/68 text-white hover:bg-slate-900/90'
          }`}
        >
          {exploreMode ? 'Explore On' : 'Explore'}
        </button>
        <div className="hidden items-center gap-1 sm:flex">
          <button
            type="button"
            aria-label="Zoom out stadium"
            onClick={() => applyZoom(zoom - 0.2)}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-slate-950/68 text-base font-bold text-white backdrop-blur-md hover:bg-slate-900/90"
          >
            −
          </button>
          <button
            type="button"
            aria-label="Reset stadium view"
            onClick={() => {
              zoomRef.current = 1.0;
              setZoom(1.0);
              setPan({ x: 0, y: 0 });
            }}
            className="min-h-11 rounded-full border border-white/25 bg-slate-950/68 px-3 text-xs font-semibold text-white backdrop-blur-md hover:bg-slate-900/90"
          >
            Reset
          </button>
          <button
            type="button"
            aria-label="Zoom in stadium"
            onClick={() => applyZoom(zoom + 0.2)}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-slate-950/68 text-base font-bold text-white backdrop-blur-md hover:bg-slate-900/90"
          >
            +
          </button>
        </div>
      </div>

      {/* Readable mobile portrait scoreboard card (does not cover the pitch center) */}
      {match && displayScore && (
        <button
          type="button"
          onClick={() => onOpenHotspot('umpire')}
          aria-label="Open full scorecard"
          className="fixed left-3 right-3 top-16 z-20 flex flex-col gap-1 rounded-2xl border border-white/20 bg-slate-950/84 px-3.5 py-2 text-left text-white shadow-xl backdrop-blur-md sm:hidden"
        >
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
            <span className="truncate text-emerald-300">
              {displayScore.battingTeamName} vs {displayScore.bowlingTeamName} · Inn {displayScore.currentInnings}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1.5 text-slate-200">
              <span className={`h-2 w-2 rounded-full ${statusColor}`} aria-hidden="true" />
              {statusLabel}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-mono text-2xl font-black leading-none tabular-nums text-amber-300">
              {displayScore.runs}/{displayScore.wickets}{' '}
              <span className="text-sm font-semibold text-slate-200">({displayScore.overs})</span>
            </p>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-slate-300">
                CRR {displayScore.runRate.toFixed(2)}
              </span>
              {lastBallBadge && (
                <span className="rounded-md bg-emerald-600 px-2 py-0.5 font-mono text-xs font-bold text-white">
                  {lastBallBadge}
                </span>
              )}
            </div>
          </div>
          {isChase && (
            <p className="border-t border-slate-800/90 pt-1 font-mono text-[11px] text-amber-200">
              Target {displayScore.targetRuns} · Need {displayScore.runsRequired} off{' '}
              {displayScore.ballsRemaining}b
              {displayScore.requiredRunRate !== null
                ? ` · RRR ${displayScore.requiredRunRate.toFixed(2)}`
                : ''}
            </p>
          )}
        </button>
      )}

      {children}
    </div>
  );
}
