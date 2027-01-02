import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, MaxLength } from 'class-validator';

export class ForgotPasswordDto {
  @ApiProperty({ example: 'developer@example.com' })
  @IsEmail()
  @MaxLength(255)
  email!: string;
}
