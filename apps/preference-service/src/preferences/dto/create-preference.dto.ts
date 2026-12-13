import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  ValidateNested,
} from "class-validator";
import { CustomProfileDto } from "./custom-profile.dto";

/**
 * Accessibility channels a participant may need.
 * Matches inclusaai_contracts.events.AccessibilityChannel
 */
export enum AccessibilityChannel {
  CAPTIONS = "captions",
  AVATAR = "avatar",
  GESTURES = "gestures",
  TRANSLATION = "translation",
  TTS = "tts",
}

/**
 * The participant's own settings. The session and participant ids are NOT in
 * the body: they come from the participant token, so a caller cannot address
 * another participant's record.
 */
export class CreatePreferenceDto {
  @ApiPropertyOptional({
    description:
      "Accessibility channels this participant needs. Optional: when omitted, channels are derived from captionsEnabled/avatarEnabled and customProfile (captionStyling -> captions, avatarStyling -> avatar, translation -> translation).",
    enum: AccessibilityChannel,
    isArray: true,
    example: [AccessibilityChannel.CAPTIONS, AccessibilityChannel.AVATAR],
  })
  @IsArray()
  @IsEnum(AccessibilityChannel, { each: true })
  @IsOptional()
  channels?: AccessibilityChannel[];

  @ApiPropertyOptional({ description: "Language for captions", example: "en" })
  @IsString()
  @IsOptional()
  captionLanguage?: string;

  @ApiPropertyOptional({
    description: "Target language for translation",
    example: "es",
  })
  @IsString()
  @IsOptional()
  translationTargetLanguage?: string;

  @ApiPropertyOptional({
    description: "Sign language (ASL only for MVP)",
    example: "ASL",
    default: "ASL",
  })
  @IsString()
  @IsOptional()
  signLanguage?: string;

  @ApiPropertyOptional({
    description:
      "Extended caption/avatar/translation/audio/reading styling (validated, persisted as JSON).",
    type: CustomProfileDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomProfileDto)
  customProfile?: CustomProfileDto;

  @ApiPropertyOptional({
    description: "Shorthand toggle mapped to the captions channel.",
  })
  @IsOptional()
  @IsBoolean()
  captionsEnabled?: boolean;

  @ApiPropertyOptional({
    description: "Shorthand toggle mapped to the avatar channel.",
  })
  @IsOptional()
  @IsBoolean()
  avatarEnabled?: boolean;
}
