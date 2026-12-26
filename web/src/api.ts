import type {
  BallDto,
  ChatMessageDto,
  LeaderboardEntry,
  MatchSummary,
  PredictionBucket,
  PredictionDto,
  PublicUser,
} from './types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function requestJson<T>(
  path: string,
  options?: { method?: string; body?: unknown; token?: string | null },
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: options?.method ?? 'GET',
      headers,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Network error: unable to reach Krikbuzz Live server.');
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errMsg =
      typeof data === 'object' &&
      data !== null &&
      'error' in data &&
      typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed with status ${res.status}.`;
    throw new ApiError(res.status, errMsg);
  }

  return data as T;
}

export function buildWsUrl(matchId: string, sinceSeq: number): string {
  const explicit = (import.meta.env.VITE_WS_URL as string | undefined)?.replace(/\/$/, '');
  const params = new URLSearchParams({ matchId, since: String(Math.max(0, sinceSeq)) });
  if (explicit) {
    return `${explicit}/ws?${params.toString()}`;
  }
  const apiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '');
  if (apiBase) {
    const wsBase = apiBase.replace(/^http/, 'ws');
    return `${wsBase}/ws?${params.toString()}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?${params.toString()}`;
}

export const api = {
  signup(body: { email: string; password: string; name: string }) {
    return requestJson<{ token: string; user: PublicUser }>('/api/auth/signup', {
      method: 'POST',
      body,
    });
  },
  login(body: { email: string; password: string }) {
    return requestJson<{ token: string; user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body,
    });
  },
  listMatches() {
    return requestJson<{ matches: MatchSummary[] }>('/api/matches');
  },
  getBallsSince(matchId: string, sinceSeq: number) {
    const q = new URLSearchParams({ since: String(Math.max(0, sinceSeq)) });
    return requestJson<{ balls: BallDto[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?${q.toString()}`,
    );
  },
  submitPrediction(
    matchId: string,
    body: { innings: number; over: number; bucket: PredictionBucket },
    token: string,
  ) {
    return requestJson<{ prediction: PredictionDto }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body, token },
    );
  },
  getLeaderboard(matchId: string) {
    return requestJson<{ matchId: string; leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    );
  },
  postChat(matchId: string, text: string, token: string) {
    return requestJson<{ message: ChatMessageDto }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: { text }, token },
    );
  },
  askMatch(matchId: string, question: string, token: string) {
    return requestJson<{ answer: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      { method: 'POST', body: { question }, token },
    );
  },
};
