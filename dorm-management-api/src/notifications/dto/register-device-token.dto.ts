import { IsIn, IsOptional, IsString, MinLength } from 'class-validator';

export class RegisterDeviceTokenDto {
  @IsString()
  @MinLength(10)
  token!: string;

  @IsOptional()
  @IsIn(['ANDROID', 'IOS', 'WEB', 'LINUX', 'WINDOWS', 'MACOS'])
  platform?: string;
}
