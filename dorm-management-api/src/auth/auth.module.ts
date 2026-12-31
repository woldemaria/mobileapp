import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtStrategy } from './jwt.strategy.js';
import { RolesGuard } from './roles.guard.js';
import { AuthRateLimitGuard } from './auth-rate-limit.guard.js';
import { MailService } from './mail.service.js';

@Module({
  imports: [PassportModule, JwtModule.register({})],
  controllers: [AuthController],
  providers: [AuthService, MailService, AuthRateLimitGuard, JwtStrategy, RolesGuard],
  exports: [AuthService, MailService, RolesGuard],
})
export class AuthModule {}
