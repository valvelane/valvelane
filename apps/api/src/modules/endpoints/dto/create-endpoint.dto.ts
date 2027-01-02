import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VerificationMode, WebhookProvider } from '@valvelane/shared';
import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateEndpointDto {
  @ApiProperty({ example: 'Paystack Prod' })
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional({ enum: WebhookProvider, default: WebhookProvider.GENERIC })
  @IsOptional()
  @IsEnum(WebhookProvider)
  provider?: WebhookProvider;

  @ApiPropertyOptional({ enum: VerificationMode, default: VerificationMode.REQUIRED })
  @IsOptional()
  @IsEnum(VerificationMode)
  verificationMode?: VerificationMode;

  @ApiPropertyOptional({ example: 'sk_live_provider_webhook_secret' })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(512)
  signingSecret?: string;
}
