import 'package:flutter_test/flutter_test.dart';

import 'package:dorm_mobile_app/core/auth/role_permissions.dart';

void main() {
  test('normalizes role strings', () {
    expect(RolePermissions.normalize('admin'), 'ADMIN');
    expect(RolePermissions.normalize('  Director '), 'DIRECTOR');
    expect(RolePermissions.normalize(null), '');
  });

  test('labels every role', () {
    expect(RolePermissions.label('ADMIN'), 'Administrator');
    expect(RolePermissions.label('DIRECTOR'), 'Director');
    expect(RolePermissions.label('SUPERVISOR'), 'Supervisor');
    expect(RolePermissions.label('PROCTOR'), 'Proctor');
    expect(RolePermissions.label('ATTENDANCE_OFFICER'), 'Attendance Officer');
    expect(RolePermissions.label('STUDENT'), 'Student');
  });

  test('ADMIN can access every module', () {
    for (final module in [
      'students',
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
      'settings',
    ]) {
      expect(RolePermissions.canAccess('ADMIN', module), true, reason: module);
    }
  });

  test('DIRECTOR is denied admin-only modules', () {
    expect(RolePermissions.canAccess('DIRECTOR', 'users'), false);
    expect(RolePermissions.canAccess('DIRECTOR', 'audit'), false);
    expect(RolePermissions.canAccess('DIRECTOR', 'students'), false);
    // Allowed management modules
    expect(RolePermissions.canAccess('DIRECTOR', 'allocation'), true);
    expect(RolePermissions.canAccess('DIRECTOR', 'reports'), true);
    expect(RolePermissions.canAccess('DIRECTOR', 'buildings'), true);
  });

  test('ATTENDANCE_OFFICER is restricted to attendance', () {
    expect(RolePermissions.canAccess('ATTENDANCE_OFFICER', 'attendance'), true);
    expect(RolePermissions.canAccess('ATTENDANCE_OFFICER', 'students'), false);
    expect(
      RolePermissions.canAccess('ATTENDANCE_OFFICER', 'allocation'),
      false,
    );
    expect(RolePermissions.canAccess('ATTENDANCE_OFFICER', 'users'), false);
    expect(RolePermissions.bottomTabsFor('ATTENDANCE_OFFICER'), [
      'dashboard',
      'attendance',
      'settings',
    ]);
  });

  test('SUPERVISOR can access supervisory modules only', () {
    expect(RolePermissions.canAccess('SUPERVISOR', 'students'), true);
    expect(RolePermissions.canAccess('SUPERVISOR', 'clearance'), true);
    expect(RolePermissions.canAccess('SUPERVISOR', 'reports'), true);
    expect(RolePermissions.canAccess('SUPERVISOR', 'users'), false);
    expect(RolePermissions.canAccess('SUPERVISOR', 'audit'), false);
  });

  test('STUDENT can only access self-service modules', () {
    expect(RolePermissions.canAccess('STUDENT', 'leaves'), true);
    expect(RolePermissions.canAccess('STUDENT', 'complaints'), true);
    expect(RolePermissions.canAccess('STUDENT', 'maintenance'), true);
    expect(RolePermissions.canAccess('STUDENT', 'attendance'), true);
    expect(RolePermissions.canAccess('STUDENT', 'students'), false);
    expect(RolePermissions.canAccess('STUDENT', 'allocation'), true);
    expect(RolePermissions.canAccess('STUDENT', 'audit'), false);
    expect(RolePermissions.canAccess('STUDENT', 'users'), false);
    expect(RolePermissions.canAccess('STUDENT', 'reports'), false);
  });

  test('PROCTOR has proctor-scoped modules', () {
    expect(RolePermissions.canAccess('PROCTOR', 'students'), true);
    expect(RolePermissions.canAccess('PROCTOR', 'complaints'), true);
    expect(RolePermissions.canAccess('PROCTOR', 'maintenance'), true);
    expect(RolePermissions.canAccess('PROCTOR', 'users'), false);
    expect(RolePermissions.canAccess('PROCTOR', 'reports'), false);
    expect(RolePermissions.usesProctorShell('PROCTOR'), true);
  });

  test('shell selection and bottom tabs per role', () {
    expect(RolePermissions.usesManagementShell('ADMIN'), true);
    expect(RolePermissions.usesManagementShell('DIRECTOR'), true);
    expect(RolePermissions.usesManagementShell('SUPERVISOR'), true);
    expect(RolePermissions.usesManagementShell('STUDENT'), false);
    expect(RolePermissions.usesStudentShell('STUDENT'), true);

    expect(RolePermissions.bottomTabsFor('ADMIN'), [
      'dashboard',
      'allocation',
      'clearance',
      'settings',
    ]);
    expect(RolePermissions.bottomTabsFor('STUDENT'), [
      'dashboard',
      'allocation',
      'settings',
    ]);
    expect(RolePermissions.bottomTabsFor('PROCTOR'), [
      'dashboard',
      'students',
      'allocation',
      'settings',
    ]);
    // Every bottom tab must be an accessible module for that role.
    for (final role in RolePermissions.allRoles) {
      for (final tab in RolePermissions.bottomTabsFor(role)) {
        expect(
          RolePermissions.canAccess(role, tab),
          true,
          reason: '$role -> $tab',
        );
      }
    }
  });

  test('unknown role falls back to safe defaults', () {
    expect(RolePermissions.modulesFor('MYSTERY'), {'dashboard', 'settings'});
    expect(RolePermissions.canAccess('MYSTERY', 'users'), false);
  });
}
