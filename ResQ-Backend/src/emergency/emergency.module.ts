import { Module } from '@nestjs/common';
import { EmergencyService } from './emergency.service';
import { PublicShareController, SharePageController, ShareLinksController, SosController } from './emergency.controller';
@Module({ controllers: [SosController, ShareLinksController, PublicShareController, SharePageController], providers: [EmergencyService], exports: [EmergencyService] })
export class EmergencyModule {}
