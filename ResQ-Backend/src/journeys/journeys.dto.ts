import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Length, Max, Min, ValidateNested } from 'class-validator';
import { LatLngDto } from '../common/geo.dto';

export class StartJourneyDto {
  @IsString() @Length(2, 150) destination!: string;
  @IsOptional() @IsString() @Length(1, 150) originLabel?: string;
  @IsOptional() @ValidateNested() @Type(() => LatLngDto) origin?: LatLngDto;
  @IsOptional() @IsEnum(['SAFER', 'FASTEST']) routePref?: 'SAFER' | 'FASTEST';
  /** expected trip duration */ @IsInt() @Min(1) @Max(720) expectedMinutes!: number;
  @IsOptional() @IsInt() @Min(0) @Max(120) graceMinutes?: number;
}
export class ExtendJourneyDto { @IsInt() @Min(1) @Max(240) minutes!: number; }
