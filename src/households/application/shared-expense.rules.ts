import { BadRequestException } from '@nestjs/common';

import { HouseholdRepositoryPort } from './ports/household.repository.port';
import {
  SplitCalculator,
  SplitInput,
  SplitShare,
} from '../domain/split-calculator';

export function assertParticipantsPresent<T>(
  participants: T[] | undefined,
): asserts participants is T[] {
  if (!participants || participants.length === 0) {
    throw new BadRequestException('At least one participant is required');
  }
}

export async function assertActiveHouseholdUsers(
  repository: HouseholdRepositoryPort,
  householdId: string,
  userIds: string[],
): Promise<void> {
  const activeIds = new Set(
    (await repository.listActiveMembers(householdId)).map(
      (member) => member.id,
    ),
  );
  for (const userId of userIds) {
    if (!activeIds.has(userId)) {
      throw new BadRequestException(
        'Referenced user is not an active member of the household',
      );
    }
  }
}

export async function assertCategoryOwnedByUser(
  repository: HouseholdRepositoryPort,
  categoryId: string,
  userId: string,
): Promise<void> {
  const owned = await repository.categoryBelongsToUser(categoryId, userId);
  if (!owned) {
    throw new BadRequestException(
      'Referenced category does not belong to the user',
    );
  }
}

/**
 * Calls the authoritative SplitCalculator and maps its exact validation
 * messages to a 400 Bad Request.
 */
export function computeSharesOrThrow(input: SplitInput): SplitShare[] {
  try {
    return SplitCalculator.calculate(input);
  } catch (error) {
    if (error instanceof Error) {
      throw new BadRequestException(error.message);
    }
    throw error;
  }
}
