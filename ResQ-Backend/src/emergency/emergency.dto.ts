import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateNested } from 'class-validator';
import { LatLngDto } from '../common/geo.dto';

export class StartSosDto {
  /** client-generated UUID: replaying the same id never creates a second SOS */ @IsUUID() clientEventId!: string;
  @IsEnum(['BUTTON', 'SHAKE']) trigger!: 'BUTTON' | 'SHAKE';
  @IsOptional() @ValidateNested() @Type(() => LatLngDto) location?: LatLngDto;
  @IsOptional() @IsInt() @Min(0) @Max(100) batteryPct?: number;
  @IsOptional() @IsBoolean() wasOffline?: boolean;
  /** device time of the original trigger (for SOS queued offline) */ @IsOptional() @IsDateString() triggeredAt?: string;
}
export class EndSosDto { @IsOptional() @IsString() @Length(0, 255) note?: string; }
export class ResolveSosDto extends EndSosDto { @IsOptional() @IsBoolean() falseAlarm?: boolean; }
export class SmsSentDto { @IsUUID('all', { each: true }) contactIds!: string[]; }
export class CheckinDto { @IsEnum(['SAFE', 'NEED_HELP']) feeling!: 'SAFE' | 'NEED_HELP'; }
export class AckDto { @IsOptional() @IsUUID() contactId?: string; }
