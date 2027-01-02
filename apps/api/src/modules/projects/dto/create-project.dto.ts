import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUrl, MaxLength, MinLength } from 'class-validator';

export class CreateProjectDto {
  @ApiProperty({ example: 'Billing Service' })
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional({ example: 'https://hooks.slack.com/services/T00/B00/XXX' })
  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(2048)
  alertWebhookUrl?: string;
}
