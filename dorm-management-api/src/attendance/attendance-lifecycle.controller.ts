import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { AttendanceLifecycleService } from './attendance-lifecycle.service.js';
import {
  CloseAttendanceSessionDto,
  CreateAttendanceSessionDto,
  RecordAttendanceDto,
  ReopenAttendanceSessionDto,
  UpdateAttendanceSessionDto,
  VerifyAttendanceRecordDto,
} from './dto/attendance-lifecycle.dto.js';

type AuthedReq = { user: { userId: string; role: string } };

const num = (v?: string): number | undefined => {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

@ApiTags('Attendance Lifecycle')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('attendance')
export class AttendanceLifecycleController {
  constructor(private readonly service: AttendanceLifecycleService) {}

  // -------------------------------------------------------------------------
  // Session scheduling / management
  // -------------------------------------------------------------------------

  @Post('sessions/schedule')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @ApiOperation({ summary: 'Schedule an attendance session' })
  createSession(@Body() dto: CreateAttendanceSessionDto, @Req() req: AuthedReq) {
    return this.service.createSession(dto, req.user);
  }

  @Patch('sessions/:sessionId/lifecycle')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @ApiOperation({ summary: 'Update a scheduled session or cancel it' })
  updateSession(
    @Param('sessionId') sessionId: string,
    @Body() dto: UpdateAttendanceSessionDto,
    @Req() req: AuthedReq,
  ) {
    return this.service.updateSession(sessionId, dto, req.user);
  }

  @Post('sessions/:sessionId/cancel')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  cancelSession(
    @Param('sessionId') sessionId: string,
    @Body() body: { reason?: string },
    @Req() req: AuthedReq,
  ) {
    return this.service.cancelSession(sessionId, body?.reason, req.user);
  }

  // -------------------------------------------------------------------------
  // Open / close / reopen
  // -------------------------------------------------------------------------

  @Post('sessions/:sessionId/open')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  @ApiOperation({ summary: 'Open a scheduled attendance session (Proctor)' })
  openSession(
    @Param('sessionId') sessionId: string,
    @Body() body: { notes?: string },
    @Req() req: AuthedReq,
  ) {
    return this.service.openSession(sessionId, req.user, body?.notes);
  }

  @Get('sessions/:sessionId/close-summary')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR', 'ATTENDANCE_OFFICER')
  @ApiOperation({ summary: 'Preview the attendance summary before closing' })
  closeSummary(@Param('sessionId') sessionId: string, @Req() req: AuthedReq) {
    return this.service.previewCloseSummary(sessionId, req.user);
  }

  @Post('sessions/:sessionId/close')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  @ApiOperation({ summary: 'Close an open attendance session (transactional)' })
  closeSession(
    @Param('sessionId') sessionId: string,
    @Body() dto: CloseAttendanceSessionDto,
    @Req() req: AuthedReq,
  ) {
    return this.service.closeSession(sessionId, dto ?? {}, req.user);
  }

  @Post('sessions/:sessionId/finalize')
  @Roles('ADMIN', 'DIRECTOR')
  finalizeSession(@Param('sessionId') sessionId: string, @Req() req: AuthedReq) {
    return this.service.finalizeSession(sessionId, req.user);
  }

  @Post('sessions/:sessionId/reopen')
  @Roles('ADMIN', 'DIRECTOR')
  @ApiOperation({ summary: 'Reopen a closed session (admin only, requires reason)' })
  reopenSession(
    @Param('sessionId') sessionId: string,
    @Body() dto: ReopenAttendanceSessionDto,
    @Req() req: AuthedReq,
  ) {
    return this.service.reopenSession(sessionId, dto?.reason ?? '', req.user);
  }

  // -------------------------------------------------------------------------
  // Recording + verification
  // -------------------------------------------------------------------------

  @Post('sessions/:sessionId/records')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR', 'ATTENDANCE_OFFICER')
  @ApiOperation({ summary: 'Record attendance for a student in an open session' })
  recordAttendance(
    @Param('sessionId') sessionId: string,
    @Body() dto: RecordAttendanceDto,
    @Req() req: AuthedReq,
  ) {
    return this.service.recordAttendance(sessionId, dto, req.user);
  }

  @Patch('sessions/:sessionId/records/:recordId/verify')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR', 'ATTENDANCE_OFFICER')
  verifyRecord(
    @Param('sessionId') sessionId: string,
    @Param('recordId') recordId: string,
    @Body() dto: VerifyAttendanceRecordDto,
    @Req() req: AuthedReq,
  ) {
    return this.service.setVerification(
      sessionId,
      recordId,
      dto.verified === true,
      req.user,
    );
  }

  // -------------------------------------------------------------------------
  // Details, history, dashboard
  // -------------------------------------------------------------------------

  @Get('sessions/:sessionId/details')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR', 'ATTENDANCE_OFFICER', 'STUDENT')
  @ApiOperation({ summary: 'Session details, records, officers and audit timeline' })
  details(@Param('sessionId') sessionId: string, @Req() req: AuthedReq) {
    return this.service.getSessionDetails(sessionId, req.user);
  }

  @Get('sessions/history')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR', 'ATTENDANCE_OFFICER', 'STUDENT')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'buildingId', required: false })
  @ApiQuery({ name: 'attendanceType', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  history(
    @Req() req: AuthedReq,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('buildingId') buildingId?: string,
    @Query('attendanceType') attendanceType?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.listSessions(
      { from, to, buildingId, attendanceType, status, search, page: num(page), limit: num(limit) },
      req.user,
    );
  }

  @Get('sessions/active')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR', 'ATTENDANCE_OFFICER')
  activeSession(@Req() req: AuthedReq) {
    return this.service.getActiveSession(req.user);
  }

  @Get('dashboard')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR', 'ATTENDANCE_OFFICER')
  @ApiOperation({ summary: 'Proctor/manager attendance dashboard' })
  dashboard(@Req() req: AuthedReq) {
    return this.service.dashboard(req.user);
  }
}