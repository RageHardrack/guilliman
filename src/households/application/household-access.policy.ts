import { Injectable, NotFoundException } from '@nestjs/common';

import {
  HouseholdMembership,
} from '../domain/household.entity';
import { HouseholdRepositoryPort } from './ports/household.repository.port';

export type HouseholdCapability =
  | 'read'
  | 'invite'
  | 'rename'
  | 'delete'
  | 'removeMember'
  | 'leave';

const OWNER_ONLY_CAPABILITIES: ReadonlySet<HouseholdCapability> = new Set([
  'rename',
  'delete',
  'removeMember',
]);

/**
 * D6: the single policy gate for every household route. The caller always
 * comes from the JWT subject, never the request body. A non-member and a
 * missing household both answer 404 with the same envelope, and an active
 * member without the required owner capability is likewise not exposed.
 */
@Injectable()
export class HouseholdAccessPolicy {
  constructor(private readonly repository: HouseholdRepositoryPort) {}

  async assertHouseholdAccess(
    userId: string,
    householdId: string,
    capability: HouseholdCapability,
  ): Promise<HouseholdMembership> {
    const membership = await this.repository.findActiveMembership(
      userId,
      householdId,
    );

    if (!membership) {
      throw new NotFoundException('Household not found');
    }

    if (
      OWNER_ONLY_CAPABILITIES.has(capability) &&
      membership.role !== 'OWNER'
    ) {
      throw new NotFoundException('Household not found');
    }

    return membership;
  }
}
