import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { LatLngDto } from '../common/geo.dto';

export class SubmitReportDto {
  /** client-generated UUID; replay-safe for offline queued reports */ @IsUUID() clientReportId!: string;
  /** incident category code, e.g. HARASSMENT (see GET /reports/categories) */ @IsString() @Matches(/^[A-Z_]{3,30}$/) category!: string;
  @IsOptional() @IsInt() @Min(1) @Max(5) severity?: number;
  @IsOptional() @IsString() @Length(0, 2000) description?: string;
  @IsOptional() @IsString() @Length(0, 150) landmark?: string;
  @IsOptional() @IsDateString() occurredAt?: string;
  @IsOptional() @ValidateNested() @Type(() => LatLngDto) location?: LatLngDto;
}
export class UpdateReportDto {
  @IsOptional() @IsString() @Length(0, 2000) description?: string;
  @IsOptional() @IsString() @Length(0, 150) landmark?: string;
  @IsOptional() @IsInt() @Min(1) @Max(5) severity?: number;
}
export class MediaDto {
  @IsString() @Length(5, 255) storageKey!: string;
  @IsEnum(['image/jpeg', 'image/png', 'image/webp']) mimeType!: string;
  @IsInt() @Min(1) @Max(10485760) sizeBytes!: number;
  @Matches(/^[0-9a-f]{64}$/) sha256!: string;
}
export class VoteDto { @IsEnum(['CONFIRM', 'DISPUTE']) vote!: 'CONFIRM' | 'DISPUTE'; }
export class FlagDto { @IsEnum(['FAKE_REPORT', 'SPAM', 'OTHER']) reason!: string; @IsOptional() @IsString() @Length(0, 500) details?: string; }
export class PublicQuery {
  @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat!: number;
  @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(100) @Max(20000) radius?: number = 3000;
}
export class UploadUrlDto { @IsEnum(['image/jpeg', 'image/png', 'image/webp']) mimeType!: string; }
