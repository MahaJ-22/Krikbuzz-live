import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { ModerationService } from './aiModeration.js';

export const chatRequestSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Chat message cannot be empty.')
    .max(500, 'Chat message must be at most 500 characters.'),
});

export interface PublicChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  moderationStatus: 'approved' | 'fallback_allowed';
  createdAt: Date;
}

export interface ChatService {
  postMessage(params: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }): Promise<PublicChatMessage>;
}

export class ChatMatchNotFoundError extends Error {
  constructor(matchId: string) {
    super(`Match not found: ${matchId}`);
    this.name = 'ChatMatchNotFoundError';
  }
}

export class ModerationBlockedError extends Error {
  constructor(message = 'Message rejected by moderation policy.') {
    super(message);
    this.name = 'ModerationBlockedError';
  }
}

export function createPrismaChatService(deps: {
  prisma: PrismaClient;
  moderationService: ModerationService;
  onChatCommitted?: (message: PublicChatMessage) => void;
}): ChatService {
  return {
    async postMessage({ matchId, userId, userName, text }) {
      const match = await deps.prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      if (!match) {
        throw new ChatMatchNotFoundError(matchId);
      }

      const decision = await deps.moderationService.moderate(text);
      if (decision.status === 'blocked') {
        throw new ModerationBlockedError(decision.reason ?? undefined);
      }

      const persisted = await deps.prisma.chatMessage.create({
        data: {
          matchId: match.id,
          userId,
          text,
          moderationStatus: decision.status,
          moderationReason: decision.reason,
        },
        select: {
          id: true,
          matchId: true,
          userId: true,
          text: true,
          moderationStatus: true,
          createdAt: true,
        },
      });

      const message: PublicChatMessage = {
        id: persisted.id,
        matchId: persisted.matchId,
        userId: persisted.userId,
        userName,
        text: persisted.text,
        moderationStatus:
          persisted.moderationStatus === 'fallback_allowed' ? 'fallback_allowed' : 'approved',
        createdAt: persisted.createdAt,
      };

      if (deps.onChatCommitted) {
        try {
          deps.onChatCommitted(message);
        } catch (err) {
          console.error(
            'Post-commit chat broadcast error:',
            err instanceof Error ? err.message : 'Unknown error',
          );
        }
      }

      return message;
    },
  };
}
