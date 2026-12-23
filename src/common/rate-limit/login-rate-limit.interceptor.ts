import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
  UnauthorizedException,
} from '@nestjs/common';

import type { FastifyReply, FastifyRequest } from 'fastify';
import { Observable, catchError, tap, throwError } from 'rxjs';

import {
  LOGIN_RATE_LIMIT_MESSAGE,
  LoginRateLimiter,
  extractLoginEmail,
} from './login-rate-limit.service';

/**
 * Applies the login limits before the controller runs, so a limited request
 * never reaches bcrypt or the database. Records the outcome afterwards: a
 * failed credential check counts against the normalized email and a successful
 * login resets that email's failure counter.
 */
@Injectable()
export class LoginRateLimitInterceptor implements NestInterceptor {
  constructor(private readonly limiter: LoginRateLimiter) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const response = http.getResponse<FastifyReply>();
    const ip = request.ip;
    const email = extractLoginEmail(request.body);
    const decision = this.limiter.check(ip, email);

    if (!decision.allowed) {
      response.header('Retry-After', String(decision.retryAfterSeconds));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: LOGIN_RATE_LIMIT_MESSAGE,
          error: 'Too Many Requests',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    this.limiter.recordAttempt(ip);
    return next.handle().pipe(
      tap(() => this.limiter.recordSuccess(email)),
      catchError((error: unknown) => {
        if (email && error instanceof UnauthorizedException) {
          this.limiter.recordFailure(email);
        }
        return throwError(() => error);
      }),
    );
  }
}
