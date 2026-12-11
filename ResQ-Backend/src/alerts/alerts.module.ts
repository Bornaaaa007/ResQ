import { Global, Module } from '@nestjs/common';
import { DispatchService } from './dispatch.service';
import { PushService } from './push.service';

/** Global so the SOS, journey and job code can all hand alerts to one place. */
@Global()
@Module({ providers: [PushService, DispatchService], exports: [PushService, DispatchService] })
export class AlertsModule {}
