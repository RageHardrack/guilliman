import { Module } from '@nestjs/common';

import { LeonAuthModule } from '../auth/leon-auth.module';
import { LeonRostersService } from './leon-rosters.service';
import { LeonRostersController } from './leon-rosters.controller';

@Module({
  imports: [LeonAuthModule],
  controllers: [LeonRostersController],
  providers: [LeonRostersService],
  exports: [LeonRostersService],
})
export class LeonRostersModule {}
