export interface MatchRosterPlayer {
  matchId: string;
  playerId: string;
  teamId: string;
  playingXI: boolean;
}

export interface MatchTeamsContext {
  id: string;
  homeTeamId: string;
  awayTeamId: string;
  battingTeamId: string | null;
  bowlingTeamId: string | null;
}

export interface DeliveryParticipantInput {
  matchId: string;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  wicket: boolean;
  dismissedPlayerId?: string | null;
}

export class InvalidDeliveryParticipantsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidDeliveryParticipantsError';
  }
}

/**
 * Validates match team assignments and player roster membership before recording a delivery.
 * Complements the composite database foreign keys Ball(matchId, *Id) -> MatchPlayer(matchId, playerId)
 * by also enforcing playing XI status, batting/bowling team sides, and distinct batter positions.
 */
export function validateDeliveryParticipants(
  match: MatchTeamsContext,
  roster: readonly MatchRosterPlayer[],
  delivery: DeliveryParticipantInput,
): void {
  if (delivery.matchId !== match.id) {
    throw new InvalidDeliveryParticipantsError(
      `Delivery matchId (${delivery.matchId}) does not match target match (${match.id}).`,
    );
  }

  if (!match.battingTeamId || !match.bowlingTeamId) {
    throw new InvalidDeliveryParticipantsError(
      'Both battingTeamId and bowlingTeamId must be set before recording deliveries.',
    );
  }

  if (match.battingTeamId === match.bowlingTeamId) {
    throw new InvalidDeliveryParticipantsError(
      'battingTeamId and bowlingTeamId must be different teams.',
    );
  }

  const validMatchTeams = new Set([match.homeTeamId, match.awayTeamId]);
  if (
    !validMatchTeams.has(match.battingTeamId) ||
    !validMatchTeams.has(match.bowlingTeamId)
  ) {
    throw new InvalidDeliveryParticipantsError(
      'battingTeamId and bowlingTeamId must belong to this match (homeTeamId or awayTeamId).',
    );
  }

  if (delivery.strikerId === delivery.nonStrikerId) {
    throw new InvalidDeliveryParticipantsError(
      'Striker and non-striker must be different players.',
    );
  }

  const byPlayerId = new Map<string, MatchRosterPlayer>();
  for (const entry of roster) {
    if (entry.matchId === match.id) {
      byPlayerId.set(entry.playerId, entry);
    }
  }

  const requirePlayer = (
    playerId: string,
    expectedTeamId: string,
    label: string,
  ): MatchRosterPlayer => {
    const entry = byPlayerId.get(playerId);
    if (!entry) {
      throw new InvalidDeliveryParticipantsError(
        `${label} (${playerId}) does not belong to match ${match.id}.`,
      );
    }
    if (!entry.playingXI) {
      throw new InvalidDeliveryParticipantsError(
        `${label} (${playerId}) is not in the playing XI for match ${match.id}.`,
      );
    }
    if (entry.teamId !== expectedTeamId) {
      throw new InvalidDeliveryParticipantsError(
        `${label} (${playerId}) belongs to team ${entry.teamId}, expected ${expectedTeamId}.`,
      );
    }
    return entry;
  };

  requirePlayer(delivery.strikerId, match.battingTeamId, 'Striker');
  requirePlayer(delivery.nonStrikerId, match.battingTeamId, 'Non-striker');
  requirePlayer(delivery.bowlerId, match.bowlingTeamId, 'Bowler');

  if (delivery.wicket) {
    if (!delivery.dismissedPlayerId) {
      throw new InvalidDeliveryParticipantsError(
        'dismissedPlayerId is required when wicket is true.',
      );
    }
    requirePlayer(
      delivery.dismissedPlayerId,
      match.battingTeamId,
      'Dismissed player',
    );
    if (
      delivery.dismissedPlayerId !== delivery.strikerId &&
      delivery.dismissedPlayerId !== delivery.nonStrikerId
    ) {
      throw new InvalidDeliveryParticipantsError(
        'Dismissed player must be either the current striker or non-striker.',
      );
    }
  } else if (delivery.dismissedPlayerId) {
    throw new InvalidDeliveryParticipantsError(
      'dismissedPlayerId must be omitted when wicket is false.',
    );
  }
}
