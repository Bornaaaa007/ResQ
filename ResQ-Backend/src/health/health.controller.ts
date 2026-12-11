import { Controller, Get, HttpException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators';
import { DatabaseService } from '../database/database.service';
import { FirebaseGateway } from '../firebase/firebase-admin.service';

@ApiTags('health')
@Controller({ path: 'health', version: '1' })
export class HealthController {
  constructor(private readonly db: DatabaseService, private readonly firebase: FirebaseGateway) {}

  /** Liveness: the process is up. */
  @Public() @Get() live() { return { status: 'ok', uptimeSeconds: Math.round(process.uptime()) }; }

  /** Readiness: database reachable and Firebase Admin initialised. 503 otherwise. */
  @Public() @Get('ready') async ready() {
    const database = await this.db.ping(); const firebase = this.firebase.isReady();
    const body = { status: database && firebase ? 'ready' : 'degraded', checks: { database: database ? 'up' : 'down', firebase: firebase ? 'up' : 'down' } };
    if (body.status !== 'ready') throw new HttpException({ code: 'NOT_READY', message: 'Dependency unavailable', detail: body.checks }, 503);
    return body;
  }
}
