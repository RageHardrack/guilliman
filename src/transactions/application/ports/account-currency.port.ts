/**
 * Read of an account's currency for the ingest rule in `transactions` (S3).
 *
 * Deliberately narrower than `AccountRepositoryPort.findById`: an ingest path
 * must not turn a foreign or missing account into a 404 of its own, because the
 * transaction write already answers `400` for a reference the user does not
 * own. This port only reports the currency, or `null` when there is none to
 * read, and the write keeps the ownership verdict.
 */
export const ACCOUNT_CURRENCY_PORT = 'ACCOUNT_CURRENCY_PORT';

export interface AccountCurrencyPort {
  findCurrency(accountId: string, userId: string): Promise<string | null>;
}
