import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsOptional, IsString, Min } from "class-validator";

/** Body of POST /sessions/{id}/slides/current. */
export class UpdateCurrentSlideDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  slideIndex: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  totalSlides?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  slideUrl?: string;
}

/** Body of POST /sessions/{id}/scenes/current. */
export class UpdateCurrentSceneDto {
  @ApiProperty({
    enum: ["camera-full", "slides-pip", "split-interpreter", "whiteboard"],
  })
  @IsString()
  scene: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  cameraEnabled?: boolean;
}

/** Body of POST /sessions/{id}/lower-third. */
export class UpdateLowerThirdDto {
  @ApiProperty()
  @IsBoolean()
  enabled: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  speakerName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  speakerRole?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  organization?: string;
}
