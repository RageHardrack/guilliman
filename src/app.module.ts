import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';

import { AppService } from './app.service';
import { McpModule } from './mcp/mcp.module';
import { TaxModule } from './tax/tax.module';
import { AuthModule } from './auth/auth.module';
import { BlogModule } from './blog/blog.module';
import { LeonModule } from './leon/leon.module';
import { AppController } from './app.controller';
import { AboutModule } from './about/about.module';
import { AdminModule } from './admin/admin.module';
import { GoalsModule } from './goals/goals.module';
import { LinksModule } from './links/links.module';
import { LoansModule } from './loans/loans.module';
import { UsersModule } from './users/users.module';
import { HealthModule } from './health/health.module';
import { NotionModule } from './notion/notion.module';
import { BudgetsModule } from './budgets/budgets.module';
import { DiscordModule } from './discord/discord.module';
import { AccountsModule } from './accounts/accounts.module';
import { ReleasesModule } from './releases/releases.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { PortfolioModule } from './portfolio/portfolio.module';
import { StreamingModule } from './streaming/streaming.module';
import { CategoriesModule } from './categories/categories.module';
import { TransactionsModule } from './transactions/transactions.module';
import { HouseholdsModule } from './households/households.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { ExchangeRatesModule } from './exchange-rates/exchange-rates.module';
import { PrismaModule } from './infrastructure/database/prisma/prisma.module';
import { RecurringIncomesModule } from './recurring-incomes/recurring-incomes.module';
import { TransactionTemplatesModule } from './transaction-templates/transaction-templates.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    // The one scheduler host of the app (A3/F1): a second
    // `ScheduleModule.forRoot()` anywhere in the graph makes @nestjs/core
    // explore every `@Cron` once per host, so each job runs twice.
    ScheduleModule.forRoot(),
    LeonModule,
    PrismaModule,
    UsersModule,
    AuthModule,
    AdminModule,
    AccountsModule,
    CategoriesModule,
    BudgetsModule,
    SubscriptionsModule,
    HouseholdsModule,
    RecurringIncomesModule,
    TransactionsModule,
    TransactionTemplatesModule,
    GoalsModule,
    LoansModule,
    TaxModule,
    ExchangeRatesModule,
    NotionModule,
    BlogModule,
    PortfolioModule,
    AboutModule,
    LinksModule,
    McpModule,
    DiscordModule,
    ReleasesModule,
    WebhooksModule,
    StreamingModule,
    HealthModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
