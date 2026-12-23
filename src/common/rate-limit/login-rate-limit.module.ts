import { Module } from '@nestjs/common';

import { LoginRateLimiter } from './login-rate-limit.service';
import { LoginRateLimitInterceptor } from './login-rate-limit.interceptor';

@Module({
  providers: [LoginRateLimiter, LoginRateLimitInterceptor],
  exports: [LoginRateLimiter, LoginRateLimitInterceptor],
})
export class LoginRateLimitModule {}
