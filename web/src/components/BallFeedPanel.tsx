import type { BallDto } from '../types';

function formatBallBadge(ball: BallDto): { label: string; tone: string } {
  if (ball.wicket) {
    return { label: 'W', tone: 'bg-rose-600 text-white' };
  }
  if (ball.extrasType === 'wide') {
    return { label: `${ball.extrasRuns}wd`, tone: 'bg-amber-600 text-white' };
  }
  if (ball.extrasType === 'no_ball') {
    return { label: `${ball.totalRuns}nb`, tone: 'bg-amber-600 text-white' };
  }
  if (ball.extrasType === 'bye' || ball.extrasType === 'leg_bye') {
    return { label: `${ball.extrasRuns}${ball.extrasType === 'bye' ? 'b' : 'lb'}`, tone: 'bg-sky-700 text-white' };
  }
  if (ball.runsBat === 6) {
    return { label: '6', tone: 'bg-emerald-600 text-white' };
  }
  if (ball.runsBat === 4) {
    return { label: '4', tone: 'bg-teal-600 text-white' };
  }
  return { label: String(ball.totalRuns), tone: 'bg-slate-700 text-slate-100' };
}

export function BallFeedPanel({ balls, loading }: { balls: BallDto[]; loading: boolean }) {
  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <section aria-label="Ball-by-ball commentary feed" className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
          Commentary Box · Ball Feed
        </h2>
        <span className="text-xs text-slate-400">{balls.length} deliveries</span>
      </div>

      {loading && balls.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">Loading match deliveries...</p>
      ) : ordered.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">
          Waiting for the first delivery to be bowled...
        </p>
      ) : (
        <ul className="panel-scroll max-h-96 space-y-2 overflow-y-auto pr-1">
          {ordered.map((ball) => {
            const badge = formatBallBadge(ball);
            return (
              <li
                key={ball.seq}
                className="flex items-start gap-3 rounded-xl border border-slate-800/80 bg-slate-950/70 p-3"
              >
                <span
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold ${badge.tone}`}
                  aria-label={`Ball outcome ${badge.label}`}
                >
                  {badge.label}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span className="font-semibold text-slate-200">
                      Inn {ball.innings} · {ball.over}.{ball.ballInOver}
                    </span>
                    <span>seq #{ball.seq}</span>
                    {ball.extrasType !== 'none' && (
                      <span className="rounded bg-amber-950 px-1.5 py-0.5 text-amber-300">
                        {ball.extrasType.replace('_', ' ')}
                      </span>
                    )}
                    {ball.wicket && (
                      <span className="rounded bg-rose-950 px-1.5 py-0.5 text-rose-300">
                        wicket{ball.wicketType ? ` (${ball.wicketType})` : ''}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-slate-200">
                    {ball.commentary ?? 'Commentary generating...'}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
