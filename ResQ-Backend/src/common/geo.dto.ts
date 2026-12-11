import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsNumber, IsOptional, IsString, Length, Max, Min, ValidateNested, ArrayMaxSize, ArrayMinSize } from 'class-validator';

export class LatLngDto {
  @IsNumber() @Min(-90) @Max(90) lat!: number;
  @IsNumber() @Min(-180) @Max(180) lng!: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000) accuracyM?: number;
}
export class PingDto {
  @IsNumber() @Min(-90) @Max(90) lat!: number;
  @IsNumber() @Min(-180) @Max(180) lng!: number;
  @IsOptional() @IsNumber() @Min(0) accuracyM?: number;
  @IsOptional() @IsNumber() @Min(0) speedMps?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) batteryPct?: number;
  /** device time; late (offline) points keep their original time */ @IsOptional() @IsDateString() recordedAt?: string;
}
export class PingsDto {
  @ValidateNested({ each: true }) @Type(() => PingDto) @ArrayMinSize(1) @ArrayMaxSize(200) pings!: PingDto[];
}
export class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number = 30;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number = 0;
}
export class ShareLinkDto {
  @IsString() @Length(36, 36) contactId!: string;
  @IsOptional() @IsInt() @Min(5) @Max(1440) minutes?: number;
}
