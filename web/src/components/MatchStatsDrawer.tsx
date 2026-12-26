import { getPlayerName, KNOWN_PLAYERS, type BatterStats, type BowlerStats } from '../stats';
import type { MatchSummary } from '../types';

export type StatsDrawerMode = 'striker' | 'bowler' | 'scorecard' | 'pavilion';

interface MatchStatsDrawerProps {
  mode: StatsDrawerMode;
  match: MatchSummary;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  innings: number;
  score: { runs: number; wickets: number; overs: string; runRate: number };
  batters: BatterStats[];
  bowlers: BowlerStats[];
  extras: { total: number; wides: number; noBalls: number; byes: number; legByes: number };
}

export function MatchStatsDrawer({
  mode,
  match,
  strikerId,
  nonStrikerId,
  bowlerId,
  innings,
  score,
  batters,
  bowlers,
  extras,
}: MatchStatsDrawerProps) {
  const striker = batters.find((b) => b.playerId === strikerId) ?? {
    playerId: strikerId,
    name: getPlayerName(strikerId),
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    strikeRate: 0,
    out: false,
    dismissal: null,
  };
  const nonStriker = batters.find((b) => b.playerId === nonStrikerId);
  const bowler = bowlers.find((b) => b.playerId === bowlerId) ?? {
    playerId: bowlerId,
    name: getPlayerName(bowlerId),
    legalBalls: 0,
    overs: '0.0',
    runsConceded: 0,
    wickets: 0,
    wides: 0,
    noBalls: 0,
    economy: 0,
  };

  if (mode === 'striker') {
    return (
      <section aria-label="Striker batting statistics" className="space-y-4">
        <div className="rounded-2xl border border-emerald-800/50 bg-slate-950/80 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">On strike</p>
          <h3 className="mt-1 text-xl font-bold text-white">{striker.name}</h3>
          <div className="mt-4 grid grid-cols-4 gap-2 text-center">
            <div className="rounded-xl bg-slate-900 p-2.5">
              <p className="text-[11px] text-slate-400">Runs</p>
              <p className="text-lg font-bold tabular-nums text-white">{striker.runs}</p>
            </div>
            <div className="rounded-xl bg-slate-900 p-2.5">
              <p className="text-[11px] text-slate-400">Balls</p>
              <p className="text-lg font-bold tabular-nums text-white">{striker.balls}</p>
            </div>
            <div className="rounded-xl bg-slate-900 p-2.5">
              <p className="text-[11px] text-slate-400">4s / 6s</p>
              <p className="text-lg font-bold tabular-nums text-emerald-300">
                {striker.fours}/{striker.sixes}
              </p>
            </div>
            <div className="rounded-xl bg-slate-900 p-2.5">
              <p className="text-[11px] text-slate-400">SR</p>
              <p className="text-lg font-bold tabular-nums text-white">{striker.strikeRate}</p>
            </div>
          </div>
        </div>
        {nonStriker && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-sm">
            <span className="text-xs uppercase text-slate-400">Non-striker · </span>
            <span className="font-semibold text-white">{nonStriker.name}</span>
            <span className="ml-2 tabular-nums text-slate-300">
              {nonStriker.runs} ({nonStriker.balls})
            </span>
          </div>
        )}
      </section>
    );
  }

  if (mode === 'bowler') {
    return (
      <section aria-label="Current bowler statistics" className="space-y-4">
        <div className="rounded-2xl border border-sky-800/50 bg-slate-950/80 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-sky-400">Bowling now</p>
          <h3 className="mt-1 text-xl font-bold text-white">{bowler.name}</h3>
          <div className="mt-4 grid grid-cols-4 gap-2 text-center">
            <div className="rounded-xl bg-slate-900 p-2.5">
              <p className="text-[11px] text-slate-400">Overs</p>
              <p className="text-lg font-bold tabular-nums text-white">{bowler.overs}</p>
            </div>
            <div className="rounded-xl bg-slate-900 p-2.5">
              <p className="text-[11px] text-slate-400">Runs</p>
              <p className="text-lg font-bold tabular-nums text-white">{bowler.runsConceded}</p>
            </div>
            <div className="rounded-xl bg-slate-900 p-2.5">
              <p className="text-[11px] text-slate-400">Wkts</p>
              <p className="text-lg font-bold tabular-nums text-rose-400">{bowler.wickets}</p>
            </div>
            <div className="rounded-xl bg-slate-900 p-2.5">
              <p className="text-[11px] text-slate-400">Econ</p>
              <p className="text-lg font-bold tabular-nums text-white">{bowler.economy}</p>
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-400">
            Wides: {bowler.wides} · No-balls: {bowler.noBalls}
          </p>
        </div>
      </section>
    );
  }

  if (mode === 'pavilion') {
    const homeXI = Object.values(KNOWN_PLAYERS).filter((p) => p.teamId === match.homeTeam.id);
    const awayXI = Object.values(KNOWN_PLAYERS).filter((p) => p.teamId === match.awayTeam.id);
    return (
      <section aria-label="Pavilion playing XI" className="space-y-4">
        {[
          { team: match.homeTeam, players: homeXI },
          { team: match.awayTeam, players: awayXI },
        ].map(({ team, players }) => (
          <div key={team.id} className="rounded-2xl border border-slate-800 bg-slate-950/75 p-4">
            <div className="mb-3 flex items-center gap-2">
              <span
                className="h-3.5 w-3.5 rounded-full"
                style={{ backgroundColor: team.primaryColor }}
                aria-hidden="true"
              />
              <h3 className="text-sm font-bold text-white">{team.name} — Playing XI</h3>
            </div>
            <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {players.map((p, idx) => {
                const liveBat = batters.find((b) => b.playerId === p.id);
                const liveBowl = bowlers.find((b) => b.playerId === p.id);
                return (
                  <li
                    key={p.id}
                    className="flex items-center justify-between rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-xs"
                  >
                    <span className="text-slate-100">
                      <span className="mr-1.5 text-slate-500">{idx + 1}.</span>
                      {p.name}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {liveBat
                        ? `${liveBat.runs}(${liveBat.balls})`
                        : liveBowl
                          ? `${liveBowl.wickets}/${liveBowl.runsConceded}`
                          : p.role.replace('_', ' ')}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>
    );
  }

  return (
    <section aria-label="Full scorecard" className="space-y-4">
      <div className="flex items-baseline justify-between rounded-2xl border border-slate-800 bg-slate-950/80 p-3">
        <div>
          <p className="text-xs uppercase text-emerald-400">Innings {innings}</p>
          <p className="text-2xl font-extrabold tabular-nums text-white">
            {score.runs}/{score.wickets}{' '}
            <span className="text-base font-medium text-slate-300">({score.overs})</span>
          </p>
        </div>
        <div className="text-right text-xs text-slate-300">
          <p>CRR: {score.runRate.toFixed(2)}</p>
          <p className="text-slate-400">
            Extras: {extras.total} (wd {extras.wides}, nb {extras.noBalls}, b {extras.byes}, lb {extras.legByes})
          </p>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-950/70">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="px-3 py-2 font-medium">Batter</th>
              <th className="px-2 py-2 text-right font-medium">R</th>
              <th className="px-2 py-2 text-right font-medium">B</th>
              <th className="px-2 py-2 text-right font-medium">4s</th>
              <th className="px-2 py-2 text-right font-medium">6s</th>
              <th className="px-3 py-2 text-right font-medium">SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70 text-slate-200">
            {batters.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-center text-slate-400">
                  Stats populate live as deliveries arrive in this browser session.
                </td>
              </tr>
            ) : (
              batters.map((b) => (
                <tr key={b.playerId}>
                  <td className="px-3 py-2">
                    <span className="font-medium text-white">
                      {b.name}
                      {b.playerId === strikerId && !b.out ? '*' : ''}
                    </span>
                    {b.out && b.dismissal && (
                      <span className="block text-[10px] text-rose-300">{b.dismissal}</span>
                    )}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums font-semibold">{b.runs}</td>
                  <td className="px-2 py-2 text-right tabular-nums text-slate-400">{b.balls}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{b.fours}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{b.sixes}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{b.strikeRate}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-950/70">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="px-3 py-2 font-medium">Bowler</th>
              <th className="px-2 py-2 text-right font-medium">O</th>
              <th className="px-2 py-2 text-right font-medium">R</th>
              <th className="px-2 py-2 text-right font-medium">W</th>
              <th className="px-3 py-2 text-right font-medium">Econ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70 text-slate-200">
            {bowlers.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-4 text-center text-slate-400">
                  No overs recorded yet.
                </td>
              </tr>
            ) : (
              bowlers.map((b) => (
                <tr key={b.playerId}>
                  <td className="px-3 py-2 font-medium text-white">
                    {b.name}
                    {b.playerId === bowlerId ? '*' : ''}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{b.overs}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{b.runsConceded}</td>
                  <td className="px-2 py-2 text-right tabular-nums font-semibold text-rose-300">
                    {b.wickets}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{b.economy}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
