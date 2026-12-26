import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import type { BallRepository } from '../src/lib/repositories.js';
import type { CommitBallEvent, PersistedBallRecord } from '../src/lib/simulator.js';
import { attachWsHub, type WsHub } from '../src/lib/wsHub.js';
import { createInMemoryMatchRepo, createSampleDemoMatch } from './helpers.js';

function makeBall(matchId: string, seq: number): PersistedBallRecord {
  return {
    id: `${matchId}-ball-${seq}`,
    matchId,
    seq,
    loopNumber: 0,
    innings: 1,
    over: Math.floor((seq - 1) / 6) + 1,
    ballInOver: ((seq - 1) % 6) + 1,
    legal: true,
    runsBat: seq % 2 === 0 ? 4 : 1,
    extrasType: 'none',
    extrasRuns: 0,
    totalRuns: seq % 2 === 0 ? 4 : 1,
    wicket: false,
    wicketType: null,
    dismissedPlayerId: null,
    strikerId: 'mar-01',
    nonStrikerId: 'mar-02',
    bowlerId: 'dec-11',
    commentary: null,
    timestamp: new Date(),
  };
}

function makeCommitEvent(ball: PersistedBallRecord): CommitBallEvent {
  return {
    ball,
    match: {
      id: ball.matchId,
      status: 'live',
      currentInnings: 1,
      nextSeq: ball.seq + 1,
      loopCount: 0,
      runs: ball.seq * 2,
      wickets: 0,
      legalBalls: ball.seq,
      overs: `${Math.floor(ball.seq / 6)}.${ball.seq % 6}`,
      runRate: 12,
      targetRuns: null,
      battingTeamId: 'team-mar',
      bowlingTeamId: 'team-dec',
      strikerId: 'mar-01',
      nonStrikerId: 'mar-02',
      bowlerId: 'dec-11',
      updatedAt: new Date(),
    },
    overCompleted: ball.ballInOver === 6,
    completedOverRuns: null,
    inningsCompleted: false,
    matchCompleted: false,
    isFirstBallOfOver: ball.ballInOver === 1,
  };
}

async function startTestServer(ballRepo: BallRepository) {
  const server = http.createServer();
  const matchRepo = createInMemoryMatchRepo([createSampleDemoMatch()]);
  const hub = attachWsHub({ server, matchRepo, ballRepo, path: '/ws', heartbeatIntervalMs: 60_000 });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return { server, hub, url: `ws://127.0.0.1:${port}/ws` };
}

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() }));
  });
}

function collectMessages(ws: WebSocket, count: number): Promise<Array<{ type: string; seq?: number }>> {
  return new Promise((resolve, reject) => {
    const out: Array<{ type: string; seq?: number }> = [];
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${count} messages (got ${out.length})`)), 4000);
    ws.on('message', (data) => {
      out.push(JSON.parse(data.toString()));
      if (out.length >= count) {
        clearTimeout(timer);
        resolve(out);
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe('WebSocket /ws fan-out and replay', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  function registerCleanup(server: http.Server, hub: WsHub) {
    cleanups.push(async () => {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
  }

  it('rejects missing matchId, unknown match, and invalid since with close code 1008', async () => {
    const ballRepo: BallRepository = { async findBallsSince() { return []; } };
    const { server, hub, url } = await startTestServer(ballRepo);
    registerCleanup(server, hub);

    const c1 = new WebSocket(`${url}?since=0`);
    expect((await waitForClose(c1)).code).toBe(1008);

    const c2 = new WebSocket(`${url}?matchId=unknown&since=0`);
    expect((await waitForClose(c2)).code).toBe(1008);

    const c3 = new WebSocket(`${url}?matchId=demo&since=-3`);
    expect((await waitForClose(c3)).code).toBe(1008);

    const c4 = new WebSocket(`${url}?matchId=demo&since=abc`);
    expect((await waitForClose(c4)).code).toBe(1008);
  });

  it('replays missed balls in ascending order and achieves race-free replay-to-live cutover', async () => {
    const dbBalls = [makeBall('demo', 1), makeBall('demo', 2), makeBall('demo', 3)];
    let releaseReplay!: () => void;
    const replayGate = new Promise<void>((resolve) => {
      releaseReplay = resolve;
    });

    const ballRepo: BallRepository = {
      async findBallsSince(matchId, sinceSeq) {
        await replayGate;
        return dbBalls.filter((b) => b.matchId === matchId && b.seq > sinceSeq);
      },
    };

    const { server, hub, url } = await startTestServer(ballRepo);
    registerCleanup(server, hub);

    const ws = new WebSocket(`${url}?matchId=demo&since=1`);
    // Wait until WS connection reaches server and pauses inside DB replay query.
    const msgsPromise = collectMessages(ws, 5); // balls 2, 3 (DB), 4 (live buffered), replay_complete, 5 (live)
    await new Promise((resolve) => setTimeout(resolve, 60));

    // Emit duplicate ball 3 AND new ball 4 WHILE client is still replaying from DB.
    const b3 = dbBalls[2]!;
    const b4 = makeBall('demo', 4);
    dbBalls.push(b4);
    hub.publishBallCommitted(makeCommitEvent(b3)); // duplicate of DB row
    hub.publishBallCommitted(makeCommitEvent(b4)); // must be buffered & emitted after DB rows

    releaseReplay();

    // Wait briefly so replay completes and transitions to LIVE, then publish ball 5.
    await new Promise((resolve) => setTimeout(resolve, 60));
    const b5 = makeBall('demo', 5);
    dbBalls.push(b5);
    hub.publishBallCommitted(makeCommitEvent(b5));

    const msgs = await msgsPromise;
    const ballSeqs = msgs.filter((m) => m.type === 'ball').map((m) => m.seq);
    expect(ballSeqs).toEqual([2, 3, 4, 5]);
    expect(msgs.some((m) => m.type === 'replay_complete')).toBe(true);
    ws.close();
  });

  it('broadcasts to 50 simultaneous clients within 1 second with no gaps or duplicates', async () => {
    const ballRepo: BallRepository = { async findBallsSince() { return []; } };
    const { server, hub, url } = await startTestServer(ballRepo);
    registerCleanup(server, hub);

    const CLIENT_COUNT = 50;
    const BALL_COUNT = 5;
    const sockets: WebSocket[] = [];
    const received: number[][] = Array.from({ length: CLIENT_COUNT }, () => []);
    const latencies: number[] = [];

    const openPromises = Array.from({ length: CLIENT_COUNT }, (_, idx) => {
      const ws = new WebSocket(`${url}?matchId=demo&since=0`);
      sockets.push(ws);
      return new Promise<void>((resolve, reject) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(data.toString()) as { type: string; seq?: number; sentAt?: number };
          if (msg.type === 'replay_complete') {
            resolve();
          } else if (msg.type === 'ball' && typeof msg.seq === 'number') {
            received[idx]!.push(msg.seq);
          }
        });
        ws.on('error', reject);
      });
    });

    await Promise.all(openPromises);
    expect(hub.getClientCount('demo')).toBe(CLIENT_COUNT);

    // Abruptly disconnect one client to verify remaining 49 continue unaffected.
    sockets[0]!.terminate();
    await new Promise((resolve) => setTimeout(resolve, 40));

    const donePromises = sockets.slice(1).map(
      (ws, i) =>
        new Promise<void>((resolve, reject) => {
          const idx = i + 1;
          const timer = setTimeout(() => reject(new Error(`Client ${idx} missed balls`)), 3000);
          const check = () => {
            if (received[idx]!.length >= BALL_COUNT) {
              clearTimeout(timer);
              resolve();
            }
          };
          ws.on('message', check);
          check();
        }),
    );

    const startMs = Date.now();
    for (let seq = 1; seq <= BALL_COUNT; seq += 1) {
      hub.publishBallCommitted(makeCommitEvent(makeBall('demo', seq)));
    }
    await Promise.all(donePromises);
    latencies.push(Date.now() - startMs);

    expect(latencies[0]!).toBeLessThanOrEqual(1000);
    for (let idx = 1; idx < CLIENT_COUNT; idx += 1) {
      expect(received[idx]).toEqual([1, 2, 3, 4, 5]);
    }
    expect(hub.getClientCount('demo')).toBe(CLIENT_COUNT - 1);

    for (const ws of sockets.slice(1)) {
      ws.close();
    }
  });
});
