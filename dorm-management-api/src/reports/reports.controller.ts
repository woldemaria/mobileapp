import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { ReportsService } from './reports.service.js';

@ApiTags('Reports & Analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly service: ReportsService) {}

  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @Get('overview')
  overview() {
    return this.service.overview();
  }

  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @Get('export')
  @ApiQuery({ name: 'type', enum: ['attendance', 'clearance', 'maintenance', 'occupancy'] })
  @ApiQuery({ name: 'format', enum: ['pdf', 'xlsx'] })
  exportReport(
    @Query('type') type: 'attendance' | 'clearance' | 'maintenance' | 'occupancy',
    @Query('format') format: 'pdf' | 'xlsx',
  ) {
    return this.service.exportReport(type, format);
  }
}
