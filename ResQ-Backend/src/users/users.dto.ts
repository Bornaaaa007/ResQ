import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

export const E164 = /^\+[1-9][0-9]{6,14}$/;

export class RegisterProfileDto {
  /** Display name (2-120 chars) */ @IsString() @Length(2, 120) fullName!: string;
  /** E.164 phone number, e.g. +8801712345678 */ @IsOptional() @Matches(E164, { message: 'phone must be in E.164 format, e.g. +8801712345678' }) phone?: string;
  @IsOptional() @IsEnum(['bn', 'en']) preferredLanguage?: 'bn' | 'en';
}
export class UpdateProfileDto {
  @IsOptional() @IsString() @Length(2, 120) fullName?: string;
  @IsOptional() @IsEnum(['bn', 'en']) preferredLanguage?: 'bn' | 'en';
  @IsOptional() @IsEnum(['FIRST_NAME', 'ANONYMOUS']) identityMode?: 'FIRST_NAME' | 'ANONYMOUS';
  /** true marks onboarding as finished */ @IsOptional() @IsBoolean() onboardingCompleted?: boolean;
}
export class UpdateSettingsDto {
  @IsOptional() @IsBoolean() shakeEnabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(5) shakeSensitivity?: number;
  @IsOptional() @IsInt() @Min(3) @Max(6) shakeCountRequired?: number;
  @IsOptional() @IsInt() @Min(3) @Max(15) sosCountdownSeconds?: number;
  @IsOptional() @IsBoolean() notifyPush?: boolean;
  @IsOptional() @IsBoolean() notifySms?: boolean;
  @IsOptional() @IsInt() @Min(5) @Max(1440) defaultShareMinutes?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) autoLowPowerPct?: number;
  @IsOptional() @IsBoolean() highContrast?: boolean;
  @IsOptional() @IsBoolean() voiceGuidance?: boolean;
  @IsOptional() @IsBoolean() discreetMode?: boolean;
  @IsOptional() @IsBoolean() shareLocationOnJourney?: boolean;
}
export class RegisterDeviceDto {
  @IsEnum(['ANDROID', 'IOS']) platform!: 'ANDROID' | 'IOS';
  @IsString() @Length(10, 255) pushToken!: string;
  @IsOptional() @IsString() @Length(1, 20) appVersion?: string;
}
