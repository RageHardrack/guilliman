import { Injectable } from '@nestjs/common';

import type { McpActor } from '../mcp-actor';
import { TaxService } from '../../tax/tax.service';

@Injectable()
export class FiscalTools {
  constructor(private readonly taxService: TaxService) {}

  async getFiscalSummary(adminUser: McpActor, args: { fiscal_year: number }) {
    const summary = await this.taxService.getFiscalSummary(
      adminUser.id,
      args.fiscal_year,
    );

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(summary, null, 2),
        },
      ],
    };
  }

  async getMonthlyTaxChecklist(adminUser: McpActor, args: { period: string }) {
    const checklist = await this.taxService.getMonthlyChecklist(
      adminUser.id,
      args.period,
    );

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(checklist, null, 2),
        },
      ],
    };
  }

  /**
   * S8: the fiscal year as the user's RUC digit sees it: the digit-keyed SUNAT
   * due-date table, each month's 4th-category income, 8% advance, remaining
   * credit and filing status, all derived by the tax service.
   */
  async getTaxCalendar(adminUser: McpActor, args: { fiscal_year: number }) {
    const calendar = await this.taxService.getTaxCalendar(
      adminUser.id,
      args.fiscal_year,
    );

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(calendar, null, 2),
        },
      ],
    };
  }

  async simulateTaxScenario(
    adminUser: McpActor,
    args: {
      fiscal_year: number;
      additional_income_4th: number;
      additional_expenses_3uit: number;
    },
  ) {
    const simulation = await this.taxService.simulateTaxScenario(adminUser.id, {
      fiscalYear: args.fiscal_year,
      additionalIncome4th: args.additional_income_4th,
      additionalExpenses3Uit: args.additional_expenses_3uit,
    });

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(simulation, null, 2),
        },
      ],
    };
  }
}
