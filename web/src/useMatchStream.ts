import { useEffect, useRef, useState } from 'react';
import { buildWsUrl } from './api';
import type {
  BallDto,
  ChatMessageDto,
  MatchScoreSnapshot,
  WsConnectionState,
} from './types';

interface WsServerMessage {
  type: 'ball' | 'commentary' | 'chat' | 'replay_complete';
  seq?: number;
  ballId?: string;
  commentary?: string;
  ball?: BallDto;
  match?: MatchScoreSnapshot;
  message?: ChatMessageDto;
  lastSeq?: number;
}

export interface MatchStreamState {
  connectionState: WsConnectionState;
  balls: BallDto[];
  chatMessages: ChatMessageDto[];
  liveScore: MatchScoreSnapshot | null;
  lastSeq: number;
  retryCount: number;
  streamError: string | null;
}

const MAX_DISPLAY_BALLS = 120;
const MAX_CHAT_MESSAGES = 100;

export function useMatchStream(matchId: string | null): MatchStreamState {
  const [connectionState, setConnectionState] = useState<WsConnectionState>('connecting');
  const [balls, setBalls] = useState<BallDto[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageDto[]>([]);
  const [liveScore, setLiveScore] = useState<MatchScoreSnapshot | null>(null);
  const [lastSeq, setLastSeq] = useState(0);
  const [retryCount, setRetryCount] = useState(0);
  const [streamError, setStreamError] = useState<string | null>(null);

  const lastSeqRef = useRef(0);
  const seenBallSeqsRef = useRef<Set<number>>(new Set());
  const seenChatIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setBalls([]);
    setChatMessages([]);
    setLiveScore(null);
    setLastSeq(0);
    setRetryCount(0);
    setStreamError(null);
    lastSeqRef.current = 0;
    seenBallSeqsRef.current = new Set();
    seenChatIdsRef.current = new Set();

    if (!matchId) {
      setConnectionState('offline');
      return;
    }

    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    function clearReconnect() {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }

    function scheduleReconnect() {
      if (cancelled) return;
      clearReconnect();
      attempt += 1;
      setRetryCount(attempt);
      setConnectionState(navigator.onLine ? 'reconnecting' : 'offline');
      const delay = Math.min(1000 * 2 ** Math.min(attempt - 1, 4), 15_000);
      reconnectTimer = window.setTimeout(connect, delay);
    }

    function connect() {
      if (cancelled) return;
      if (!navigator.onLine) {
        setConnectionState('offline');
        setStreamError('You appear to be offline. Waiting for connection...');
        return;
      }

      setConnectionState(attempt === 0 ? 'connecting' : 'reconnecting');
      const socket = new WebSocket(buildWsUrl(matchId!, lastSeqRef.current));
      ws = socket;

      socket.onopen = () => {
        if (cancelled) {
          socket.close();
          return;
        }
        setStreamError(null);
        setConnectionState('replaying');
      };

      socket.onmessage = (event) => {
        if (cancelled) return;
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as WsServerMessage;
        } catch {
          return;
        }

        if (msg.type === 'ball' && msg.ball && typeof msg.seq === 'number') {
          if (msg.seq > lastSeqRef.current) {
            lastSeqRef.current = msg.seq;
            setLastSeq(msg.seq);
          }
          if (msg.match) {
            setLiveScore(msg.match);
          }
          if (!seenBallSeqsRef.current.has(msg.seq)) {
            seenBallSeqsRef.current.add(msg.seq);
            setBalls((prev) => {
              const next = [...prev, msg.ball!].sort((a, b) => a.seq - b.seq);
              return next.length > MAX_DISPLAY_BALLS ? next.slice(-MAX_DISPLAY_BALLS) : next;
            });
          }
          return;
        }

        if (msg.type === 'commentary' && typeof msg.seq === 'number' && msg.commentary) {
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.seq || (msg.ballId && b.id === msg.ballId)
                ? { ...b, commentary: msg.commentary! }
                : b,
            ),
          );
          return;
        }

        if (msg.type === 'chat' && msg.message) {
          if (!seenChatIdsRef.current.has(msg.message.id)) {
            seenChatIdsRef.current.add(msg.message.id);
            setChatMessages((prev) => {
              const next = [...prev, msg.message!];
              return next.length > MAX_CHAT_MESSAGES ? next.slice(-MAX_CHAT_MESSAGES) : next;
            });
          }
          return;
        }

        if (msg.type === 'replay_complete') {
          attempt = 0;
          setRetryCount(0);
          setConnectionState('live');
          if (typeof msg.lastSeq === 'number' && msg.lastSeq > lastSeqRef.current) {
            lastSeqRef.current = msg.lastSeq;
            setLastSeq(msg.lastSeq);
          }
        }
      };

      socket.onerror = () => {
        if (!cancelled) {
          setStreamError('Live stream interrupted. Attempting to reconnect...');
        }
      };

      socket.onclose = () => {
        if (!cancelled) {
          scheduleReconnect();
        }
      };
    }

    const handleOnline = () => {
      if (!cancelled) {
        clearReconnect();
        connect();
      }
    };
    const handleOffline = () => {
      if (!cancelled) {
        clearReconnect();
        setConnectionState('offline');
        setStreamError('You appear to be offline.');
        ws?.close();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    connect();

    return () => {
      cancelled = true;
      clearReconnect();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      ws?.close();
    };
  }, [matchId]);

  return {
    connectionState,
    balls,
    chatMessages,
    liveScore,
    lastSeq,
    retryCount,
    streamError,
  };
}
