import 'package:flutter/material.dart';

import 'views/my_room_allocation_view.dart';

import 'package:flutter/services.dart';

import 'modules/audit/views/audit_logs_view.dart';

import 'package:get/get.dart';

import 'core/theme/theme_controller.dart';
import 'core/auth/role_permissions.dart';
import 'core/storage/database_initializer.dart';

import 'core/network/api_client.dart';
import 'core/storage/local_db.dart';
import 'modules/allocation/controllers/allocation_controller.dart';
import 'modules/allocation/controllers/allocation_management_controller.dart';
import 'modules/accommodations/controllers/accommodations_controller.dart';
import 'modules/accommodations/views/building_dashboard_view.dart';
import 'modules/accommodations/views/maintenance_management_view.dart';
import 'modules/allocation/views/allocation_view.dart';
import 'modules/announcements/controllers/announcements_controller.dart';
import 'modules/announcements/views/announcements_view.dart';
import 'modules/attendance/lifecycle/attendance_lifecycle_controller.dart';
import 'modules/attendance/lifecycle/attendance_dashboard_view.dart';
import 'modules/audit/controllers/audit_logs_controller.dart';
import 'modules/auth/controllers/auth_controller.dart';
import 'modules/auth/views/login_view.dart';
import 'modules/auth/views/must_change_password_view.dart';

import 'modules/clearance/clearance_page.dart';
import 'modules/complaints/controllers/complaints_controller.dart';
import 'modules/complaints/views/complaints_view.dart';
import 'modules/dashboard/controllers/admin_dashboard_controller.dart';
import 'modules/dashboard/controllers/role_dashboard_controller.dart';
import 'modules/dashboard/views/role_dashboard_view.dart';
import 'modules/dashboard/views/admin_dashboard_view.dart';
import 'modules/dashboard/views/student_dashboard_view.dart';
import 'modules/departments/controllers/departments_controller.dart';
import 'modules/departments/views/departments_view.dart';
import 'modules/leaves/controllers/leaves_controller.dart';
import 'modules/leaves/views/leaves_view.dart';
import 'modules/maintenance/controllers/maintenance_controller.dart';
import 'modules/maintenance/views/maintenance_view.dart';
import 'modules/reports/controllers/reports_controller.dart';
import 'modules/reports/views/reports_view.dart';

import 'modules/users/controllers/users_controller.dart';
import 'modules/users/services/users_service.dart';
import 'modules/users/views/users_view.dart';
import 'modules/settings/controllers/settings_controller.dart';
import 'modules/import_export/controllers/import_export_controller.dart';
import 'modules/settings/views/settings_view.dart';
import 'modules/import_export/views/import_export_view.dart';
import 'modules/students/controllers/students_controller.dart';
import 'modules/students/views/students_view.dart';
import 'modules/proctor/controllers/proctor_students_controller.dart';
import 'modules/proctor/views/proctor_students_view.dart';
import 'modules/notifications/controllers/notifications_controller.dart';
import 'modules/notifications/views/notifications_view.dart';
import 'services/connectivity_service.dart';
import 'services/sync_service.dart';
import 'services/offline_repository.dart';
import 'services/secure_storage_service.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  initializeDatabaseFactory();
  Get.put(ThemeController(), permanent: true);
  runApp(const DormApp());
}

class DormApp extends StatelessWidget {
  const DormApp({super.key});

  @override
  Widget build(BuildContext context) {
    // Ensure the theme controller exists even when DormApp is mounted outside
    // main() (e.g. widget tests). In production main() registers it first.
    final themeController = Get.isRegistered<ThemeController>()
        ? Get.find<ThemeController>()
        : Get.put(ThemeController(), permanent: true);
    return Obx(
      () => GetMaterialApp(
        title: 'University Dormitory System',
        debugShowCheckedModeBanner: false,
        theme: themeController.lightTheme,
        darkTheme: themeController.darkTheme,
        themeMode: themeController.mode.value,
        initialRoute: '/',
        getPages: [
          GetPage(name: '/', page: () => const RootGate()),
          GetPage(name: '/login', page: () => const RootGate()),
        ],
      ),
    );
  }
}

class RootGate extends StatefulWidget {
  const RootGate({super.key});

  @override
  State<RootGate> createState() => _RootGateState();
}

class _RootGateState extends State<RootGate> {
  late final ApiClient _apiClient;
  late final LocalDb _localDb;
  late final AuthController _authController;
  late final ConnectivityService _connectivity;
  late final SyncService _syncService;

  @override
  void initState() {
    super.initState();
    // Re-mounting the gate (e.g. after Get.offAllNamed('/login')) must reuse
    // the already-registered singleton dependencies instead of re-putting them.
    _apiClient = Get.isRegistered<ApiClient>()
        ? Get.find<ApiClient>()
        : Get.put(ApiClient(), permanent: true);
    _localDb = Get.isRegistered<LocalDb>()
        ? Get.find<LocalDb>()
        : Get.put(LocalDb(), permanent: true);
    _connectivity = Get.isRegistered<ConnectivityService>()
        ? Get.find<ConnectivityService>()
        : Get.put(ConnectivityService(), permanent: true);
    _syncService = Get.isRegistered<SyncService>()
        ? Get.find<SyncService>()
        : Get.put(
            SyncService(
              api: _apiClient,
              localDb: _localDb,
              connectivity: _connectivity,
            ),
            permanent: true,
          );
    if (!Get.isRegistered<OfflineRepository>()) {
      Get.put(OfflineRepository(_localDb), permanent: true);
    }
    if (!Get.isRegistered<SecureStorageService>()) {
      Get.put(SecureStorageService(), permanent: true);
    }
    _authController = Get.isRegistered<AuthController>()
        ? Get.find<AuthController>()
        : Get.put(AuthController(api: _apiClient));
    _restoreSession();
  }

  Future<void> _restoreSession() async {
    final restored = await _authController.restoreSession();
    if (restored && mounted) {
      _authController.authenticated.value = true;
      _syncService.syncAll(reason: 'app-open');
    }
  }

  Future<void> _handleLogout() async {
    await _authController.logout();
  }

  @override
  Widget build(BuildContext context) {
    return Obx(() {
      if (!_authController.authenticated.value) {
        return LoginView(
          authController: _authController,
          onSuccess: () {
            _authController.authenticated.value = true;
            _syncService.syncAll(reason: 'login');
          },
        );
      }

      // Mandatory first-login password change: block dashboard access until
      // the admin-provisioned initial password has been replaced.
      final email = _authController.userEmail.value;
      if (_authController.mustChangePassword.value &&
          email.trim().isNotEmpty) {
        return MustChangePasswordView(
          authController: _authController,
          email: email,
        );
      }

      return MainShell(
        apiClient: _apiClient,
        localDb: _localDb,
        authController: _authController,
        onLogout: _handleLogout,
      );
    });
  }
}

class MainShell extends StatefulWidget {
  final ApiClient apiClient;
  final LocalDb localDb;
  final AuthController authController;
  final VoidCallback onLogout;

  const MainShell({
    super.key,
    required this.apiClient,
    required this.localDb,
    required this.authController,
    required this.onLogout,
  });

  @override
  State<MainShell> createState() => _MainShellState();
}

class _MainShellState extends State<MainShell> {
  int _currentIndex = 0;

  late final AllocationController _allocationController;
  late final AdminDashboardController _dashboardController;
  late final RoleDashboardController _roleDashboard;
  AuditLogsController? _auditController;
  late final StudentsController _studentsController;
  late final DepartmentsController _departmentsController;
  late final AccommodationsController _accommodationsController;
  late final AttendanceLifecycleController _attendanceLifecycleController;
  late final LeavesController _leavesController;
  late final MaintenanceController _maintenanceController;
  late final AnnouncementsController _announcementsController;
  late final ComplaintsController _complaintsController;
  late final ReportsController _reportsController;
  late final SettingsController _settingsController;
  late final UsersController _usersController;
  late final ProctorStudentsController _proctorStudentsController;
  NotificationsController? _notificationsController;

  String get _role => widget.authController.userRole.value.trim().toUpperCase();

  @override
  void initState() {
    super.initState();

    final role = _role;
    if (RolePermissions.usesProctorShell(role)) {
      _proctorStudentsController = Get.put(
        ProctorStudentsController(api: widget.apiClient),
      );
    }

    // Role-scoped dashboard metrics for every role. ADMIN also has its own
    // rich operational dashboard on top of these.
    _roleDashboard = Get.put(
      RoleDashboardController(api: widget.apiClient, role: role),
      permanent: true,
    );

    // Shared controllers needed by the role-aware module grid / navigation.
    _settingsController = Get.put(SettingsController(api: widget.apiClient));
    _notificationsController = Get.put(
      NotificationsController(api: widget.apiClient),
    );
    _attendanceLifecycleController = Get.put(
      AttendanceLifecycleController(api: widget.apiClient),
      permanent: true,
    );

    // Everything else is only initialized for roles permitted to use it, so a
    // restricted role never triggers unauthorized API calls on startup.
    if (RolePermissions.canAccess(role, 'allocation') || role == 'STUDENT') {
      _allocationController = Get.put(
        AllocationController(api: widget.apiClient),
      );
      Get.put(
        AllocationManagementController(api: widget.apiClient),
        permanent: true,
      );
    }
    if (role == 'ADMIN' || role == 'STUDENT') {
      _dashboardController = Get.put(
        AdminDashboardController(
          api: widget.apiClient,
          allocationController:_allocationController,
        ),
      );
    }
    if (RolePermissions.canAccess(role, 'audit')) {
      _auditController = Get.put(AuditLogsController(api: widget.apiClient));
    }
    if (RolePermissions.canAccess(role, 'students') &&
        !RolePermissions.usesProctorShell(role)) {
      _studentsController = Get.put(
        StudentsController(api: widget.apiClient, localDb: widget.localDb),
      );
    }
    if (RolePermissions.canAccess(role, 'departments')) {
      _departmentsController = Get.put(
        DepartmentsController(api: widget.apiClient),
      );
    }
    if (RolePermissions.canAccess(role, 'buildings') ||
        RolePermissions.canAccess(role, 'rooms') ||
        RolePermissions.canAccess(role, 'maintenance')) {
      _accommodationsController = Get.put(
        AccommodationsController(api: widget.apiClient),
      );
    }
    if (RolePermissions.canAccess(role, 'leaves')) {
      _leavesController = Get.put(LeavesController(api: widget.apiClient));
    }
    if (RolePermissions.canAccess(role, 'maintenance')) {
      _maintenanceController = Get.put(
        MaintenanceController(api: widget.apiClient),
      );
    }
    if (RolePermissions.canAccess(role, 'announcements')) {
      _announcementsController = Get.put(
        AnnouncementsController(api: widget.apiClient),
      );
    }
    if (RolePermissions.canAccess(role, 'complaints')) {
      _complaintsController = Get.put(
        ComplaintsController(api: widget.apiClient),
      );
    }
    if (RolePermissions.canAccess(role, 'reports')) {
      _reportsController = Get.put(ReportsController(api: widget.apiClient));
    }
    if (RolePermissions.canAccess(role, 'users')) {
      _usersController = Get.put(
        UsersController(usersService: UsersService(api: widget.apiClient)),
      );
    }
  }

  void _openPage(Widget page) {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => page));
  }

  // Centralized navigation for all application modules.
  void _openModule(String key) {
    // Guard: only open modules the current role is permitted to use (UI-level;
    // the backend enforces the same RBAC on every request).
    if (key != 'dashboard' && !RolePermissions.canAccess(_role, key)) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Your role (${RolePermissions.label(_role)}) cannot access this module',
          ),
        ),
      );
      return;
    }
    switch (key) {
      case 'dashboard':
        setState(() => _currentIndex = 0);
        break;
      case 'allocation':
        setState(() => _currentIndex = 1);
        break;
      case 'clearance':
        setState(() => _currentIndex = 2);
        break;
      case 'settings':
        setState(() => _currentIndex = 3);
        break;
      case 'audit':
        if (_auditController != null) {
          _auditController!.fetchLogs();
          _openPage(AuditLogsView(controller: _auditController!));
        }
        break;
      case 'students':
        _openPage(StudentsView(controller: _studentsController));
        break;
      case 'departments':
        _openPage(DepartmentsView(controller: _departmentsController));
        break;
      case 'buildings':
        _openPage(
          BuildingDashboardView(controller: _accommodationsController),
        );
        break;
      case 'rooms':
        _openPage(
          BuildingDashboardView(controller: _accommodationsController),
        );
        break;
      case 'attendance':
        _openPage(
          AttendanceDashboardView(controller: _attendanceLifecycleController),
        );
        break;
      case 'leaves':
        _openPage(LeavesView(controller: _leavesController));
        break;
      case 'maintenance':
        _openPage(
          MaintenanceManagementView(controller: _accommodationsController),
        );
        break;
      case 'announcements':
        _openPage(AnnouncementsView(controller: _announcementsController));
        break;
      case 'notifications':
        if (_notificationsController != null) {
          _notificationsController!.loadNotifications();
          _openPage(NotificationsView(controller: _notificationsController!));
        }
        break;
      case 'complaints':
        _openPage(ComplaintsView(controller: _complaintsController));
        break;
      case 'reports':
        _openPage(ReportsView(controller: _reportsController));
        break;
      case 'users':
        _openPage(UsersView(controller: _usersController));
        break;
      case 'import_export':
        Get.put(ImportExportController(api: widget.apiClient));
        _openPage(ImportExportView(apiClient: widget.apiClient));
        break;
      default:
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Unknown module: $key')));
    }
  }

  /// Refresh whichever dashboard is currently shown for the signed-in role.
  void _refreshDashboardForRole() {
    if (_role == 'ADMIN') {
      _dashboardController.refreshSummary();
    } else if (_role == 'STUDENT') {
      // Student dashboard has no summary controller; nothing to refresh.
    } else if (!RolePermissions.usesProctorShell(_role)) {
      _roleDashboard.load();
    }
  }

  /// Drawer entries allowed for a role: (title, icon, route).
  /// route is either `tab:<moduleKey>` for bottom-nav tabs or
  /// `module:<moduleKey>` for pushed pages.
  List<(String, IconData, String)> _drawerEntriesFor(String role) {
    final tabKeys = RolePermissions.bottomTabsFor(role);
    final entries = <(String, IconData, String)>[
      (
        '${RolePermissions.label(role)} Dashboard',
        Icons.dashboard,
        'tab:dashboard',
      ),
    ];
    const moduleMeta = <String, (String, IconData)>{
      'students': ('Student Management', Icons.people),
      'departments': ('Department Management', Icons.account_tree),
      'buildings': ('Dormitory Buildings', Icons.apartment),
      'rooms': ('Room & Bed Management', Icons.meeting_room),
      'allocation': ('Room Allocation', Icons.bed),
      'attendance': ('Attendance', Icons.how_to_reg),
      'leaves': ('Leave Requests', Icons.event_busy),
      'clearance': ('Clearance', Icons.fact_check),
      'maintenance': ('Maintenance', Icons.build),
      'announcements': ('Announcements', Icons.campaign),
      'complaints': ('Complaints', Icons.report_problem),
      'reports': ('Reports', Icons.assessment),
      'users': ('User Management', Icons.people_alt),
      'audit': ('Audit Logs', Icons.history),
      'notifications': ('Notifications', Icons.notifications_active_outlined),
      'settings': ('Settings', Icons.settings),
    };
    for (final key in moduleMeta.keys) {
      if (!RolePermissions.canAccess(role, key)) continue;
      final meta = moduleMeta[key]!;
      // Bottom-tab modules are opened as tabs from the drawer to stay in shell.
      final isTab = tabKeys.contains(key);
      entries.add(
        (meta.$1, meta.$2, isTab ? 'tab:$key' : 'module:$key'),
      );
    }
    return entries;
  }

  @override
  Widget build(BuildContext context) {
    final role = widget.authController.userRole.value.trim().toUpperCase();
    // PROCTOR uses the same role-aware shell (dashboard + assigned students +
    // allocation + settings) with a role-scoped dashboard.

    // Role-aware bottom navigation tabs (module keys per role).
    final tabKeys = RolePermissions.bottomTabsFor(role);
    // Build the pages aligned with the visible tabs so indices stay valid.
    final settingsPage = SettingsView(
      controller: _settingsController,
      authController: widget.authController,
      auditController: _auditController,
      onLogout: widget.onLogout,
    );
    final pages = <Widget>[
      Obx(() {
        final role = widget.authController.userRole.value.trim().toUpperCase();
        if (role == 'STUDENT') {
          return StudentDashboardView(
            email: widget.authController.userEmail.value,
            role: role,
            onLogout: widget.onLogout,
            onOpenLeaves: () =>
                _openPage(LeavesView(controller: _leavesController)),
            onOpenMaintenance: () =>
                _openPage(MaintenanceView(controller: _maintenanceController)),
            onOpenComplaints: () =>
                _openPage(ComplaintsView(controller: _complaintsController)),
            onOpenAttendance: () => _openPage(
              AttendanceDashboardView(controller: _attendanceLifecycleController),
            ),
            onOpenMyRoom: () =>
                _openPage(MyRoomAllocationView(apiClient: widget.apiClient)),
            dashboardController: _roleDashboard,
          );
        }
        // ADMIN gets the rich operational dashboard; other management/duty
        // roles (DIRECTOR, SUPERVISOR, ATTENDANCE_OFFICER) get the role-scoped
        // dashboard backed by GET /dashboard/role.
        if (role == 'ADMIN') {
          return Obx(
            () => AdminDashboardView(
              controller: _dashboardController,
              apiClient: widget.apiClient,
              adminEmail: widget.authController.userEmail.value,
              avatarUrl: widget.authController.avatarUrl.value,
              onOpenTab: (tabIndex) => setState(() => _currentIndex = tabIndex),
              onOpenModule: _openModule,
              onLogout: widget.onLogout,
            ),
          );
        }
        return RoleDashboardView(
          controller: _roleDashboard,
          email: widget.authController.userEmail.value,
          avatarUrl: widget.authController.avatarUrl.value,
          apiClient: widget.apiClient,
          onOpenModule: _openModule,
          onLogout: widget.onLogout,
        );
      }),
      for (final key in tabKeys)
        if (key == 'allocation')
          role == 'STUDENT'
              ? MyRoomAllocationView(apiClient: widget.apiClient)
              : const AllocationView()
        else if (key == 'clearance')
          ClearancePage(apiClient: widget.apiClient)
        else if (key == 'attendance')
          AttendanceDashboardView(controller: _attendanceLifecycleController)
        else if (key == 'students')
          role == 'PROCTOR'
              ? ProctorStudentsView(
                  controller: _proctorStudentsController,
                  onLogout: widget.onLogout,
                )
              : StudentsView(controller: _studentsController)
        else if (key == 'settings')
          settingsPage,
    ];

    final destinations = <Widget>[
      for (final key in tabKeys)
        switch (key) {
          'allocation' => const NavigationDestination(
              icon: Icon(Icons.bed_outlined),
              selectedIcon: Icon(Icons.bed),
              label: 'Allocation',
            ),
          'clearance' => const NavigationDestination(
              icon: Icon(Icons.fact_check_outlined),
              selectedIcon: Icon(Icons.fact_check),
              label: 'Clearance',
            ),
          'attendance' => const NavigationDestination(
              icon: Icon(Icons.how_to_reg_outlined),
              selectedIcon: Icon(Icons.how_to_reg),
              label: 'Attendance',
            ),
          'students' => const NavigationDestination(
              icon: Icon(Icons.people_outline),
              selectedIcon: Icon(Icons.people),
              label: 'Students',
            ),
          'settings' => const NavigationDestination(
              icon: Icon(Icons.settings_outlined),
              selectedIcon: Icon(Icons.settings),
              label: 'Settings',
            ),
          _ => const NavigationDestination(
              icon: Icon(Icons.dashboard_outlined),
              selectedIcon: Icon(Icons.dashboard),
              label: 'Dashboard',
            ),
        },
    ];
    final maxIndex = tabKeys.length - 1;
    final safeIndex = _currentIndex.clamp(0, maxIndex);

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, result) async {
        if (didPop || !mounted) return;

        if (_currentIndex != 0) {
          setState(() => _currentIndex = 0);
          _refreshDashboardForRole();
          return;
        }

        final shouldExit = await showDialog<bool>(
          context: context,
          builder: (dialogContext) => AlertDialog(
            title: const Text('Exit Application?'),
            content: const Text(
              'Are you sure you want to close the Dormitory Management System?',
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext, false),
                child: const Text('Cancel'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(dialogContext, true),
                child: const Text('Exit'),
              ),
            ],
          ),
        );

        if (shouldExit == true && mounted) {
          SystemNavigator.pop();
        }
      },
      child: Scaffold(
drawer: Drawer(
          child: ListView(
            children: [
              DrawerHeader(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    Text('Dormitory Modules',
                        style: Theme.of(context).textTheme.titleMedium),
                    const SizedBox(height: 4),
                    Text(
                      RolePermissions.label(_role),
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
              Obx(
                () {
                  final tc = Get.find<ThemeController>();
                  final dark = tc.mode.value == ThemeMode.dark ||
                      (tc.mode.value == ThemeMode.system && tc.isDarkEffective);
                  return SwitchListTile(
                    title: Text('Dark Mode (${tc.activeThemeName})'),
                    secondary: Icon(
                      dark ? Icons.dark_mode : Icons.light_mode,
                    ),
                    value: dark,
                    onChanged: (_) => tc.toggle(),
                  );
                },
              ),
              // Only modules the signed-in role is authorized to use.
              Obx(() {
                final currentRole =
                    widget.authController.userRole.value.trim().toUpperCase();
                final entries = _drawerEntriesFor(currentRole);
                return Column(
                  children: [
                    for (final e in entries)
                      ListTile(
                        leading: Icon(e.$2),
                        title: Text(e.$1),
                        onTap: () {
                          Navigator.pop(context);
                          if (e.$3.startsWith('tab:')) {
                            final key = e.$3.substring(4);
                            final idx = RolePermissions.bottomTabsFor(currentRole)
                                .indexOf(key);
                            setState(() => _currentIndex = idx < 0 ? 0 : idx);
                          } else if (e.$3.startsWith('module:')) {
                            _openModule(e.$3.substring(7));
                          }
                        },
                      ),
                  ],
                );
              }),
            ],
          ),
        ),
        body: IndexedStack(index: safeIndex, children: pages),
        bottomNavigationBar: NavigationBar(
          selectedIndex: safeIndex,
          onDestinationSelected: (index) {
            setState(() => _currentIndex = index);
            if (index == 0) {
              _refreshDashboardForRole();
            } else if (index < tabKeys.length &&
                tabKeys[index] == 'clearance' &&
                _auditController != null) {
              _auditController!.fetchLogs();
            }
          },
          destinations: destinations.cast<NavigationDestination>(),
        ),
      ),
    );
  }
}
