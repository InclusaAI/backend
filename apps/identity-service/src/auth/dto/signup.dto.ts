import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from "class-validator";

export class SignUpDto {
  @ApiProperty({
    example: "test@example.com",
    description: "User email address",
  })
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @ApiProperty({
    example: "password123",
    description: "User password (at least 8 characters)",
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(8)
  password!: string;

  @ApiProperty({
    example: "John Doe",
    description: "User full name",
    required: false,
  })
  // @IsOptional() is required for a genuinely optional field: without it
  // class-validator rejects a payload that omits `name`, contradicting both
  // the `required: false` in the OpenAPI schema and the optional TS type.
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({
    enum: ["presenter", "audience"],
    example: "presenter",
    description:
      "Account type for the onboarding flow. 'admin' cannot be self-provisioned; it is assigned out of band.",
  })
  @IsOptional()
  @IsIn(["presenter", "audience"])
  role?: "presenter" | "audience";

  @ApiPropertyOptional({
    enum: ["individual", "organization"],
    example: "organization",
    description: "Choose Workspace step: an individual workspace or a team organization.",
  })
  @IsOptional()
  @IsIn(["individual", "organization"])
  workspaceType?: "individual" | "organization";

  @ApiPropertyOptional({
    example: "Ahmed's Workspace",
    description: "Organization name when workspaceType is 'organization'. Defaults to \"<name>'s Workspace\".",
  })
  @IsOptional()
  @IsString()
  workspaceName?: string;
}
