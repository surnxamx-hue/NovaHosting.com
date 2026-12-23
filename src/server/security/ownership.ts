/**
 * Phase 12 — ownership helper documentation and pure utilities.
 *
 * Server-side File API ownership is enforced in routes via `getOwnedAccount(accountId, user)`:
 * - Loads hosting_accounts by id
 * - Returns null unless `acct.user_id === user.id` OR caller is admin
 * - Handlers respond 404 when null (avoid account existence oracle where practical)
 *
 * Clients must never supply an authoritative owner id. Resource identity is the URL
 * `:accountId` resolved against the authenticated session user.
 */

export type OwnershipDecision =
  | { allowed: true; reason: 'owner' | 'admin' }
  | { allowed: false; reason: 'not_found' | 'not_owner' };

/**
 * Pure decision helper for unit tests — mirrors getOwnedAccount authorization rule.
 */
export function decideAccountOwnership(input: {
  accountExists: boolean;
  accountUserId: number | null;
  sessionUserId: number;
  isAdmin: boolean;
}): OwnershipDecision {
  if (!input.accountExists || input.accountUserId == null) {
    return { allowed: false, reason: 'not_found' };
  }
  if (input.isAdmin) return { allowed: true, reason: 'admin' };
  if (input.accountUserId === input.sessionUserId) return { allowed: true, reason: 'owner' };
  return { allowed: false, reason: 'not_owner' };
}
