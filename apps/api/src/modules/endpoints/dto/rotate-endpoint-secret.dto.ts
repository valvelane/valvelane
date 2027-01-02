import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class RotateEndpointSecretDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  immediate?: boolean;

  @ApiPropertyOptional({ example: 'new_provider_secret' })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(512)
  signingSecret?: string;
}
