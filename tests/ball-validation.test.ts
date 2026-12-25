import { describe, expect, it } from 'vitest';
import {
  InvalidDeliveryParticipantsError,
  validateDeliveryParticipants,
  type MatchRosterPlayer,
  type MatchTeamsContext,
} from '../src/lib/ballValidation.js';

const DEMO_MATCH: MatchTeamsContext = {
  id: 'demo',
  homeTeamId: 'team-mar',
  awayTeamId: 'team-dec',
  battingTeamId: 'team-mar',
  bowlingTeamId: 'team-dec',
};

const ROSTER: MatchRosterPlayer[] = [
  { matchId: 'demo', playerId: 'mar-01', teamId: 'team-mar', playingXI: true },
  { matchId: 'demo', playerId: 'mar-02', teamId: 'team-mar', playingXI: true },
  { matchId: 'demo', playerId: 'mar-12', teamId: 'team-mar', playingXI: false },
  { matchId: 'demo', playerId: 'dec-01', teamId: 'team-dec', playingXI: true },
  { matchId: 'demo', playerId: 'dec-02', teamId: 'team-dec', playingXI: true },
  { matchId: 'other-match', playerId: 'ext-01', teamId: 'team-mar', playingXI: true },
];

describe('Delivery team and player match-membership validation', () => {
  it('accepts valid delivery with batting striker/non-striker and bowling-side bowler', () => {
    expect(() =>
      validateDeliveryParticipants(DEMO_MATCH, ROSTER, {
        matchId: 'demo',
        strikerId: 'mar-01',
        nonStrikerId: 'mar-02',
        bowlerId: 'dec-01',
        wicket: false,
      }),
    ).not.toThrow();
  });

  it('accepts valid wicket when dismissedPlayerId is striker or non-striker', () => {
    expect(() =>
      validateDeliveryParticipants(DEMO_MATCH, ROSTER, {
        matchId: 'demo',
        strikerId: 'mar-01',
        nonStrikerId: 'mar-02',
        bowlerId: 'dec-01',
        wicket: true,
        dismissedPlayerId: 'mar-02',
      }),
    ).not.toThrow();
  });

  it('rejects players who do not belong to the match', () => {
    expect(() =>
      validateDeliveryParticipants(DEMO_MATCH, ROSTER, {
        matchId: 'demo',
        strikerId: 'ext-01',
        nonStrikerId: 'mar-02',
        bowlerId: 'dec-01',
        wicket: false,
      }),
    ).toThrow(InvalidDeliveryParticipantsError);
  });

  it('rejects players not in the playing XI', () => {
    expect(() =>
      validateDeliveryParticipants(DEMO_MATCH, ROSTER, {
        matchId: 'demo',
        strikerId: 'mar-12',
        nonStrikerId: 'mar-02',
        bowlerId: 'dec-01',
        wicket: false,
      }),
    ).toThrow(/playing XI/i);
  });

  it('rejects striker/non-striker from bowling team and bowler from batting team', () => {
    expect(() =>
      validateDeliveryParticipants(DEMO_MATCH, ROSTER, {
        matchId: 'demo',
        strikerId: 'dec-02',
        nonStrikerId: 'mar-02',
        bowlerId: 'dec-01',
        wicket: false,
      }),
    ).toThrow(/expected team-mar/i);

    expect(() =>
      validateDeliveryParticipants(DEMO_MATCH, ROSTER, {
        matchId: 'demo',
        strikerId: 'mar-01',
        nonStrikerId: 'mar-02',
        bowlerId: 'mar-02',
        wicket: false,
      }),
    ).toThrow(/expected team-dec/i);
  });

  it('rejects invalid match batting/bowling team setup', () => {
    expect(() =>
      validateDeliveryParticipants(
        { ...DEMO_MATCH, battingTeamId: null },
        ROSTER,
        {
          matchId: 'demo',
          strikerId: 'mar-01',
          nonStrikerId: 'mar-02',
          bowlerId: 'dec-01',
          wicket: false,
        },
      ),
    ).toThrow(/battingTeamId and bowlingTeamId/i);

    expect(() =>
      validateDeliveryParticipants(
        { ...DEMO_MATCH, bowlingTeamId: 'team-mar' },
        ROSTER,
        {
          matchId: 'demo',
          strikerId: 'mar-01',
          nonStrikerId: 'mar-02',
          bowlerId: 'dec-01',
          wicket: false,
        },
      ),
    ).toThrow(/different teams/i);

    expect(() =>
      validateDeliveryParticipants(
        { ...DEMO_MATCH, bowlingTeamId: 'team-outsider' },
        ROSTER,
        {
          matchId: 'demo',
          strikerId: 'mar-01',
          nonStrikerId: 'mar-02',
          bowlerId: 'dec-01',
          wicket: false,
        },
      ),
    ).toThrow(/homeTeamId or awayTeamId/i);
  });

  it('rejects duplicate batters and inconsistent wicket/dismissedPlayerId fields', () => {
    expect(() =>
      validateDeliveryParticipants(DEMO_MATCH, ROSTER, {
        matchId: 'demo',
        strikerId: 'mar-01',
        nonStrikerId: 'mar-01',
        bowlerId: 'dec-01',
        wicket: false,
      }),
    ).toThrow(/different players/i);

    expect(() =>
      validateDeliveryParticipants(DEMO_MATCH, ROSTER, {
        matchId: 'demo',
        strikerId: 'mar-01',
        nonStrikerId: 'mar-02',
        bowlerId: 'dec-01',
        wicket: true,
      }),
    ).toThrow(/required when wicket is true/i);

    expect(() =>
      validateDeliveryParticipants(DEMO_MATCH, ROSTER, {
        matchId: 'demo',
        strikerId: 'mar-01',
        nonStrikerId: 'mar-02',
        bowlerId: 'dec-01',
        wicket: true,
        dismissedPlayerId: 'dec-01',
      }),
    ).toThrow(/expected team-mar/i);

    expect(() =>
      validateDeliveryParticipants(DEMO_MATCH, ROSTER, {
        matchId: 'demo',
        strikerId: 'mar-01',
        nonStrikerId: 'mar-02',
        bowlerId: 'dec-01',
        wicket: false,
        dismissedPlayerId: 'mar-01',
      }),
    ).toThrow(/omitted when wicket is false/i);
  });
});
