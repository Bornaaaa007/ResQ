import { Module } from '@nestjs/common';
import { ContactsController, InvitePageController, InvitesController } from './contacts.controller';
import { ContactsService } from './contacts.service';
@Module({ controllers: [ContactsController, InvitesController, InvitePageController], providers: [ContactsService] })
export class ContactsModule {}
