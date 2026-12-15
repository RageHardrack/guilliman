import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { Platform } from '../../domain/platform';
import {
  PLATFORM_ENABLED_ENV,
  isPlatformEnabledFlag,
} from '../../domain/platform-switch';

/**
 * The one reader of `STREAM_<PLATFORM>_ENABLED` (Operations → Environment
 * variables). Read lazily on every call, the house pattern: there is still no
 * env validation, and a missing value means enabled.
 *
 * The use cases ask this service and answer their own contract when the answer
 * is `false` — `skipped: platform_disabled`, `503 platform_disabled`, or simply
 * no call at all — so no adapter and no guard holds a copy of the rule.
 */
@Injectable()
export class StreamPlatformSwitch {
  constructor(private readonly config: ConfigService) {}

  isEnabled(platform: Platform): boolean {
    return isPlatformEnabledFlag(
      this.config.get<string>(PLATFORM_ENABLED_ENV[platform]),
    );
  }
}
