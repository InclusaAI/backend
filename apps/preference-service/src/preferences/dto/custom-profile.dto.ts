import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

/**
 * Extended accessibility styling persisted inside `customProfile` (gap §3.1).
 * Every key is optional: clients send the sections they configure (audience
 * preferences screen, presenter Accessibility step) and merging is per-section.
 */

export class CaptionStylingDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoDetectLanguage?: boolean;

  @ApiPropertyOptional({ enum: ["small", "medium", "large"] })
  @IsOptional()
  @IsIn(["small", "medium", "large"])
  fontSize?: string;

  @ApiPropertyOptional({ enum: ["sans", "dyslexic", "mono"] })
  @IsOptional()
  @IsIn(["sans", "dyslexic", "mono"])
  fontFamily?: string;

  @ApiPropertyOptional({ example: "#FFFFFF" })
  @IsOptional()
  @IsString()
  textColor?: string;

  @ApiPropertyOptional({ enum: ["none", "solid", "semi"] })
  @IsOptional()
  @IsIn(["none", "solid", "semi"])
  backgroundStyle?: string;

  @ApiPropertyOptional({ example: "rgba(0, 0, 0, 0.8)" })
  @IsOptional()
  @IsString()
  backgroundColor?: string;

  @ApiPropertyOptional({
    enum: ["bottom-center", "top-center", "bottom-left", "bottom-right", "docked-side"],
  })
  @IsOptional()
  @IsIn(["bottom-center", "top-center", "bottom-left", "bottom-right", "docked-side"])
  position?: string;
}

export class AvatarStylingDto {
  @ApiPropertyOptional({ enum: ["ai-avatar", "human-interpreter"] })
  @IsOptional()
  @IsIn(["ai-avatar", "human-interpreter"])
  serviceType?: string;

  @ApiPropertyOptional({ enum: ["asl", "bsl", "is", "nsl"], example: "asl" })
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.toLowerCase() : value))
  @IsIn(["asl", "ase", "bsl", "is", "nsl"])
  signLanguage?: string;

  @ApiPropertyOptional({ enum: ["neutral", "light", "medium", "dark"] })
  @IsOptional()
  @IsIn(["neutral", "light", "medium", "dark"])
  skinTone?: string;

  @ApiPropertyOptional({ example: "#1E40AF" })
  @IsOptional()
  @IsString()
  clothingColor?: string;

  @ApiPropertyOptional({ example: 1.0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(5)
  handSpeedMultiplier?: number;

  @ApiPropertyOptional({ enum: ["front", "three-quarter"] })
  @IsOptional()
  @IsIn(["front", "three-quarter"])
  cameraAngle?: string;

  @ApiPropertyOptional({
    enum: ["bottom-right", "bottom-left", "side-by-side", "floating"],
  })
  @IsOptional()
  @IsIn(["bottom-right", "bottom-left", "side-by-side", "floating"])
  dockPosition?: string;

  @ApiPropertyOptional({ enum: ["small", "medium", "large"] })
  @IsOptional()
  @IsIn(["small", "medium", "large"])
  size?: string;
}

export class TranslationConfigDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ example: "en" })
  @IsOptional()
  @IsString()
  sourceLanguage?: string;

  @ApiPropertyOptional({ type: [String], example: ["Hausa", "French", "Arabic"] })
  @IsOptional()
  @IsString({ each: true })
  targetLanguages?: string[];
}

export class AudioEnhancementDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ example: 70, minimum: 0, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  noiseReduction?: number;

  @ApiPropertyOptional({ example: 75, minimum: 0, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  voiceClarity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  automaticGain?: boolean;
}

export class ReadingAndVisualAssistanceDto {
  @ApiPropertyOptional({ example: "Medium" })
  @IsOptional()
  @IsString()
  textEnlargement?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  highContrast?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  simplifiedCaptions?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  readingMode?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  reducedMotion?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  colorBlindSupport?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  focusIndicators?: boolean;
}

export class CustomProfileDto {
  @ApiPropertyOptional({ type: CaptionStylingDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CaptionStylingDto)
  captionStyling?: CaptionStylingDto;

  @ApiPropertyOptional({ type: AvatarStylingDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AvatarStylingDto)
  avatarStyling?: AvatarStylingDto;

  @ApiPropertyOptional({ type: TranslationConfigDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TranslationConfigDto)
  translationConfig?: TranslationConfigDto;

  @ApiPropertyOptional({ type: AudioEnhancementDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AudioEnhancementDto)
  audioEnhancement?: AudioEnhancementDto;

  @ApiPropertyOptional({ type: ReadingAndVisualAssistanceDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ReadingAndVisualAssistanceDto)
  readingAndVisualAssistance?: ReadingAndVisualAssistanceDto;
}
