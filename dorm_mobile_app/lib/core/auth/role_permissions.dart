/// Single source of truth for role-based navigation and module access in the
/// Flutter app. Mirrors the backend `@Roles(...)` guards (see the NestJS
/// controllers) so a user only sees and can open the modules they are
/// authorized for. This is UX only — the backend remains the authority and
/// still rejects unauthorized requests with 403.
class RolePermissions {
  RolePermissions._();

  static const String admin = 'ADMIN';
  static const String director = 'DIRECTOR';
  static const String supervisor = 'SUPERVISOR';
  static const String proctor = 'PROCTOR';
  static const String attendanceOfficer = 'ATTENDANCE_OFFICER';
  static const String student = 'STUDENT';

  static const Set<String> allRoles = {
    admin,
    director,
    supervisor,
    proctor,
    attendanceOfficer,
    student,
  };

  static String normalize(String? role) => (role ?? '').trim().toUpperCase();

  /// A human-friendly label for a role.
  static String label(String? role) {
    switch (normalize(role)) {
      case admin:
        return 'Administrator';
      case director:
        return 'Director';
      case supervisor:
        return 'Supervisor';
      case proctor:
        return 'Proctor';
      case attendanceOfficer:
        return 'Attendance Officer';
      case student:
        return 'Student';
      default:
        return 'User';
    }
  }

  /// Module keys each role may open (navigation & dashboard shortcuts).
  /// Derived from the backend role guards:
  ///   - ADMIN: everything
  ///   - DIRECTOR: dormitory, allocations, attendance, maintenance, reports,
  ///     announcements, notifications, complaints
  ///   - SUPERVISOR: buildings/rooms, allocations, attendance, leaves,
  ///     clearance, complaints, maintenance, announcements, notifications,
  ///     students (view/update), reports
  ///   - PROCTOR: assigned students, allocations (view), attendance (close),
  ///     complaints (progress), maintenance, notifications, announcements
  ///   - ATTENDANCE_OFFICER: attendance only (+ own notifications/settings)
  ///   - STUDENT: own dashboard, allocation details, leaves, maintenance,
  ///     complaints, attendance history, notifications, settings
  static const Map<String, Set<String>> _modules = {
    admin: {
      'dashboard',
      'students',
      'student_import',
      'departments',
      'buildings',
      'rooms',
      'allocation',
      'attendance',
      'leaves',
      'clearance',
      'maintenance',
      'announcements',
      'complaints',
      'reports',
      'users',
      'audit',
      'notifications',
      'import_export',
      'settings',
    },
    director: {
      'dashboard',
      'buildings',
      'rooms',
      'allocation',
      'attendance',
      'maintenance',
      'reports',
      'announcements',
      'notifications',
      'complaints',
      'settings',
    },
    supervisor: {
      'dashboard',
      'students',
      'buildings',
      'rooms',
      'allocation',
      'attendance',
      'leaves',
      'clearance',
      'complaints',
      'maintenance',
      'announcements',
      'notifications',
      'reports',
      'settings',
    },
    proctor: {
      'dashboard',
      'students',
      'allocation',
      'attendance',
      'complaints',
      'maintenance',
      'announcements',
      'notifications',
      'settings',
    },
    attendanceOfficer: {'dashboard', 'attendance', 'notifications', 'settings'},
    student: {
      'dashboard',
      'allocation',
      'leaves',
      'maintenance',
      'complaints',
      'attendance',
      'notifications',
      'settings',
    },
  };

  static Set<String> modulesFor(String? role) {
    final r = normalize(role);
    return _modules[r] ?? const {'dashboard', 'settings'};
  }

  static bool canAccess(String? role, String moduleKey) =>
      modulesFor(role).contains(moduleKey);

  /// Admin-level roles that use the general management shell (not the
  /// dedicated proctor/student shells).
  static bool usesManagementShell(String? role) {
    final r = normalize(role);
    return r == admin || r == director || r == supervisor;
  }

  static bool usesProctorShell(String? role) => normalize(role) == proctor;

  static bool usesStudentShell(String? role) => normalize(role) == student;

  /// Bottom navigation tabs for a role (subset of modules).
  /// Ordered by priority; only accessible modules are included.
  static List<String> bottomTabsFor(String? role) {
    final r = normalize(role);
    if (r == student) return const ['dashboard', 'allocation', 'settings'];
    if (r == proctor) {
      return const ['dashboard', 'students', 'allocation', 'settings'];
    }
    if (r == attendanceOfficer) {
      return const ['dashboard', 'attendance', 'settings'];
    }
    if (r == director) {
      return const ['dashboard', 'allocation', 'settings'];
    }
    return const ['dashboard', 'allocation', 'clearance', 'settings'];
  }
}
