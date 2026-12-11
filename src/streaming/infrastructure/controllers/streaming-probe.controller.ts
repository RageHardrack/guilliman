import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  Controller,
  Get,
  Header,
  ServiceUnavailableException,
} from '@nestjs/common';

import { GetStreamingProbeUseCase } from '../../application/use-cases/get-streaming-probe.use-case';

/**
 * `GET /streaming/probe` (AC 1.16). Public on purpose: `blackbox_exporter` and
 * Uptime Kuma need a finite response (an SSE feed would only ever time out), and
 * the answer is platform state names only.
 */
@ApiTags('Streaming')
@Controller('streaming/probe')
export class StreamingProbeController {
  constructor(private readonly probe: GetStreamingProbeUseCase) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Probe público del stream hub (blackbox)' })
  @ApiResponse({
    status: 200,
    description:
      '{ status: "ok", platforms } cuando una plataforma está conectada',
  })
  @ApiResponse({
    status: 503,
    description: '{ status: "error", platforms } cuando ninguna lo está',
  })
  async read() {
    const { healthy, view } = await this.probe.execute();
    if (!healthy) {
      throw new ServiceUnavailableException(view);
    }

    return view;
  }
}
