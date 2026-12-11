import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import { E164 } from '../users/users.dto';

export const CIRCLE_ROLES = ['Primary', 'Co-responder', 'Guardian'] as const;
export class CreateContactDto {
  @IsString() @Length(2, 120) name!: string;
  @Matches(E164, { message: 'phone must be in E.164 format' }) phone!: string;
  /** free text such as "Father", mapped to a controlled relationship type */ @IsString() @Length(0, 40) relation!: string;
  @IsOptional() @IsEnum(CIRCLE_ROLES) role?: (typeof CIRCLE_ROLES)[number];
  @IsOptional() @IsInt() @Min(1) @Max(20) priority?: number;
  @IsOptional() @IsBoolean() notifySms?: boolean;
  @IsOptional() @IsBoolean() canViewLiveLocation?: boolean;
}
export class UpdateContactDto {
  @IsOptional() @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Matches(E164, { message: 'phone must be in E.164 format' }) phone?: string;
  @IsOptional() @IsString() @Length(0, 40) relation?: string;
  @IsOptional() @IsEnum(CIRCLE_ROLES) role?: (typeof CIRCLE_ROLES)[number];
  @IsOptional() @IsBoolean() notifySms?: boolean;
  @IsOptional() @IsBoolean() canViewLiveLocation?: boolean;
}
/** The raw invite token from the SMS link (43 url-safe characters). */
export class AcceptInviteDto { @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) token!: string; }

export class PriorityDto { @IsInt() @Min(1) @Max(20) priority!: number; }
