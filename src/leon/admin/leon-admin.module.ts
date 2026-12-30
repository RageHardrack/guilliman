import { Module } from '@nestjs/common';

import { LeonAuthModule } from '../auth/leon-auth.module';
import { LeonAdminUsersService } from './leon-admin-users.service';
import { LeonAdminUsersController } from './leon-admin-users.controller';

@Module({
  imports: [LeonAuthModule],
  controllers: [LeonAdminUsersController],
  providers: [LeonAdminUsersService],
  exports: [LeonAdminUsersService],
})
export class LeonAdminModule {}
