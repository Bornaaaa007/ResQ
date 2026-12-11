import { Module } from '@nestjs/common';
import { EmergencyModule } from '../emergency/emergency.module';
import { JourneysController } from './journeys.controller';
import { JourneysService } from './journeys.service';
@Module({ imports: [EmergencyModule], controllers: [JourneysController], providers: [JourneysService] })
export class JourneysModule {}
