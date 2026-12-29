/**
 * The single normalization helper for invitation emails (D1, D17): trim and
 * lowercase. Invite creation, `GET /invitations/me` matching and
 * accept/decline all go through this function.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
