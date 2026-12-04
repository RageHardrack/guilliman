import { Inject, Injectable, Logger } from '@nestjs/common';

import type { TransactionType } from '../../domain/transaction.entity';
import {
  ACCOUNT_CURRENCY_PORT,
  type AccountCurrencyPort,
} from '../ports/account-currency.port';
import {
  exchangeRateForCreate,
  mayNeedSunatBuyRate,
} from '../../../common/domain/usd-income-rate';
import { GetSunatBuyRateUseCase } from '../../../exchange-rates/application/use-cases/get-sunat-buy-rate.use-case';

/** What deciding the ingest rate needs; `accountCurrency` is optional for callers that already loaded the account. */
export interface ResolveExchangeRateInput {
  userId: string;
  accountId: string;
  type: TransactionType;
  exchangeRate?: number | null;
  date?: Date | string | null;
  accountCurrency?: string | null;
}

/**
 * The single place both ingest paths ask what `exchangeRate` to store (S3):
 * REST `POST /transactions` and the stdio `tique_create_transaction`. The rule
 * itself is the pure `exchangeRateForCreate`; this class only supplies its two
 * side effects — the account currency and the SUNAT daily buy rate.
 *
 * Both are best effort. A foreign or missing account reads as no currency, and a
 * SUNAT that cannot be answered leaves the row without a rate: neither blocks
 * the transaction (L8). The account currency is read only when the type and the
 * caller's own rate could still lead to a lookup, so an expense never pays for
 * a query it cannot use.
 */
@Injectable()
export class ResolveTransactionExchangeRateUseCase {
  private readonly logger = new Logger(
    ResolveTransactionExchangeRateUseCase.name,
  );

  constructor(
    private readonly sunatBuyRate: GetSunatBuyRateUseCase,
    @Inject(ACCOUNT_CURRENCY_PORT)
    private readonly accountCurrency: AccountCurrencyPort,
  ) {}

  async execute(input: ResolveExchangeRateInput): Promise<number | null> {
    const supplied = input.exchangeRate ?? null;
    const accountCurrency =
      input.accountCurrency ??
      (mayNeedSunatBuyRate({ ...input, exchangeRate: supplied })
        ? await this.readCurrency(input)
        : null);

    try {
      return await exchangeRateForCreate(
        {
          type: input.type,
          accountCurrency,
          exchangeRate: supplied,
          date: input.date,
        },
        (instant) => this.sunatBuyRate.getBuyRate(instant),
      );
    } catch (err) {
      this.logger.warn(
        `Could not resolve the exchange rate for a ${input.type} on account ${input.accountId}: ${(err as Error).message}. Creating the transaction without a rate.`,
      );
      return supplied;
    }
  }

  private async readCurrency(input: ResolveExchangeRateInput) {
    try {
      return await this.accountCurrency.findCurrency(
        input.accountId,
        input.userId,
      );
    } catch (err) {
      this.logger.warn(
        `Could not read the currency of account ${input.accountId}: ${(err as Error).message}. Creating the transaction without a rate.`,
      );
      return null;
    }
  }
}
