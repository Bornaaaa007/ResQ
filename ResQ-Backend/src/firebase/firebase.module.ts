import { Global, Module } from '@nestjs/common';
import { FirebaseAdminService, FirebaseGateway } from './firebase-admin.service';

@Global()
@Module({ providers: [{ provide: FirebaseGateway, useClass: FirebaseAdminService }], exports: [FirebaseGateway] })
export class FirebaseModule {}
