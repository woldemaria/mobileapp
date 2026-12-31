import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { MustChangePasswordGuard } from './auth/must-change-password.guard.js';
import { AuthModule } from './auth/auth.module.js';
import { DepartmentsModule } from './departments/departments.module.js';
import { UsersModule } from './users/users.module.js';
import { StudentsModule } from './students/students.module.js';
import { DormitoryModule } from './dormitory/dormitory.module.js';
import { AllocationsModule } from './allocations/allocations.module.js';
import { AttendanceModule } from './attendance/attendance.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { LeavesModule } from './leaves/leaves.module.js';
import { ClearanceModule } from './clearance/clearance.module.js';
import { MaintenanceModule } from './maintenance/maintenance.module.js';
import { ComplaintsModule } from './complaints/complaints.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { SyncModule } from './sync/sync.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    JwtModule.register({}),
    PrismaModule,
    AuthModule,
    UsersModule,
    DepartmentsModule,
    StudentsModule,
    DormitoryModule,
    AllocationsModule,
    AttendanceModule,
    NotificationsModule,
    LeavesModule,
    ClearanceModule,
    MaintenanceModule,
    ComplaintsModule,
    ReportsModule,
    SettingsModule,
    SyncModule,
    DashboardModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_GUARD, useClass: MustChangePasswordGuard },
  ],
})
export class AppModule {}
