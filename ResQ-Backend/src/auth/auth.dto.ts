import { IsOptional, IsUUID } from 'class-validator';
export class CreateSessionDto { @IsOptional() @IsUUID() deviceId?: string; }
