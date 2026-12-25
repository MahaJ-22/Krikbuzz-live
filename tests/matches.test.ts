import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createTestContext } from './helpers.js';

describe('GET /api/matches', () => {
  it('returns public list of matches including computed overs and runRate', async () => {
    const { app } = createTestContext();
    const res = await request(app).get('/api/matches');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);
    expect(res.body.matches).toHaveLength(1);
    expect(res.body.matches[0]).toMatchObject({
      id: 'demo',
      status: 'live',
      runs: 42,
      wickets: 1,
      legalBalls: 27,
      overs: '4.3',
      runRate: 9.33,
      homeTeam: { shortName: 'MAR' },
      awayTeam: { shortName: 'DEC' },
    });
  });

  it('returns empty list when no matches exist', async () => {
    const { app } = createTestContext([]);
    const res = await request(app).get('/api/matches');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ matches: [] });
  });
});
