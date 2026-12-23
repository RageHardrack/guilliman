import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseInterceptors,
} from '@nestjs/common';

import { LeonLoginDto } from './dtos/leon-login.dto';
import { LeonAuthService } from './leon-auth.service';
import { LoginRateLimitInterceptor } from '../../common/rate-limit/login-rate-limit.interceptor';

@ApiTags('Leon Auth')
@Controller('leon/auth')
export class LeonAuthController {
  constructor(private readonly leonAuthService: LeonAuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(LoginRateLimitInterceptor)
  @ApiOperation({ summary: 'Log in to Leon wargaming app' })
  @ApiResponse({ status: 200, description: 'User authenticated successfully' })
  @ApiResponse({
    status: 401,
    description: 'Invalid credentials or inactive account',
  })
  @ApiResponse({
    status: 429,
    description: 'Demasiados intentos de inicio de sesión',
  })
  async login(@Body() dto: LeonLoginDto) {
    return this.leonAuthService.login(dto);
  }
}
