import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsOptional, IsString } from "class-validator";

/** Body of PATCH /sessions/{id}/display-status, emitted by /display. */
export class UpdateDisplayStatusDto {
  @ApiProperty()
  @IsBoolean()
  open: boolean;

  @ApiProperty()
  @IsBoolean()
  isFullscreen: boolean;

  @ApiProperty({ enum: ["external", "internal", "closed"] })
  @IsIn(["external", "internal", "closed"])
  location: "external" | "internal" | "closed";

  @ApiProperty()
  @IsString()
  deviceLabel: string;

  @ApiProperty()
  @IsString()
  screenLabel: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  resolution?: string;

  @ApiProperty()
  @IsBoolean()
  externalConnected: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  cameraActive?: boolean;

  @ApiPropertyOptional({
    enum: ["local_webcam", "webrtc_subscriber", "paused"],
  })
  @IsOptional()
  @IsIn(["local_webcam", "webrtc_subscriber", "paused"])
  cameraSource?: "local_webcam" | "webrtc_subscriber" | "paused";
}
