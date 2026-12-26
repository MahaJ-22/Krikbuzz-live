import { useRef, useState, type PointerEvent, type ReactNode, type WheelEvent } from 'react';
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

interface StadiumSceneProps {
  match: MatchSummary | null;
  displayScore: {
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    currentInnings: number;
    targetRuns: number | null;
    battingTeamName: string;
    battingColor: string;
    fieldingColor: string;
    loopCount: number;
  } | null;
  matches: MatchSummary[];
  onSelectMatch: (id: string) => void;
  connectionState: WsConnectionState;
  retryCount: number;
  lastBallBadge: string | null;
  onOpenHotspot: (hotspot: StadiumHotspot) => void;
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
  striker: { x: 48.7, y: 62.1 },
  nonStriker: { x: 53.5, y: 76.6 },
  // Bowler & Wicketkeeper (2 of 11 fielders)
  bowler: { x: 47.0, y: 84.8 },
  wicketkeeper: { x: 50.0, y: 58.2 },
  // 2 On-field Umpires
  umpireBowlerEnd: { x: 50.2, y: 82.6 },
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

function FigureMarker({
  x,
  y,
  jerseyColor,
  pantsColor = '#f8fafc',
  helmetColor,
  scale = 1,
  bat = false,
  crouched = false,
  label,
  onClick,
}: {
  x: number;
  y: number;
  jerseyColor: string;
  pantsColor?: string;
  helmetColor?: string;
  scale?: number;
  bat?: boolean;
  crouched?: boolean;
  label?: string;
  onClick?: () => void;
}) {
  const interactive = Boolean(onClick);
  const content = (
    <svg
      viewBox="0 0 28 42"
      className="h-full w-full overflow-visible drop-shadow-[0_2px_2px_rgba(0,0,0,0.48)]"
      aria-hidden="true"
    >
      <ellipse cx="14" cy="39.2" rx="7.2" ry="2.2" fill="rgba(0,0,0,0.32)" />
      {/* Legs */}
      <line
        x1="11.5"
        y1={crouched ? 27 : 24}
        x2="10"
        y2="37.6"
        stroke={pantsColor}
        strokeWidth="3.6"
        strokeLinecap="round"
      />
      <line
        x1="16.5"
        y1={crouched ? 27 : 24}
        x2="18"
        y2="37.6"
        stroke={pantsColor}
        strokeWidth="3.6"
        strokeLinecap="round"
      />
      {/* Torso */}
      <rect
        x="8.8"
        y={crouched ? 15 : 12}
        width="10.4"
        height={crouched ? 12.2 : 14}
        rx="4"
        fill={jerseyColor}
        stroke="rgba(255,255,255,0.28)"
        strokeWidth="0.8"
      />
      {/* Head / Helmet */}
      <circle
        cx="14"
        cy={crouched ? 11.4 : 8}
        r="4.1"
        fill={helmetColor ?? '#d6a57c'}
        stroke="rgba(0,0,0,0.18)"
        strokeWidth="0.6"
      />
      {bat && (
        <line
          x1="19"
          y1="20"
          x2="24"
          y2="35.5"
          stroke="#d4a359"
          strokeWidth="3.1"
          strokeLinecap="round"
        />
      )}
    </svg>
  );

  // Percentage width/height scales naturally with the 16:9 stadium canvas
  const style = {
    left: `${x}%`,
    top: `${y}%`,
    width: `${1.85 * scale}%`,
    height: `${4.95 * scale}%`,
    transform: 'translate(-50%, -90%)',
  };

  if (!interactive) {
    return (
      <div className="pointer-events-none absolute" style={style} title={label}>
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      style={style}
      className="group absolute cursor-pointer rounded-full border-0 bg-transparent p-0 transition-transform duration-150 hover:z-10 hover:scale-115 focus-visible:z-10 focus-visible:scale-115 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
    >
      {content}
      {/* Clean default view: label appears only on hover or keyboard focus */}
      <span className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-950/92 px-2 py-0.5 text-[10px] font-semibold text-white opacity-0 shadow-md transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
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
  onOpenHotspot,
  children,
}: StadiumSceneProps) {
  const [zoom, setZoom] = useState(1.0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  function clampPan(nextX: number, nextY: number, currentZoom: number) {
    const maxPanX = Math.max(0, ((currentZoom - 1) / 2) * 100 + 8);
    const maxPanY = Math.max(0, ((currentZoom - 1) / 2) * 100 + 4);
    return {
      x: Math.min(maxPanX, Math.max(-maxPanX, nextX)),
      y: Math.min(maxPanY, Math.max(-maxPanY, nextY)),
    };
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('button, select, input, a')) {
      return;
    }
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!dragRef.current.active) return;
    const dxPct = ((e.clientX - dragRef.current.startX) / window.innerWidth) * 100;
    const dyPct = ((e.clientY - dragRef.current.startY) / window.innerHeight) * 100;
    setPan(clampPan(dragRef.current.origX + dxPct, dragRef.current.origY + dyPct, zoom));
  }

  function handlePointerUp(e: PointerEvent<HTMLDivElement>) {
    dragRef.current.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  function handleWheel(e: WheelEvent<HTMLDivElement>) {
    e.preventDefault();
    setZoom((prev) => {
      const next = Math.min(2.2, Math.max(1, Number((prev - e.deltaY * 0.001).toFixed(2))));
      setPan((p) => clampPan(p.x, p.y, next));
      return next;
    });
  }

  function adjustZoom(delta: number) {
    setZoom((prev) => {
      const next = Math.min(2.2, Math.max(1, Number((prev + delta).toFixed(2))));
      setPan((p) => clampPan(p.x, p.y, next));
      return next;
    });
  }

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

  return (
    <div
      className="relative flex h-[100dvh] w-screen select-none items-center justify-center overflow-hidden bg-sky-600"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      role="region"
      aria-label="Interactive Krikbuzz Live cricket stadium from spectator seat"
    >
      {/* Pannable & zoomable fixed-aspect 16:9 canvas so every coordinate stays pixel-locked */}
      <div
        className="relative flex h-full w-full cursor-grab items-center justify-center active:cursor-grabbing"
        style={{
          transform: `translate(${pan.x}%, ${pan.y}%) scale(${zoom})`,
          transformOrigin: 'center center',
          transition: dragRef.current.active ? 'none' : 'transform 160ms ease-out',
        }}
      >
        <div
          className="relative aspect-[16/9] shrink-0"
          style={{
            width: 'max(100vw, 177.78dvh)',
            height: 'max(100dvh, 56.25vw)',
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
              aria-label={`Live score ${displayScore.battingTeamName} ${displayScore.runs} for ${displayScore.wickets} in ${displayScore.overs} overs. Click for full scorecard.`}
              className="absolute flex cursor-pointer flex-col justify-between overflow-hidden rounded-[2px] border border-slate-700/40 bg-slate-950/90 px-[0.6%] py-[0.35%] text-left text-white shadow-[inset_0_0_10px_rgba(0,0,0,0.9)] transition hover:border-amber-300/70 focus-visible:outline-2 focus-visible:outline-amber-300"
              style={{
                left: `${FIELD_ANCHORS.scoreboard.left}%`,
                top: `${FIELD_ANCHORS.scoreboard.top}%`,
                width: `${FIELD_ANCHORS.scoreboard.width}%`,
                height: `${FIELD_ANCHORS.scoreboard.height}%`,
                containerType: 'inline-size',
              }}
            >
              <div
                className="flex w-full items-center justify-between font-bold uppercase tracking-wider text-emerald-300"
                style={{ fontSize: 'clamp(6px, 7.2cqw, 14px)', lineHeight: 1.1 }}
              >
                <span className="truncate">
                  {displayScore.battingTeamName} INN {displayScore.currentInnings}
                </span>
                <span className="inline-flex shrink-0 items-center gap-[3px] text-slate-100">
                  <span
                    className={`inline-block rounded-full ${statusColor}`}
                    style={{ width: 'clamp(4px, 5cqw, 8px)', height: 'clamp(4px, 5cqw, 8px)' }}
                    aria-hidden="true"
                  />
                  {statusLabel}
                </span>
              </div>

              <div className="flex w-full items-baseline justify-between gap-1">
                <span
                  className="font-mono font-black tabular-nums tracking-tight text-amber-300"
                  style={{ fontSize: 'clamp(11px, 21cqw, 40px)', lineHeight: 1 }}
                >
                  {displayScore.runs}/{displayScore.wickets}
                </span>
                <span
                  className="font-mono font-bold tabular-nums text-slate-200"
                  style={{ fontSize: 'clamp(7px, 11cqw, 20px)', lineHeight: 1 }}
                >
                  ({displayScore.overs})
                </span>
              </div>

              <div
                className="flex w-full items-center justify-between border-t border-slate-800 pt-[2px] font-mono text-slate-300"
                style={{ fontSize: 'clamp(6px, 6.8cqw, 12px)', lineHeight: 1 }}
              >
                <span className="truncate">
                  RR {displayScore.runRate.toFixed(2)}
                  {displayScore.targetRuns !== null ? ` T:${displayScore.targetRuns}` : ''}
                </span>
                {lastBallBadge && (
                  <span className="rounded-[2px] bg-emerald-600 px-[4px] py-[1px] font-bold text-white">
                    {lastBallBadge}
                  </span>
                )}
              </div>
            </button>
          )}

          {/* Subtle clickable Pavilion hotspot (left red-brick pavilion connected to ground) */}
          <button
            type="button"
            aria-label="Open Pavilion: Playing XI and player records"
            onClick={() => onOpenHotspot('pavilion')}
            className="group absolute cursor-pointer rounded-xl border border-transparent bg-transparent transition-colors hover:border-white/75 hover:bg-white/10 focus-visible:border-white focus-visible:bg-white/15"
            style={{
              left: `${FIELD_ANCHORS.pavilion.left}%`,
              top: `${FIELD_ANCHORS.pavilion.top}%`,
              width: `${FIELD_ANCHORS.pavilion.width}%`,
              height: `${FIELD_ANCHORS.pavilion.height}%`,
            }}
          >
            <span className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-950/90 px-2.5 py-1 text-[11px] font-semibold text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              Pavilion · Playing XI
            </span>
          </button>

          {/* Subtle clickable Commentary Box hotspot (upper-right glass box) */}
          <button
            type="button"
            aria-label="Open Commentary Box: Ball-by-ball feed"
            onClick={() => onOpenHotspot('commentary')}
            className="group absolute cursor-pointer rounded-lg border border-transparent bg-transparent transition-colors hover:border-white/75 hover:bg-white/10 focus-visible:border-white focus-visible:bg-white/15"
            style={{
              left: `${FIELD_ANCHORS.commentary.left}%`,
              top: `${FIELD_ANCHORS.commentary.top}%`,
              width: `${FIELD_ANCHORS.commentary.width}%`,
              height: `${FIELD_ANCHORS.commentary.height}%`,
            }}
          >
            <span className="pointer-events-none absolute -bottom-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-950/90 px-2.5 py-1 text-[11px] font-semibold text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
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
              scale={f.y < 59 ? 0.62 : f.y < 66 ? 0.72 : f.y < 76 ? 0.85 : 0.98}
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
            scale={0.66}
            label="Wicketkeeper"
          />

          {/* Striker at far crease facing the bowler (clickable -> batting stats) */}
          <FigureMarker
            x={FIELD_ANCHORS.striker.x}
            y={FIELD_ANCHORS.striker.y}
            jerseyColor={battingJersey}
            helmetColor="#f8fafc"
            bat
            scale={0.78}
            label="Striker · Batting Stats"
            onClick={() => onOpenHotspot('striker')}
          />

          {/* Square-leg Umpire perpendicular to striker's crease (leg side) */}
          <FigureMarker
            x={FIELD_ANCHORS.umpireSquareLeg.x}
            y={FIELD_ANCHORS.umpireSquareLeg.y}
            jerseyColor="#0284c7"
            pantsColor="#1e293b"
            helmetColor="#f8fafc"
            scale={0.74}
            label="Umpire · Scorecard"
            onClick={() => onOpenHotspot('umpire')}
          />

          {/* Non-striker near bowler's end */}
          <FigureMarker
            x={FIELD_ANCHORS.nonStriker.x}
            y={FIELD_ANCHORS.nonStriker.y}
            jerseyColor={battingJersey}
            helmetColor="#f8fafc"
            bat
            scale={0.96}
            label="Non-striker"
          />

          {/* Bowler's-end Umpire behind near stumps (clickable -> full scorecard) */}
          <FigureMarker
            x={FIELD_ANCHORS.umpireBowlerEnd.x}
            y={FIELD_ANCHORS.umpireBowlerEnd.y}
            jerseyColor="#0284c7"
            pantsColor="#1e293b"
            helmetColor="#f8fafc"
            scale={1.0}
            label="Umpire · Full Scorecard"
            onClick={() => onOpenHotspot('umpire')}
          />

          {/* Bowler approaching from behind bowler's end (clickable -> bowling stats) */}
          <FigureMarker
            x={FIELD_ANCHORS.bowler.x}
            y={FIELD_ANCHORS.bowler.y}
            jerseyColor={fieldingJersey}
            scale={1.08}
            label="Bowler · Bowling Stats"
            onClick={() => onOpenHotspot('bowler')}
          />
        </div>
      </div>

      {/* Discreet corner brand & optional match selector */}
      <div className="fixed left-3 top-3 z-20 flex items-center gap-2">
        <span className="rounded-full border border-white/25 bg-slate-950/65 px-3 py-1.5 text-xs font-bold tracking-tight text-white shadow backdrop-blur-md">
          Krikbuzz Live
        </span>
        {match && matches.length > 1 && (
          <select
            aria-label="Select match"
            value={match.id}
            onChange={(e) => onSelectMatch(e.target.value)}
            className="min-h-8 rounded-full border border-white/25 bg-slate-950/65 px-2.5 text-[11px] font-medium text-white backdrop-blur-md"
          >
            {matches.map((m) => (
              <option key={m.id} value={m.id} className="bg-slate-900">
                {m.homeTeam.shortName} v {m.awayTeam.shortName}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Compact mobile score pill (visible only on small screens where the far LED board is tiny) */}
      {match && displayScore && (
        <button
          type="button"
          onClick={() => onOpenHotspot('umpire')}
          className="fixed left-1/2 top-14 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/20 bg-slate-950/82 px-3.5 py-1.5 text-xs font-bold text-white shadow-lg backdrop-blur-md sm:hidden"
        >
          <span className={`h-2 w-2 rounded-full ${statusColor}`} aria-hidden="true" />
          <span className="text-emerald-300">{displayScore.battingTeamName}</span>
          <span className="font-mono tabular-nums text-amber-300">
            {displayScore.runs}/{displayScore.wickets} ({displayScore.overs})
          </span>
          {lastBallBadge && (
            <span className="rounded bg-emerald-600 px-1.5 py-0.5 font-mono text-[10px]">
              {lastBallBadge}
            </span>
          )}
        </button>
      )}

      {/* Zoom controls (top-right corner) */}
      <div className="fixed right-3 top-3 z-20 flex items-center gap-1.5">
        <button
          type="button"
          aria-label="Zoom out stadium"
          onClick={() => adjustZoom(-0.2)}
          className="h-9 w-9 rounded-full border border-white/25 bg-slate-950/65 text-sm font-bold text-white backdrop-blur-md hover:bg-slate-900/90"
        >
          −
        </button>
        <button
          type="button"
          aria-label="Reset stadium view"
          onClick={() => {
            setZoom(1.0);
            setPan({ x: 0, y: 0 });
          }}
          className="h-9 rounded-full border border-white/25 bg-slate-950/65 px-2.5 text-[11px] font-semibold text-white backdrop-blur-md hover:bg-slate-900/90"
        >
          Reset
        </button>
        <button
          type="button"
          aria-label="Zoom in stadium"
          onClick={() => adjustZoom(0.2)}
          className="h-9 w-9 rounded-full border border-white/25 bg-slate-950/65 text-sm font-bold text-white backdrop-blur-md hover:bg-slate-900/90"
        >
          +
        </button>
      </div>

      {children}
    </div>
  );
}
