import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:dorm_mobile_app/core/network/api_client.dart';
import 'package:dorm_mobile_app/modules/dashboard/controllers/role_dashboard_controller.dart';
import 'package:dorm_mobile_app/modules/dashboard/views/role_dashboard_view.dart';

class _FakeAdapter implements HttpClientAdapter {
  final Map<String, dynamic> handlers;
  final List<String> calls = [];
  _FakeAdapter(this.handlers);

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<List<int>>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    calls.add('${options.method} ${options.path}');
    final raw = handlers[options.path];
    if (raw == null) {
      return ResponseBody.fromString('{"message":"Not found"}', 404);
    }
    final status = raw is Map && raw['status'] is int
        ? raw['status'] as int
        : 200;
    final body = raw is Map && raw.containsKey('body') ? raw['body'] : raw;
    return ResponseBody.fromString(
      body is String ? body : jsonEncode(body),
      status,
      headers: {
        Headers.contentTypeHeader: ['application/json'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

RoleDashboardController _controller(
  String role,
  Map<String, dynamic> handlers,
) {
  final client = ApiClient(baseUrl: 'http://test.local');
  client.dio.httpClientAdapter = _FakeAdapter(handlers);
  return RoleDashboardController(api: client, role: role);
}

Map<String, dynamic> _directorPayload() => {
  'role': 'DIRECTOR',
  'generatedAt': '2026-01-01T00:00:00.000Z',
  'kpis': [
    {'key': 'totalStudents', 'label': 'Total Students', 'value': 120},
    {'key': 'allocatedStudents', 'label': 'Allocated', 'value': 90},
    {'key': 'availableBeds', 'label': 'Available Beds', 'value': 30},
  ],
  'occupancy': {
    'totalBeds': 200,
    'availableBeds': 30,
    'occupiedBeds': 170,
    'allocationCompletionPercentage': 75.0,
    'bedOccupancyPercentage': 85.0,
  },
  'shortcuts': ['buildings', 'allocation', 'reports', 'users', 'audit'],
};

void main() {
  setUp(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    SharedPreferences.setMockInitialValues({});
    Get.reset();
  });

  test('loads role-scoped dashboard from GET /dashboard/role', () async {
    final c = _controller('DIRECTOR', {'/dashboard/role': _directorPayload()});
    await c.load();
    expect(c.data.value, isNotNull);
    final d = c.data.value;
    expect(d, isNotNull);
    expect(d!.role, 'DIRECTOR');
    expect(d.kpis.length, 3);
    expect(d.kpis.first.label, 'Total Students');
    expect(d.occupancy!.totalBeds, 200);
    expect(c.roleLabel, 'Director');
  });

  test('surfaces backend errors', () async {
    final c = _controller('DIRECTOR', {
      '/dashboard/role': {
        'status': 403,
        'body': {'message': 'Forbidden resource'},
      },
    });
    await c.load();
    expect(c.data.value, isNull);
    expect(c.error.value, 'Forbidden resource');
  });

  testWidgets('role dashboard renders KPIs and only permitted shortcuts', (
    WidgetTester tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 2000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    final c = _controller('DIRECTOR', {'/dashboard/role': _directorPayload()});
    await tester.runAsync(() => c.load());
    final opened = <String>[];

    await tester.pumpWidget(
      GetMaterialApp(
        theme: ThemeData(useMaterial3: true),
        home: RoleDashboardView(
          controller: c,
          email: 'director@dorm.edu',
          onOpenModule: opened.add,
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pump(const Duration(milliseconds: 100));

    // Role label & KPIs from backend
    expect(find.textContaining('Director'), findsWidgets);
    expect(find.text('120'), findsOneWidget);
    expect(find.text('90'), findsOneWidget);
    expect(find.text('30'), findsOneWidget);
    expect(find.text('Dormitory Occupancy'), findsOneWidget);

    // Permitted shortcut is shown, admin-only shortcuts are filtered out.
    expect(find.text('Buildings'), findsOneWidget);
    expect(find.text('Reports'), findsOneWidget);
    expect(find.text('Users'), findsNothing);
    expect(find.text('Audit Logs'), findsNothing);

    // Tapping a shortcut invokes the module opener.
    await tester.tap(find.text('Reports'));
    await tester.pump();
    expect(opened, ['reports']);
  });
}
