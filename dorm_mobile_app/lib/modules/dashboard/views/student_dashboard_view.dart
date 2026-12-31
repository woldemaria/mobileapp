import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../controllers/role_dashboard_controller.dart';

class StudentDashboardView extends StatelessWidget {
  final String email;
  final String role;
  final String? avatarUrl;
  final VoidCallback onLogout;
  final VoidCallback onOpenLeaves;
  final VoidCallback onOpenMaintenance;
  final VoidCallback onOpenComplaints;
  final VoidCallback onOpenAttendance;
  final VoidCallback? onOpenMyRoom;
  final VoidCallback? onEditAvatar;
  final RoleDashboardController? dashboardController;

  const StudentDashboardView({
    super.key,
    required this.email,
    required this.role,
    this.avatarUrl,
    required this.onLogout,
    required this.onOpenLeaves,
    required this.onOpenMaintenance,
    required this.onOpenComplaints,
    required this.onOpenAttendance,
    this.onOpenMyRoom,
    this.onEditAvatar,
    this.dashboardController,
  });

  String _initials(String rawEmail) {
    final clean = rawEmail.trim();
    if (clean.isEmpty) return 'S';
    final local = clean.contains('@') ? clean.split('@').first : clean;
    final parts = local
        .split(RegExp(r'[._\-+ ]+'))
        .where((p) => p.isNotEmpty)
        .toList();
    if (parts.isEmpty) return 'S';
    if (parts.length == 1) return parts.first.substring(0, 1).toUpperCase();
    return '${parts.first[0]}${parts.last[0]}'.toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final displayEmail = email.trim().isEmpty
        ? 'Student Account'
        : email.trim();
    final url = avatarUrl?.trim() ?? '';
    final hasNetworkAvatar =
        url.startsWith('http://') || url.startsWith('https://');

    return Scaffold(
      backgroundColor: scheme.surface,
      appBar: AppBar(
        title: const Text(
          'Student Dashboard',
          style: TextStyle(fontWeight: FontWeight.w600),
        ),
        actions: [
          IconButton(
            onPressed: onLogout,
            icon: const Icon(Icons.logout_rounded),
            tooltip: 'Logout',
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          Card(
            elevation: 0,
            color: scheme.primaryContainer,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(18),
            ),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                children: [
                  Stack(
                    clipBehavior: Clip.none,
                    children: [
                      SizedBox(
                        width: 60,
                        height: 60,
                        child: ClipOval(
                          child: hasNetworkAvatar
                              ? Image.network(
                                  url,
                                  fit: BoxFit.cover,
                                  loadingBuilder: (context, child, progress) {
                                    if (progress == null) return child;
                                    return _AvatarFallback(
                                      initials: _initials(displayEmail),
                                      bg: scheme.primary,
                                      fg: scheme.onPrimary,
                                    );
                                  },
                                  errorBuilder: (context, error, stackTrace) =>
                                      _AvatarFallback(
                                        initials: _initials(displayEmail),
                                        bg: scheme.primary,
                                        fg: scheme.onPrimary,
                                      ),
                                )
                              : _AvatarFallback(
                                  initials: _initials(displayEmail),
                                  bg: scheme.primary,
                                  fg: scheme.onPrimary,
                                ),
                        ),
                      ),
                      if (onEditAvatar != null)
                        Positioned(
                          right: -2,
                          bottom: -2,
                          child: Material(
                            color: scheme.surface,
                            shape: const CircleBorder(),
                            elevation: 1,
                            child: InkWell(
                              customBorder: const CircleBorder(),
                              onTap: onEditAvatar,
                              child: Padding(
                                padding: const EdgeInsets.all(5),
                                child: Icon(
                                  Icons.camera_alt_rounded,
                                  size: 15,
                                  color: scheme.primary,
                                ),
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          displayEmail,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.titleMedium
                              ?.copyWith(
                                fontWeight: FontWeight.w700,
                                color: scheme.onPrimaryContainer,
                              ),
                        ),
                        const SizedBox(height: 6),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 3,
                          ),
                          decoration: BoxDecoration(
                            color: scheme.surface,
                            borderRadius: BorderRadius.circular(999),
                          ),
                          child: Text(
                            'Role: $role',
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(
                                  fontWeight: FontWeight.w700,
                                  color: scheme.primary,
                                ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 18),
          if (dashboardController != null)
            Obx(() {
              final d = dashboardController!.data.value;
              if (dashboardController!.isLoading.value && d == null) {
                return const Padding(
                  padding: EdgeInsets.symmetric(vertical: 12),
                  child: Center(child: CircularProgressIndicator()),
                );
              }
              if (d == null || d.kpis.isEmpty) {
                return const SizedBox.shrink();
              }
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'My Activity',
                    style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                          color: scheme.onSurfaceVariant,
                        ),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 10,
                    runSpacing: 10,
                    children: [
                      for (final k in d.kpis)
                        Container(
                          width: 110,
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: scheme.surfaceContainerHighest,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: scheme.outlineVariant),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                '${k.value}',
                                style: Theme.of(context)
                                    .textTheme
                                    .titleLarge
                                    ?.copyWith(
                                      fontWeight: FontWeight.w800,
                                      color: scheme.primary,
                                    ),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                k.label,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.bodySmall,
                              ),
                            ],
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 18),
                ],
              );
            }),
          Text(
            'Services',
            style: Theme.of(context).textTheme.titleSmall?.copyWith(
              fontWeight: FontWeight.w700,
              color: scheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: 8),
          _ServiceTile(
            icon: Icons.bed_rounded,
            title: 'My Room & Allocation',
            subtitle: 'View assigned block, room, and bed',
            onTap: onOpenMyRoom,
          ),
          _ServiceTile(
            icon: Icons.fact_check_rounded,
            title: 'Attendance',
            subtitle: 'View roll-call and attendance records',
            onTap: onOpenAttendance,
          ),
          _ServiceTile(
            icon: Icons.event_available_rounded,
            title: 'Leave / Exeat Requests',
            subtitle: 'Submit and track campus leave passes',
            onTap: onOpenLeaves,
          ),
          _ServiceTile(
            icon: Icons.build_rounded,
            title: 'Maintenance Requests',
            subtitle: 'Report room repairs and track progress',
            onTap: onOpenMaintenance,
          ),
          _ServiceTile(
            icon: Icons.report_problem_rounded,
            title: 'Complaints',
            subtitle: 'Submit and review dormitory issues',
            onTap: onOpenComplaints,
          ),
        ],
      ),
    );
  }
}

class _AvatarFallback extends StatelessWidget {
  final String initials;
  final Color bg;
  final Color fg;

  const _AvatarFallback({
    required this.initials,
    required this.bg,
    required this.fg,
  });

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: bg,
      child: Center(
        child: Text(
          initials,
          style: TextStyle(
            color: fg,
            fontSize: 20,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
    );
  }
}

class _ServiceTile extends StatelessWidget {
  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback? onTap;

  const _ServiceTile({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final enabled = onTap != null;

    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Card(
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(color: scheme.outlineVariant),
        ),
        child: ListTile(
          contentPadding: const EdgeInsets.symmetric(
            horizontal: 14,
            vertical: 6,
          ),
          leading: CircleAvatar(
            backgroundColor: scheme.secondaryContainer,
            foregroundColor: scheme.onSecondaryContainer,
            child: Icon(icon),
          ),
          title: Text(
            title,
            style: TextStyle(
              fontWeight: FontWeight.w600,
              color: enabled ? scheme.onSurface : scheme.onSurfaceVariant,
            ),
          ),
          subtitle: Text(subtitle),
          trailing: Icon(
            Icons.chevron_right_rounded,
            color: scheme.onSurfaceVariant,
          ),
          onTap: onTap,
        ),
      ),
    );
  }
}
