import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  ValidateNested,
} from "class-validator";
import {
  AccessibilityChannel,
} from "./create-preference.dto";
import { CustomProfileDto } from "./custom-profile.dto";

/**
 * Body of PATCH /preferences. Partial by design: only supplied fields change,
 * `captionsEnabled`/`avatarEnabled` toggle their channels without touching
 * the others, and `customProfile` merges per section.
 */
export class UpdatePreferencesDto {
  @ApiPropertyOptional({ enum: AccessibilityChannel, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(AccessibilityChannel, { each: true })
  channels?: AccessibilityChannel[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  captionsEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  avatarEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  captionLanguage?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  translationTargetLanguage?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  signLanguage?: string;

  @ApiPropertyOptional({ type: CustomProfileDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomProfileDto)
  customProfile?: CustomProfileDto;
}
