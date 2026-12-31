import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles, UserRole } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { CreateComplaintDto } from './dto/create-complaint.dto.js';
import { ResolveComplaintDto } from './dto/resolve-complaint.dto.js';
import {
  AssignComplaintDto,
  ComplaintFeedbackDto,
  ComplaintProgressDto,
} from './dto/complaint-workflow.dto.js';
import { ComplaintsService } from './complaints.service.js';
import { runSql } from '../prisma/db-queries.js';

@ApiTags('Complaints')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('complaints')
export class ComplaintsController {
  constructor(private readonly service: ComplaintsService) {}

  @Roles('STUDENT', 'ADMIN', 'SUPERVISOR')
  @Post()
  create(
    @Body() dto: CreateComplaintDto,
    @Req() req: { user?: { userId?: string; sub?: string; id?: string; role?: UserRole } },
  ) {
    const user = req.user;
    return this.service.create(dto, {
      userId: user?.userId ?? user?.sub ?? user?.id,
      role: user?.role,
    });
  }

  @Roles('STUDENT', 'ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  @Get()
  list(@Req() req: { user: { userId?: string; sub?: string; id?: string; role: UserRole } }) {
    const userId = req.user?.userId ?? req.user?.sub ?? req.user?.id;
    return this.service.list(userId, req.user?.role);
  }

  @Roles('ADMIN', 'SUPERVISOR')
  @Patch(':id/resolve')
  resolve(@Param('id') id: string, @Body() dto: ResolveComplaintDto) {
    return this.service.resolve(id, dto);
  }

  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  @Get(':id')
  getOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Roles('ADMIN', 'SUPERVISOR')
  @Post(':id/assign')
  assign(
    @Param('id') id: string,
    @Body() dto: AssignComplaintDto,
    @Req() req: { user: { userId?: string; sub?: string; id?: string } },
  ) {
    const actor = req.user?.userId ?? req.user?.sub ?? req.user?.id ?? '';
    return this.service.assign(id, dto, actor);
  }

  @Roles('ADMIN', 'SUPERVISOR', 'PROCTOR')
  @Patch(':id/progress')
  updateProgress(@Param('id') id: string, @Body() dto: ComplaintProgressDto) {
    return this.service.updateProgress(id, dto);
  }

  @Roles('STUDENT', 'ADMIN', 'SUPERVISOR')
  @Post(':id/feedback')
  async addFeedback(
    @Param('id') id: string,
    @Body() dto: ComplaintFeedbackDto,
    @Req() req: { user: { userId?: string; sub?: string; id?: string; role: UserRole } },
  ) {
    let actorStudentId: string | null = null;
    if (req.user?.role === 'STUDENT') {
      const uid = req.user?.userId ?? req.user?.sub ?? req.user?.id;
      const rows = await runSql(
        `SELECT id FROM students WHERE user_id = $1::uuid LIMIT 1`,
        [uid],
      );
      actorStudentId = rows[0] ? String(rows[0]['id']) : '__none__';
    }
    return this.service.addFeedback(id, dto, actorStudentId);
  }
}
