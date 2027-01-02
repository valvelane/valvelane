import { ApiPropertyOptional } from '@nestjs/swagger';
import { VerificationMode } from '@valvelane/shared';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateEndpointDto {
  @ApiPropertyOptional({ example: 'Paystack Live V2' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional({ enum: VerificationMode })
  @IsOptional()
  @IsEnum(VerificationMode)
  verificationMode?: VerificationMode;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
