import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  /**
   * Login identifier: either the registered university email address or the
   * Student ID (for student accounts). The service resolves whichever matches.
   * `identifier` is accepted as an alias for clients that prefer that name.
   */
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  email!: string;

  @IsString()
  @MinLength(6)
  password!: string;
}