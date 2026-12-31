import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { CreateAnnouncementDto } from './dto/create-announcement.dto.js';
import { RegisterDeviceTokenDto } from './dto/register-device-token.dto.js';
import { NotificationsService } from './notifications.service.js';

@ApiTags('Announcements & Notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Roles('ADMIN', 'SUPERVISOR')
  @Post('announcements')
  createAnnouncement(
    @Body() dto: CreateAnnouncementDto,
    @Req() req: { user: { userId: string } },
  ) {
    return this.service.createAnnouncement(dto, req.user.userId);
  }

  @Get('announcements')
  listAnnouncements() {
    return this.service.listAnnouncements();
  }

  @Get('notifications')
  listMyNotifications(@Req() req: { user: { userId: string } }) {
    return this.service.listUserNotifications(req.user.userId);
  }

  @Patch('notifications/:id/read')
  markRead(@Param('id') id: string, @Req() req: { user: { userId: string } }) {
    return this.service.markAsRead(id, req.user.userId);
  }

  @Patch('notifications/read-all')
  markAllRead(@Req() req: { user: { userId: string } }) {
    return this.service.markAllAsRead(req.user.userId);
  }

  @Post('notifications/device-token')
  registerDeviceToken(
    @Body() dto: RegisterDeviceTokenDto,
    @Req() req: { user: { userId: string } },
  ) {
    return this.service.registerDeviceToken(req.user.userId, dto);
  }

  @Delete('notifications/device-token/:token')
  unregisterDeviceToken(
    @Param('token') token: string,
    @Req() req: { user: { userId: string } },
  ) {
    return this.service.unregisterDeviceToken(req.user.userId, token);
  }
}
