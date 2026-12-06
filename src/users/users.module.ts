import { Module } from '@nestjs/common';

import { UsersService } from './application/users.service';
import { USER_REPOSITORY_PORT } from './application/ports/user.repository.port';
import { UsersController } from './infrastructure/controllers/users.controller';
import { PrismaUserRepository } from './infrastructure/adapters/prisma-user.repository';

@Module({
  controllers: [UsersController],
  providers: [
    UsersService,
    {
      provide: USER_REPOSITORY_PORT,
      useClass: PrismaUserRepository,
    },
  ],
  exports: [USER_REPOSITORY_PORT],
})
export class UsersModule {}
