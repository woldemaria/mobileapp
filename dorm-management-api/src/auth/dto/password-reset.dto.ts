import { Transform } from 'class-transformer';
import { IsEmail, IsString, Length, Matches, MaxLength } from 'class-validator';

/** Shared password strength rule: >=8 chars, upper, lower, digit. */
export const PASSWORD_STRENGTH_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,128}$/;
export const PASSWORD_STRENGTH_MESSAGE =
  'Password must be at least 8 characters and include uppercase, lowercase and a number';

export class ForgotPasswordDto {
  @IsEmail()
  @MaxLength(160)
  email!: string;
}

export class ResendResetOtpDto {
  @IsEmail()
  @MaxLength(160)
  email!: string;
}

export class VerifyResetOtpDto {
  @IsEmail()
  @MaxLength(160)
  email!: string;

  @Transform(({ value }) => String(value ?? '').trim())
  @IsString()
  @Length(6, 6, { message: 'OTP must be 6 digits' })
  @Matches(/^\d{6}$/, { message: 'OTP must be 6 digits' })
  otp!: string;
}

export class ResetPasswordDto {
  @IsString()
  @Length(16, 256)
  token!: string;

  @IsString()
  @Matches(PASSWORD_STRENGTH_REGEX, { message: PASSWORD_STRENGTH_MESSAGE })
  password!: string;

  @IsString()
  confirmPassword!: string;
}

export class ChangePasswordDto {
  @IsString()
  @MaxLength(128)
  currentPassword!: string;

  @IsString()
  @Matches(PASSWORD_STRENGTH_REGEX, { message: PASSWORD_STRENGTH_MESSAGE })
  newPassword!: string;

  @IsString()
  confirmPassword!: string;
}
