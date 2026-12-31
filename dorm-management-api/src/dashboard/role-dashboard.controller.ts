import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RoleDashboardService } from './role-dashboard.service.js';

@ApiTags('Dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('dashboard')
export class RoleDashboardController {
  constructor(private readonly service: RoleDashboardService) {}

  /** Role-scoped dashboard metrics for the signed-in user. */
  @Roles(
    'ADMIN',
    'DIRECTOR',
    'SUPERVISOR',
    'PROCTOR',
    'ATTENDANCE_OFFICER',
    'STUDENT',
  )
  @Get('role')
  role(@Req() req: { user: { userId: string; role: string } }) {
    return this.service.forUser(req.user.userId, req.user.role);
  }
}
