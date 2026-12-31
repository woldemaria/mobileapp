import { Module } from '@nestjs/common';
import { AllocationsModule } from '../allocations/allocations.module.js';
import { RoleDashboardController } from './role-dashboard.controller.js';
import { RoleDashboardService } from './role-dashboard.service.js';

@Module({
  imports: [AllocationsModule],
  controllers: [RoleDashboardController],
  providers: [RoleDashboardService],
  exports: [RoleDashboardService],
})
export class DashboardModule {}
