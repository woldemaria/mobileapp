// Single DTO source for the password-reset flow. The original
// reset-password.dto.ts now simply re-exports these definitions.
export {
  ForgotPasswordDto,
  ResendResetOtpDto,
  VerifyResetOtpDto,
  ResetPasswordDto,
  ChangePasswordDto,
  PASSWORD_STRENGTH_REGEX,
  PASSWORD_STRENGTH_MESSAGE,
} from './password-reset.dto.js';
