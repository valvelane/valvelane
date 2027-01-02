import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class UpdateRouteDto {
  @ApiProperty({ example: false })
  @IsBoolean()
  isActive!: boolean;
}
