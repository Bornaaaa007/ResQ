import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { configuration, envSchema } from './config/configuration';
import { DatabaseModule } from './database/database.module';
import { FirebaseModule } from './firebase/firebase.module';
import { FirebaseAuthGuard } from './common/guards/firebase-auth.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { EnvelopeInterceptor } from './common/interceptors/envelope.interceptor';
import { HealthController } from './health/health.controller';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { ContactsModule } from './contacts/contacts.module';
import { EmergencyModule } from './emergency/emergency.module';
import { JourneysModule } from './journeys/journeys.module';
import { PlacesModule } from './places/places.module';
import { ReportsModule } from './reports/reports.module';
import { NotificationsModule } from './notifications/notifications.module';
import { SafetyModule } from './safety/safety.module';
import { ResourcesModule } from './resources/resources.module';
import { RespondersModule } from './responders/responders.module';
import { PartnersModule } from './partners/partners.module';
import { EvidenceModule } from './evidence/evidence.module';
import { AdminModule } from './admin/admin.module';
import { JobsModule } from './jobs/jobs.module';
import { AlertsModule } from './alerts/alerts.module';
import { RoutesModule } from './routes/routes.module';
import { AdminWebModule } from './admin-web/admin-web.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration], validationSchema: envSchema, validationOptions: { abortEarly: false, allowUnknown: true } }),
    ThrottlerModule.forRootAsync({ useFactory: () => [{ ttl: 60_000, limit: Number(process.env.THROTTLE_LIMIT ?? 120) }] }),
    ScheduleModule.forRoot(),
    DatabaseModule, FirebaseModule, AlertsModule, AuthModule, UsersModule, ContactsModule, EmergencyModule, JourneysModule, PlacesModule, ReportsModule,
    NotificationsModule, SafetyModule, ResourcesModule, RespondersModule, PartnersModule, EvidenceModule, AdminModule, JobsModule, RoutesModule, AdminWebModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: FirebaseAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor },
  ],
})
export class AppModule {}
