import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { CommentaryUpdateEvent } from './aiMatch.js';
import type { PublicChatMessage } from './chat.js';
import type { BallRepository, MatchRepository } from './repositories.js';
import type { CommitBallEvent, PersistedBallRecord } from './simulator.js';

export interface WsBallPayload {
  type: 'ball';
  seq: number;
  matchId: string;
  ball: {
    id: string;
    matchId: string;
    seq: number;
    loopNumber: number;
    innings: number;
    over: number;
    ballInOver: number;
    legal: boolean;
    runsBat: number;
    extrasType: string;
    extrasRuns: number;
    totalRuns: number;
    wicket: boolean;
    wicketType: string | null;
    dismissedPlayerId: string | null;
    strikerId: string;
    nonStrikerId: string;
    bowlerId: string;
    commentary: string | null;
    timestamp: string;
  };
  match?: {
    id: string;
    status: string;
    currentInnings: number;
    nextSeq: number;
    loopCount: number;
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    targetRuns: number | null;
    battingTeamId: string | null;
    bowlingTeamId: string | null;
    strikerId: string;
    nonStrikerId: string;
    bowlerId: string;
    updatedAt: string;
  };
}

interface BufferedMessage {
  seq?: number;
  raw: string;
}

interface ClientState {
  ws: WebSocket;
  matchId: string;
  mode: 'REPLAYING' | 'LIVE';
  liveBuffer: BufferedMessage[];
  isAlive: boolean;
  closed: boolean;
}

export interface WsHub {
  publishBallCommitted(event: CommitBallEvent): void;
  publishChatMessage(message: PublicChatMessage): void;
  publishCommentaryUpdate(update: CommentaryUpdateEvent): void;
  getClientCount(matchId?: string): number;
  close(): Promise<void>;
}

const REPLAY_BATCH_SIZE = 500;
const MAX_LIVE_BUFFER = 500;
const MAX_BUFFERED_BYTES = 1024 * 1024; // 1 MiB backpressure limit
const HEARTBEAT_INTERVAL_MS = 25_000;

export function serializeBallMessage(
  ball: PersistedBallRecord,
  match?: CommitBallEvent['match'],
): WsBallPayload {
  const payload: WsBallPayload = {
    type: 'ball',
    seq: ball.seq,
    matchId: ball.matchId,
    ball: {
      id: ball.id,
      matchId: ball.matchId,
      seq: ball.seq,
      loopNumber: ball.loopNumber,
      innings: ball.innings,
      over: ball.over,
      ballInOver: ball.ballInOver,
      legal: ball.legal,
      runsBat: ball.runsBat,
      extrasType: ball.extrasType,
      extrasRuns: ball.extrasRuns,
      totalRuns: ball.totalRuns,
      wicket: ball.wicket,
      wicketType: ball.wicketType,
      dismissedPlayerId: ball.dismissedPlayerId,
      strikerId: ball.strikerId,
      nonStrikerId: ball.nonStrikerId,
      bowlerId: ball.bowlerId,
      commentary: ball.commentary,
      timestamp: ball.timestamp.toISOString(),
    },
  };
  if (match) {
    payload.match = {
      ...match,
      updatedAt: match.updatedAt.toISOString(),
    };
  }
  return payload;
}

function parseSinceQuery(raw: string | null): number | null {
  if (raw === null || raw === '') {
    return 0;
  }
  if (!/^\d+$/.test(raw.trim())) {
    return null;
  }
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

export function attachWsHub(params: {
  server: HttpServer;
  matchRepo: MatchRepository;
  ballRepo: BallRepository;
  path?: string;
  heartbeatIntervalMs?: number;
  maxBufferedBytes?: number;
}): WsHub {
  const wsPath = params.path ?? '/ws';
  const maxBufferedBytes = params.maxBufferedBytes ?? MAX_BUFFERED_BYTES;
  const heartbeatIntervalMs = params.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;

  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map<string, Set<ClientState>>();
  const allClients = new Set<ClientState>();

  function removeClient(client: ClientState) {
    if (client.closed) {
      return;
    }
    client.closed = true;
    allClients.delete(client);
    const room = rooms.get(client.matchId);
    if (room) {
      room.delete(client);
      if (room.size === 0) {
        rooms.delete(client.matchId);
      }
    }
    client.liveBuffer.length = 0;
  }

  function safeSend(client: ClientState, raw: string): boolean {
    if (client.closed || client.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (client.ws.bufferedAmount > maxBufferedBytes) {
      // Backpressure guard: terminate excessively slow consumer so it cannot OOM the server.
      removeClient(client);
      client.ws.terminate();
      return false;
    }
    try {
      client.ws.send(raw);
      return true;
    } catch {
      removeClient(client);
      client.ws.terminate();
      return false;
    }
  }

  function closeWithReason(ws: WebSocket, code: number, reason: string) {
    try {
      ws.close(code, reason);
    } catch {
      ws.terminate();
    }
  }

  function broadcastMessage(matchId: string, msg: BufferedMessage) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) {
      return;
    }
    for (const client of Array.from(room)) {
      if (client.closed) {
        removeClient(client);
        continue;
      }
      if (client.mode === 'REPLAYING') {
        if (client.liveBuffer.length >= MAX_LIVE_BUFFER) {
          removeClient(client);
          closeWithReason(client.ws, 1013, 'Replay buffer overflow; reconnect with last seq.');
          continue;
        }
        client.liveBuffer.push(msg);
      } else {
        safeSend(client, msg.raw);
      }
    }
  }

  const handleUpgrade = (req: import('node:http').IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    if (url.pathname !== wsPath) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };

  params.server.on('upgrade', handleUpgrade);

  wss.on('connection', async (ws, req) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      closeWithReason(ws, 1008, 'Invalid URL');
      return;
    }

    const matchId = url.searchParams.get('matchId')?.trim() ?? '';
    if (!matchId) {
      closeWithReason(ws, 1008, 'Query parameter matchId is required');
      return;
    }

    const since = parseSinceQuery(url.searchParams.get('since'));
    if (since === null) {
      closeWithReason(ws, 1008, 'Query parameter since must be a non-negative integer');
      return;
    }

    const client: ClientState = {
      ws,
      matchId,
      mode: 'REPLAYING',
      liveBuffer: [],
      isAlive: true,
      closed: false,
    };

    ws.on('pong', () => {
      client.isAlive = true;
    });
    ws.on('close', () => removeClient(client));
    ws.on('error', () => removeClient(client));

    // Register in REPLAYING mode BEFORE querying DB so zero live balls can slip through.
    let room = rooms.get(matchId);
    if (!room) {
      room = new Set();
      rooms.set(matchId, room);
    }
    room.add(client);
    allClients.add(client);

    try {
      const match = await params.matchRepo.findMatchById(matchId);
      if (client.closed) {
        return;
      }
      if (!match) {
        removeClient(client);
        closeWithReason(ws, 1008, 'Match not found');
        return;
      }

      // Paginated ordered replay from strictly seq > since.
      let lastSentSeq = since;
      while (!client.closed) {
        const batch = await params.ballRepo.findBallsSince(matchId, lastSentSeq, REPLAY_BATCH_SIZE);
        if (client.closed) {
          return;
        }
        for (const ball of batch) {
          if (ball.seq <= lastSentSeq) {
            continue;
          }
          const raw = JSON.stringify(serializeBallMessage(ball));
          if (!safeSend(client, raw)) {
            return;
          }
          lastSentSeq = ball.seq;
        }
        if (batch.length < REPLAY_BATCH_SIZE) {
          break;
        }
      }

      if (client.closed) {
        return;
      }

      // Drain buffered live messages synchronously before flipping to LIVE (race-free cutover).
      const buffered = client.liveBuffer;
      client.liveBuffer = [];
      for (const item of buffered) {
        if (item.seq !== undefined) {
          if (item.seq <= lastSentSeq) {
            continue;
          }
          if (!safeSend(client, item.raw)) {
            return;
          }
          lastSentSeq = item.seq;
        } else if (!safeSend(client, item.raw)) {
          return;
        }
      }

      client.mode = 'LIVE';
      safeSend(
        client,
        JSON.stringify({ type: 'replay_complete', matchId, lastSeq: lastSentSeq }),
      );
    } catch (err) {
      console.error(
        'WS replay error:',
        err instanceof Error ? err.message : 'Unknown error',
      );
      removeClient(client);
      closeWithReason(ws, 1011, 'Replay failed');
    }
  });

  const heartbeat = setInterval(() => {
    for (const client of Array.from(allClients)) {
      if (!client.isAlive) {
        removeClient(client);
        client.ws.terminate();
        continue;
      }
      client.isAlive = false;
      try {
        client.ws.ping();
      } catch {
        removeClient(client);
        client.ws.terminate();
      }
    }
  }, heartbeatIntervalMs);
  heartbeat.unref?.();

  return {
    publishBallCommitted(event) {
      const payload = serializeBallMessage(event.ball, event.match);
      const raw = JSON.stringify(payload);
      broadcastMessage(event.ball.matchId, { seq: event.ball.seq, raw });
    },
    publishChatMessage(message) {
      const raw = JSON.stringify({
        type: 'chat',
        matchId: message.matchId,
        message: {
          id: message.id,
          matchId: message.matchId,
          userId: message.userId,
          userName: message.userName,
          text: message.text,
          moderationStatus: message.moderationStatus,
          createdAt: message.createdAt.toISOString(),
        },
      });
      broadcastMessage(message.matchId, { raw });
    },
    publishCommentaryUpdate(update) {
      const raw = JSON.stringify({
        type: 'commentary',
        matchId: update.matchId,
        ballId: update.ballId,
        seq: update.seq,
        commentary: update.commentary,
      });
      broadcastMessage(update.matchId, { raw });
    },
    getClientCount(matchId) {
      if (matchId) {
        return rooms.get(matchId)?.size ?? 0;
      }
      return allClients.size;
    },
    async close() {
      clearInterval(heartbeat);
      params.server.off('upgrade', handleUpgrade);
      for (const client of Array.from(allClients)) {
        removeClient(client);
        try {
          client.ws.close(1001, 'Server shutting down');
        } catch {
          client.ws.terminate();
        }
      }
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    },
  };
}
