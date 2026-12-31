import 'package:dio/dio.dart';
import 'package:get/get.dart';

import '../../../core/auth/role_permissions.dart';
import '../../../core/network/api_client.dart';

class RoleKpi {
  final String key;
  final String label;
  final num value;
  final String? hint;

  const RoleKpi({
    required this.key,
    required this.label,
    required this.value,
    this.hint,
  });

  factory RoleKpi.fromJson(Map<String, dynamic> json) => RoleKpi(
    key: (json['key'] ?? '').toString(),
    label: (json['label'] ?? '').toString(),
    value: json['value'] is num
        ? json['value'] as num
        : num.tryParse('${json['value']}') ?? 0,
    hint: json['hint']?.toString(),
  );
}

class RoleOccupancy {
  final int totalBeds;
  final int availableBeds;
  final int occupiedBeds;
  final double allocationCompletionPercentage;
  final double bedOccupancyPercentage;

  const RoleOccupancy({
    required this.totalBeds,
    required this.availableBeds,
    required this.occupiedBeds,
    required this.allocationCompletionPercentage,
    required this.bedOccupancyPercentage,
  });

  factory RoleOccupancy.fromJson(Map<String, dynamic> json) => RoleOccupancy(
    totalBeds: _n(json['totalBeds']),
    availableBeds: _n(json['availableBeds']),
    occupiedBeds: _n(json['occupiedBeds']),
    allocationCompletionPercentage: _d(json['allocationCompletionPercentage']),
    bedOccupancyPercentage: _d(json['bedOccupancyPercentage']),
  );

  static int _n(dynamic v) =>
      v is num ? v.toInt() : int.tryParse('${v ?? 0}') ?? 0;
  static double _d(dynamic v) =>
      v is num ? v.toDouble() : double.tryParse('${v ?? 0}') ?? 0;
}

class RoleDashboardData {
  final String role;
  final List<RoleKpi> kpis;
  final RoleOccupancy? occupancy;
  final List<String> shortcuts;
  final String generatedAt;

  const RoleDashboardData({
    required this.role,
    required this.kpis,
    this.occupancy,
    required this.shortcuts,
    required this.generatedAt,
  });

  factory RoleDashboardData.fromJson(Map<String, dynamic> json) =>
      RoleDashboardData(
        role: (json['role'] ?? '').toString(),
        kpis: ((json['kpis'] as List?) ?? const [])
            .whereType<Map>()
            .map((e) => RoleKpi.fromJson(Map<String, dynamic>.from(e)))
            .toList(),
        occupancy: json['occupancy'] is Map
            ? RoleOccupancy.fromJson(
                Map<String, dynamic>.from(json['occupancy'] as Map),
              )
            : null,
        shortcuts: ((json['shortcuts'] as List?) ?? const [])
            .map((e) => e.toString())
            .toList(),
        generatedAt: (json['generatedAt'] ?? '').toString(),
      );
}

/// Loads the role-scoped dashboard via `GET /dashboard/role`.
class RoleDashboardController extends GetxController {
  final ApiClient api;
  final String role;
  RoleDashboardController({required this.api, required this.role});

  final isLoading = false.obs;
  final error = RxnString();
  final data = Rxn<RoleDashboardData>();
  final lastRefresh = Rxn<DateTime>();

  @override
  void onInit() {
    super.onInit();
    load();
  }

  Future<void> load() async {
    isLoading.value = true;
    error.value = null;
    try {
      final res = await api.dio.get('/dashboard/role');
      final map = Map<String, dynamic>.from(res.data as Map);
      data.value = RoleDashboardData.fromJson(map);
      lastRefresh.value = DateTime.now();
    } on DioException catch (e) {
      final body = e.response?.data;
      error.value = body is Map && body['message'] != null
          ? body['message'].toString()
          : (e.message ?? 'Failed to load dashboard');
    } catch (e) {
      error.value = e.toString();
    } finally {
      isLoading.value = false;
    }
  }

  String get roleLabel => RolePermissions.label(role);
}
