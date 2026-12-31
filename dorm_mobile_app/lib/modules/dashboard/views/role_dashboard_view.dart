import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../../core/auth/role_permissions.dart';
import '../../../core/network/api_client.dart';
import '../../../services/connectivity_service.dart';
import '../../../services/offline_sync_ui.dart';
import '../../../widgets/profile_avatar.dart';
import '../controllers/role_dashboard_controller.dart';

/// Role-aware dashboard shell for every management/duty role
/// (ADMIN, DIRECTOR, SUPERVISOR, ATTENDANCE_OFFICER).
///
/// All KPI values come from `GET /dashboard/role`, which the backend scopes to
/// the signed-in role. The module grid only shows shortcuts the role is
/// authorized to open (see [RolePermissions]).
class RoleDashboardView extends StatelessWidget {
  final RoleDashboardController controller;
  final String? email;
  final String? avatarUrl;
  final ApiClient? apiClient;
  final void Function(String moduleKey)? onOpenModule;
  final VoidCallback? onLogout;

  const RoleDashboardView({
    super.key,
    required this.controller,
    this.email,
    this.avatarUrl,
    this.apiClient,
    this.onOpenModule,
    this.onLogout,
  });

  static const Map<String, (String, IconData)> _moduleMeta = {
    'dashboard': ('Dashboard', Icons.dashboard_outlined),
    'students': ('Students', Icons.people_outline),
    'student_import': ('Student Import', Icons.upload_file),
    'departments': ('Departments', Icons.account_tree_outlined),
    'buildings': ('Buildings', Icons.apartment_outlined),
    'rooms': ('Rooms & Beds', Icons.meeting_room_outlined),
    'allocation': ('Room Allocation', Icons.bed),
    'attendance': ('Attendance', Icons.how_to_reg_outlined),
    'leaves': ('Leave Requests', Icons.event_busy_outlined),
    'clearance': ('Clearance', Icons.fact_check),
    'maintenance': ('Maintenance', Icons.build_outlined),
    'announcements': ('Announcements', Icons.campaign_outlined),
    'complaints': ('Complaints', Icons.report_problem_outlined),
    'reports': ('Reports', Icons.assessment_outlined),
    'users': ('Users', Icons.people_alt_outlined),
    'audit': ('Audit Logs', Icons.history),
    'notifications': ('Notifications', Icons.notifications_outlined),
    'settings': ('Settings', Icons.settings_outlined),
  };

  static IconData _iconForKpi(String key) {
    switch (key) {
      case 'totalStudents':
      case 'scopedStudents':
      case 'assignedStudents':
        return Icons.groups;
      case 'allocatedStudents':
      case 'myAllocations':
        return Icons.check_circle_outline;
      case 'pendingAllocation':
        return Icons.hourglass_top;
      case 'availableBeds':
      case 'totalCapacity':
        return Icons.bed_outlined;
      case 'activeUsers':
        return Icons.verified_user_outlined;
      case 'pendingClearances':
      case 'pendingLeaves':
        return Icons.fact_check;
      case 'openComplaints':
      case 'myComplaints':
        return Icons.report_problem_outlined;
      case 'openMaintenance':
      case 'myMaintenance':
        return Icons.build_outlined;
      case 'activeAttendanceSessions':
      case 'openAttendanceSessions':
      case 'openSessions':
      case 'sessionsToday':
      case 'totalSessions':
      case 'myAttendance':
        return Icons.how_to_reg_outlined;
      case 'auditEventsToday':
        return Icons.history;
      case 'myLeaves':
        return Icons.event_busy_outlined;
      default:
        return Icons.insights_outlined;
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final role = controller.role;
    final roleLabel = RolePermissions.label(role);

    return Scaffold(
      appBar: AppBar(
        title: Text('$roleLabel Dashboard'),
        actions: [
          if (Get.isRegistered<ConnectivityService>()) ...[
            const Padding(
              padding: EdgeInsets.only(right: 4),
              child: OfflineStatusChip(),
            ),
          ],
          IconButton(
            tooltip: 'Refresh',
            onPressed: controller.load,
            icon: const Icon(Icons.refresh),
          ),
          if (onLogout != null)
            IconButton(
              tooltip: 'Sign out',
              onPressed: onLogout,
              icon: const Icon(Icons.logout),
            ),
        ],
      ),
      body: Column(
        children: [
          if (Get.isRegistered<ConnectivityService>())
            const OfflineSyncBanner(),
          Expanded(
            child: RefreshIndicator(
              onRefresh: controller.load,
              child: Obx(() {
                if (controller.isLoading.value &&
                    controller.data.value == null) {
                  return const Center(child: CircularProgressIndicator());
                }
                if (controller.error.value != null &&
                    controller.data.value == null) {
                  return ListView(
                    padding: const EdgeInsets.all(16),
                    children: [
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Could not load dashboard',
                                style: theme.textTheme.titleMedium,
                              ),
                              const SizedBox(height: 6),
                              Text(
                                controller.error.value!,
                                style: theme.textTheme.bodySmall,
                              ),
                              const SizedBox(height: 10),
                              FilledButton.tonal(
                                onPressed: controller.load,
                                child: const Text('Retry'),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  );
                }
                final d = controller.data.value;
                if (d == null) {
                  return ListView(
                    padding: const EdgeInsets.all(16),
                    children: const [Text('No dashboard data yet.')],
                  );
                }

                // Only offer shortcuts the role is permitted to open.
                final shortcuts = d.shortcuts.isNotEmpty
                    ? d.shortcuts
                          .where((s) => RolePermissions.canAccess(role, s))
                          .toList()
                    : RolePermissions.modulesFor(role).toList();

                return ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    _ProfileHeader(
                      email: email,
                      avatarUrl: avatarUrl,
                      apiClient: apiClient,
                      roleLabel: roleLabel,
                      roleCode: role,
                    ),
                    const SizedBox(height: 14),
                    Wrap(
                      spacing: 12,
                      runSpacing: 12,
                      children: d.kpis
                          .map(
                            (k) =>
                                _RoleKpiCard(kpi: k, icon: _iconForKpi(k.key)),
                          )
                          .toList(),
                    ),
                    if (d.occupancy != null) ...[
                      const SizedBox(height: 16),
                      _OccupancyCard(occupancy: d.occupancy!),
                    ],
                    const SizedBox(height: 20),
                    Text('Modules', style: theme.textTheme.titleMedium),
                    const SizedBox(height: 8),
                    GridView.builder(
                      shrinkWrap: true,
                      physics: const NeverScrollableScrollPhysics(),
                      itemCount: shortcuts.length,
                      gridDelegate:
                          const SliverGridDelegateWithMaxCrossAxisExtent(
                            maxCrossAxisExtent: 260,
                            mainAxisExtent: 64,
                            crossAxisSpacing: 10,
                            mainAxisSpacing: 10,
                          ),
                      itemBuilder: (context, index) {
                        final key = shortcuts[index];
                        final meta = _moduleMeta[key];
                        final label = meta?.$1 ?? key;
                        final icon = meta?.$2 ?? Icons.extension_outlined;
                        return Card(
                          child: InkWell(
                            borderRadius: BorderRadius.circular(12),
                            onTap: () => onOpenModule?.call(key),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 12,
                              ),
                              child: Row(
                                children: [
                                  Icon(icon, color: theme.colorScheme.primary),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Text(
                                      label,
                                      style: theme.textTheme.titleSmall,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                  ],
                );
              }),
            ),
          ),
        ],
      ),
    );
  }
}

class _ProfileHeader extends StatelessWidget {
  final String? email;
  final String? avatarUrl;
  final ApiClient? apiClient;
  final String roleLabel;
  final String roleCode;

  const _ProfileHeader({
    this.email,
    this.avatarUrl,
    this.apiClient,
    required this.roleLabel,
    required this.roleCode,
  });

  @override
  Widget build(BuildContext context) {
    return Card(
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: Theme.of(context).colorScheme.outlineVariant),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Row(
          children: [
            ProfileAvatar(
              label: email ?? roleLabel,
              avatarUrl: avatarUrl,
              apiClient: apiClient,
              uploadPath: '/auth/me/avatar',
              fieldName: 'file',
              size: 56,
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    (email == null || email!.trim().isEmpty)
                        ? roleLabel
                        : email!.trim(),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.titleMedium
                        ?.copyWith(fontWeight: FontWeight.w700),
                  ),
                  const SizedBox(height: 4),
                  Text('Role: $roleLabel ($roleCode)'),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _RoleKpiCard extends StatelessWidget {
  final RoleKpi kpi;
  final IconData icon;

  const _RoleKpiCard({required this.kpi, required this.icon});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final accent = theme.colorScheme.primary;
    final display = kpi.value is double
        ? kpi.value.toStringAsFixed(1)
        : '${kpi.value}';
    return SizedBox(
      width: 170,
      child: Card(
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(color: theme.colorScheme.outlineVariant),
        ),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, size: 20, color: accent),
              const SizedBox(height: 8),
              Text(
                display,
                style: theme.textTheme.headlineSmall?.copyWith(
                  fontWeight: FontWeight.w700,
                  color: accent,
                ),
              ),
              Text(
                kpi.label,
                style: theme.textTheme.bodySmall,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _OccupancyCard extends StatelessWidget {
  final RoleOccupancy occupancy;
  const _OccupancyCard({required this.occupancy});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final pct = occupancy.bedOccupancyPercentage.clamp(0, 100).toDouble();
    return Card(
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: theme.colorScheme.outlineVariant),
      ),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Dormitory Occupancy', style: theme.textTheme.titleSmall),
            const SizedBox(height: 12),
            ClipRRect(
              borderRadius: BorderRadius.circular(6),
              child: LinearProgressIndicator(
                value: pct / 100,
                minHeight: 10,
                backgroundColor: theme.colorScheme.primaryContainer,
              ),
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 18,
              runSpacing: 6,
              children: [
                Text('Occupied: ${occupancy.occupiedBeds}'),
                Text('Available: ${occupancy.availableBeds}'),
                Text('Capacity: ${occupancy.totalBeds}'),
                Text(
                  'Allocation Completion: '
                  '${occupancy.allocationCompletionPercentage.toStringAsFixed(1)}%',
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
