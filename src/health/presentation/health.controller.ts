import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  Controller,
  Get,
  Header,
  ServiceUnavailableException,
} from '@nestjs/common';

import { HealthReport } from '../domain/health-report';
import { CheckHealthUseCase } from '../application/use-cases/check-health.use-case';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly checkHealthUseCase: CheckHealthUseCase) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Liveness and readiness of the API and its database',
    description:
      'Public, for uptime monitors. Answers 503 when a dependency is down; it never exposes error details. `checks.streaming` reports the stream hub state (`up`, `degraded` or `disabled`) and never changes the top-level status or the HTTP code.',
  })
  @ApiResponse({
    status: 200,
    description:
      '{"status":"ok","checks":{"database":"up","streaming":"disabled"}}',
  })
  @ApiResponse({
    status: 503,
    description:
      '{"status":"error","checks":{"database":"down","streaming":"disabled"}}',
  })
  async check(): Promise<HealthReport> {
    const report = await this.checkHealthUseCase.execute();
    if (report.status !== 'ok') {
      throw new ServiceUnavailableException(report);
    }
    return report;
  }
}
