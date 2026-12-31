import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart' hide FormData, MultipartFile;
import 'package:dio/dio.dart' as dio show FormData, MultipartFile;
import 'package:get/get.dart' hide FormData, MultipartFile;

import '../../../core/network/api_client.dart';

/// A registered student row with allocation status (from GET /allocations/student-list).
class AllocationStudentItem {
  final String id;
  final String studentId;
  final String fullName;
  final String gender;
  final int yearOfStudy;
  final String? department;
  final String? departmentCode;
  final String? allocationId;
  final String? allocationStatus;
  final bool isEligible;
  final String? eligibilityReason;
  final bool accessibilityRequired;
  final bool hasDisability;
  final String? specialAccommodation;
  final bool isReturningStudent;
  final String? buildingCode;
  final String? buildingName;
  final String? roomNumber;
  final String? bedNumber;
  final String? allocatedAt;

  const AllocationStudentItem({
    required this.id,
    required this.studentId,
    required this.fullName,
    required this.gender,
    required this.yearOfStudy,
    this.department,
    this.departmentCode,
    this.allocationId,
    this.allocationStatus,
    this.isEligible = true,
    this.eligibilityReason,
    this.accessibilityRequired = false,
    this.hasDisability = false,
    this.specialAccommodation,
    this.isReturningStudent = false,
    this.buildingCode,
    this.buildingName,
    this.roomNumber,
    this.bedNumber,
    this.allocatedAt,
  });

  bool get hasActiveAllocation =>
      allocationId != null &&
      (allocationStatus == 'ACTIVE' || allocationStatus == 'PENDING');

  bool get isAllocated => hasActiveAllocation;

  String get statusLabel {
    if (allocationStatus == 'ACTIVE') return 'Allocated';
    if (allocationStatus == 'PENDING') return 'Pending approval';
    return 'Unallocated';
  }

  String get location {
    if (buildingCode == null) return '—';
    return '$buildingCode / $roomNumber / $bedNumber';
  }

  factory AllocationStudentItem.fromJson(Map<String, dynamic> json) {
    return AllocationStudentItem(
      id: (json['id'] ?? '').toString(),
      studentId: (json['student_id'] ?? '').toString(),
      fullName: (json['full_name'] ?? '').toString(),
      gender: (json['gender'] ?? 'MALE').toString(),
      yearOfStudy: _toInt(json['year_of_study']) ?? 1,
      department: json['department']?.toString(),
      departmentCode: json['department_code']?.toString(),
      allocationId: json['allocation_id']?.toString(),
      allocationStatus: json['allocation_status']?.toString(),
      isEligible: json['eligible_for_allocation'] != false,
      eligibilityReason: json['eligible_for_allocation_reason']?.toString(),
      accessibilityRequired: json['accessibility_required'] == true,
      hasDisability: json['has_disability'] == true,
      specialAccommodation: json['special_accommodation']?.toString(),
      isReturningStudent: json['is_returning_student'] == true,
      buildingCode: json['building_code']?.toString(),
      buildingName: json['building_name']?.toString(),
      roomNumber: json['room_number']?.toString(),
      bedNumber: json['bed_number']?.toString(),
      allocatedAt: json['allocated_at']?.toString(),
    );
  }
}

int? _toInt(dynamic value) {
  if (value == null) return null;
  if (value is int) return value;
  if (value is num) return value.toInt();
  return int.tryParse(value.toString());
}

double _toDouble(dynamic value) {
  if (value == null) return 0;
  if (value is num) return value.toDouble();
  return double.tryParse(value.toString()) ?? 0;
}

class AllocationDashboardData {
  final int totalStudents;
  final int eligibleStudents;
  final int ineligibleStudents;
  final int allocatedStudents;
  final int pendingStudents;
  final int unallocatedStudents;
  final int totalBeds;
  final int availableBeds;
  final int occupiedBeds;
  final int reservedBeds;
  final int maintenanceBeds;
  final double allocationCompletionPercentage;
  final double bedOccupancyPercentage;
  final List<BuildingOccupancy> buildings;
  final RoomOccupancySummary rooms;
  final List<GenderOccupancy> genderOccupancy;
  final List<DepartmentOccupancy> departmentOccupancy;
  final List<RecentAllocation> recentAllocations;

  const AllocationDashboardData({
    required this.totalStudents,
    required this.eligibleStudents,
    required this.ineligibleStudents,
    required this.allocatedStudents,
    required this.pendingStudents,
    required this.unallocatedStudents,
    required this.totalBeds,
    required this.availableBeds,
    required this.occupiedBeds,
    required this.reservedBeds,
    required this.maintenanceBeds,
    required this.allocationCompletionPercentage,
    required this.bedOccupancyPercentage,
    required this.buildings,
    required this.rooms,
    required this.genderOccupancy,
    required this.departmentOccupancy,
    required this.recentAllocations,
  });

  factory AllocationDashboardData.fromJson(Map<String, dynamic> json) {
    return AllocationDashboardData(
      totalStudents: _toInt(json['totalStudents']) ?? 0,
      eligibleStudents: _toInt(json['eligibleStudents']) ?? 0,
      ineligibleStudents: _toInt(json['ineligibleStudents']) ?? 0,
      allocatedStudents: _toInt(json['allocatedStudents']) ?? 0,
      pendingStudents: _toInt(json['pendingStudents']) ?? 0,
      unallocatedStudents: _toInt(json['unallocatedStudents']) ?? 0,
      totalBeds: _toInt(json['totalBeds']) ?? 0,
      availableBeds: _toInt(json['availableBeds']) ?? 0,
      occupiedBeds: _toInt(json['occupiedBeds']) ?? 0,
      reservedBeds: _toInt(json['reservedBeds']) ?? 0,
      maintenanceBeds: _toInt(json['maintenanceBeds']) ?? 0,
      allocationCompletionPercentage: _toDouble(
        json['allocationCompletionPercentage'],
      ),
      bedOccupancyPercentage: _toDouble(json['bedOccupancyPercentage']),
      buildings: ((json['buildings'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => BuildingOccupancy.fromJson(Map<String, dynamic>.from(e)))
          .toList(),
      rooms: RoomOccupancySummary.fromJson(
        Map<String, dynamic>.from(json['rooms'] as Map? ?? const {}),
      ),
      genderOccupancy: ((json['genderOccupancy'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => GenderOccupancy.fromJson(Map<String, dynamic>.from(e)))
          .toList(),
      departmentOccupancy: ((json['departmentOccupancy'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (e) =>
                DepartmentOccupancy.fromJson(Map<String, dynamic>.from(e)),
          )
          .toList(),
      recentAllocations: ((json['recentAllocations'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => RecentAllocation.fromJson(Map<String, dynamic>.from(e)))
          .toList(),
    );
  }
}

class BuildingOccupancy {
  final String id;
  final String name;
  final String code;
  final String? gender;
  final int totalRooms;
  final int totalBeds;
  final int occupiedBeds;
  final int availableBeds;
  final int reservedBeds;
  final int maintenanceBeds;
  final double occupancyPercentage;

  const BuildingOccupancy({
    required this.id,
    required this.name,
    required this.code,
    this.gender,
    required this.totalRooms,
    required this.totalBeds,
    required this.occupiedBeds,
    required this.availableBeds,
    required this.reservedBeds,
    required this.maintenanceBeds,
    required this.occupancyPercentage,
  });

  factory BuildingOccupancy.fromJson(Map<String, dynamic> json) {
    return BuildingOccupancy(
      id: (json['id'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      code: (json['code'] ?? '').toString(),
      gender: json['gender']?.toString(),
      totalRooms: _toInt(json['totalRooms']) ?? 0,
      totalBeds: _toInt(json['totalBeds']) ?? 0,
      occupiedBeds: _toInt(json['occupiedBeds']) ?? 0,
      availableBeds: _toInt(json['availableBeds']) ?? 0,
      reservedBeds: _toInt(json['reservedBeds']) ?? 0,
      maintenanceBeds: _toInt(json['maintenanceBeds']) ?? 0,
      occupancyPercentage: _toDouble(json['occupancyPercentage']),
    );
  }
}

class RoomOccupancySummary {
  final int totalRooms;
  final int fullyOccupied;
  final int partiallyOccupied;
  final int empty;
  final int maintenance;
  final double occupancyPercentage;

  const RoomOccupancySummary({
    required this.totalRooms,
    required this.fullyOccupied,
    required this.partiallyOccupied,
    required this.empty,
    required this.maintenance,
    required this.occupancyPercentage,
  });

  factory RoomOccupancySummary.fromJson(Map<String, dynamic> json) {
    return RoomOccupancySummary(
      totalRooms: _toInt(json['totalRooms']) ?? 0,
      fullyOccupied: _toInt(json['fullyOccupied']) ?? 0,
      partiallyOccupied: _toInt(json['partiallyOccupied']) ?? 0,
      empty: _toInt(json['empty']) ?? 0,
      maintenance: _toInt(json['maintenance']) ?? 0,
      occupancyPercentage: _toDouble(json['occupancyPercentage']),
    );
  }
}

class GenderOccupancy {
  final String gender;
  final int totalStudents;
  final int allocatedStudents;

  const GenderOccupancy({
    required this.gender,
    required this.totalStudents,
    required this.allocatedStudents,
  });

  factory GenderOccupancy.fromJson(Map<String, dynamic> json) {
    return GenderOccupancy(
      gender: (json['gender'] ?? 'UNKNOWN').toString(),
      totalStudents: _toInt(json['totalStudents']) ?? 0,
      allocatedStudents: _toInt(json['allocatedStudents']) ?? 0,
    );
  }
}

class DepartmentOccupancy {
  final String department;
  final int totalStudents;
  final int allocatedStudents;

  const DepartmentOccupancy({
    required this.department,
    required this.totalStudents,
    required this.allocatedStudents,
  });

  factory DepartmentOccupancy.fromJson(Map<String, dynamic> json) {
    return DepartmentOccupancy(
      department: (json['department'] ?? 'Unassigned').toString(),
      totalStudents: _toInt(json['totalStudents']) ?? 0,
      allocatedStudents: _toInt(json['allocatedStudents']) ?? 0,
    );
  }
}

class RecentAllocation {
  final String id;
  final String status;
  final String studentCode;
  final String fullName;
  final String? buildingCode;
  final String? roomNumber;
  final String? bedNumber;
  final String? allocatedAt;
  final String? source;

  const RecentAllocation({
    required this.id,
    required this.status,
    required this.studentCode,
    required this.fullName,
    this.buildingCode,
    this.roomNumber,
    this.bedNumber,
    this.allocatedAt,
    this.source,
  });

  factory RecentAllocation.fromJson(Map<String, dynamic> json) {
    return RecentAllocation(
      id: (json['id'] ?? '').toString(),
      status: (json['status'] ?? '').toString(),
      studentCode: (json['student_id'] ?? '').toString(),
      fullName: (json['full_name'] ?? '').toString(),
      buildingCode: json['building_code']?.toString(),
      roomNumber: json['room_number']?.toString(),
      bedNumber: json['bed_number']?.toString(),
      allocatedAt: json['allocated_at']?.toString(),
      source: json['source']?.toString(),
    );
  }
}

class PreviewRow {
  final int rowNumber;
  final String studentId;
  final String fullName;
  final String gender;
  final String? department;
  final String registrationStatus;
  final String allocationStatus;
  final String? building;
  final String? room;
  final String? bed;
  final int? priorityScore;
  final String? reason;
  final String? error;

  const PreviewRow({
    required this.rowNumber,
    required this.studentId,
    required this.fullName,
    required this.gender,
    this.department,
    required this.registrationStatus,
    required this.allocationStatus,
    this.building,
    this.room,
    this.bed,
    this.priorityScore,
    this.reason,
    this.error,
  });

  bool get isAllocated => allocationStatus == 'ALLOCATED';

  String get displayStatus {
    switch (allocationStatus) {
      case 'ALLOCATED':
        return 'Allocated';
      case 'NO_BED_AVAILABLE':
        return 'No bed available';
      case 'DUPLICATE_EXISTING':
        return 'Already allocated';
      case 'INELIGIBLE':
        return 'Ineligible';
      case 'DUPLICATE_IN_FILE':
        return 'Duplicate in file';
      case 'INVALID':
        return 'Invalid';
      default:
        return allocationStatus;
    }
  }

  factory PreviewRow.fromJson(Map<String, dynamic> json) {
    return PreviewRow(
      rowNumber: _toInt(json['rowNumber']) ?? 0,
      studentId: (json['studentId'] ?? '').toString(),
      fullName: (json['fullName'] ?? '').toString(),
      gender: (json['gender'] ?? '').toString(),
      department: json['department']?.toString(),
      registrationStatus: (json['registrationStatus'] ?? '').toString(),
      allocationStatus: (json['allocationStatus'] ?? '').toString(),
      building: json['building']?.toString(),
      room: json['room']?.toString(),
      bed: json['bed']?.toString(),
      priorityScore: _toInt(json['priorityScore']),
      reason: json['reason']?.toString(),
      error: json['error']?.toString(),
    );
  }
}

class AllocationPreview {
  final String batchId;
  final String? academicYear;
  final int totalRows;
  final int registeredStudents;
  final int eligibleStudents;
  final int invalidRows;
  final int duplicateRows;
  final int alreadyAllocated;
  final int previewAllocated;
  final int noBedAvailable;
  final List<PreviewRow> rows;
  final String? purposeKey;
  final String? purposeLabel;

  const AllocationPreview({
    required this.batchId,
    this.academicYear,
    required this.totalRows,
    required this.registeredStudents,
    required this.eligibleStudents,
    required this.invalidRows,
    required this.duplicateRows,
    required this.alreadyAllocated,
    required this.previewAllocated,
    required this.noBedAvailable,
    required this.rows,
    this.purposeKey,
    this.purposeLabel,
  });

  factory AllocationPreview.fromJson(Map<String, dynamic> json) {
    final rawRows = (json['rows'] ?? json['report']) as List? ?? const [];
    final year = json['academicYear'];
    final purpose = json['purpose'];
    return AllocationPreview(
      batchId: (json['batchId'] ?? '').toString(),
      academicYear: year is Map
          ? (year['name']?.toString())
          : year?.toString(),
      totalRows: _toInt(json['totalRows'] ?? json['totalStudents']) ?? 0,
      registeredStudents: _toInt(json['registeredStudents']) ?? 0,
      eligibleStudents: _toInt(json['eligibleStudents']) ?? 0,
      invalidRows: _toInt(json['invalidRows']) ?? 0,
      duplicateRows: _toInt(json['duplicateRows']) ?? 0,
      alreadyAllocated:
          _toInt(json['alreadyAllocated'] ?? json['registeredStudents']) ??
          0,
      previewAllocated:
          _toInt(json['previewAllocated'] ?? json['allocatedStudents']) ?? 0,
      noBedAvailable:
          _toInt(json['noBedAvailable'] ?? json['awaitingAllocation']) ?? 0,
      purposeKey: purpose is Map ? purpose['key']?.toString() : null,
      purposeLabel: purpose is Map ? purpose['label']?.toString() : null,
      rows: rawRows
          .whereType<Map>()
          .map((e) => PreviewRow.fromJson(Map<String, dynamic>.from(e)))
          .toList(),
    );
  }
}

class ConfirmationResult {
  final String batchId;
  final int totalRows;
  final int allocatedStudents;
  final int awaitingAllocation;
  final int invalidRows;
  final int allocationFailures;
  final List<PreviewRow> rows;

  const ConfirmationResult({
    required this.batchId,
    required this.totalRows,
    required this.allocatedStudents,
    required this.awaitingAllocation,
    required this.invalidRows,
    required this.allocationFailures,
    required this.rows,
  });

  factory ConfirmationResult.fromJson(Map<String, dynamic> json) {
    final rawRows =
        (json['report'] ?? json['rows']) as List? ?? const <dynamic>[];
    return ConfirmationResult(
      batchId: (json['batchId'] ?? '').toString(),
      totalRows: _toInt(json['totalRows'] ?? json['totalStudents']) ?? 0,
      allocatedStudents: _toInt(json['allocatedStudents']) ?? 0,
      awaitingAllocation: _toInt(json['awaitingAllocation']) ?? 0,
      invalidRows: _toInt(json['invalidRows']) ?? 0,
      allocationFailures: _toInt(json['allocationFailures']) ?? 0,
      rows: rawRows
          .whereType<Map>()
          .map((e) => PreviewRow.fromJson(Map<String, dynamic>.from(e)))
          .toList(),
    );
  }
}

class AllocationAcceptance {
  final AllocationDashboardData dashboard;
  final List<AllocationStudentItem> students;
  final List<Map<String, dynamic>> rooms;

  const AllocationAcceptance({
    required this.dashboard,
    required this.students,
    required this.rooms,
  });
}

/// Handles every allocation module screen against the real NestJS backend.
class AllocationManagementController extends GetxController {
  final ApiClient api;
  AllocationManagementController({required this.api});

  // Dashboard state
  final isLoadingDashboard = false.obs;
  final dashboardError = RxnString();
  final dashboard = Rxn<AllocationDashboardData>();

  // Student list state
  final isLoadingStudents = false.obs;
  final studentsError = RxnString();
  final students = <AllocationStudentItem>[].obs;
  final studentsTotal = 0.obs;
  final studentsPage = 1.obs;
  final studentsLimit = 20.obs;
  final studentSearch = ''.obs;
  final studentStatusFilter = RxnString();
  final studentGenderFilter = RxnString();

  // Preview / import state
  final isPreviewing = false.obs;
  final isConfirming = false.obs;
  final previewError = RxnString();
  final preview = Rxn<AllocationPreview>();
  final confirmation = Rxn<ConfirmationResult>();

  // Manual allocation state
  final isAllocating = false.obs;
  final allocationError = RxnString();
  final isSaving = false.obs;

  // Transfer state
  final isTransferring = false.obs;
  final transferError = RxnString();

  final lastRefresh = Rxn<DateTime>();

  // Purpose selector state (GET /allocations/settings/purposes)
  final allocationPurposes = <Map<String, dynamic>>[].obs;
  final selectedPurpose = RxnString();

  Future<void> loadPurposes() async {
    try {
      final res = await api.dio.get('/allocations/settings/purposes');
      final data = res.data;
      if (data is Map) {
        final list = (data['purposes'] as List? ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        allocationPurposes.assignAll(list);
        final def = data['defaultPurpose']?.toString();
        if (selectedPurpose.value == null && def != null && list.isNotEmpty) {
          selectedPurpose.value = def;
        }
      }
    } catch (_) {
      // keep empty
    }
  }

  Future<void> refreshAll() async {
    await Future.wait([
      loadDashboard(),
      loadStudents(page: 1),
    ]);
  }

  // ---------------------------------------------------------------------
  // Dashboard
  // ---------------------------------------------------------------------
  Future<void> loadDashboard({String? academicYearId}) async {
    isLoadingDashboard.value = true;
    dashboardError.value = null;
    try {
      final res = await api.dio.get(
        '/allocations/stats/dashboard',
        queryParameters: academicYearId == null
            ? null
            : {'academicYearId': academicYearId},
      );
      final data = res.data;
      if (data is Map) {
        dashboard.value = AllocationDashboardData.fromJson(
          Map<String, dynamic>.from(data),
        );
        lastRefresh.value = DateTime.now();
      }
    } on DioException catch (e) {
      dashboardError.value = _messageOf(e, 'Failed to load dashboard');
    } catch (e) {
      dashboardError.value = e.toString();
    } finally {
      isLoadingDashboard.value = false;
    }
  }

  // ---------------------------------------------------------------------
  // Student allocation list
  // ---------------------------------------------------------------------
  Future<void> loadStudents({
    int? page,
    String? search,
    String? status,
    String? gender,
    bool resetPage = false,
  }) async {
    if (resetPage) studentsPage.value = 1;
    if (page != null) studentsPage.value = page;
    if (search != null) studentSearch.value = search;
    if (status != null) studentStatusFilter.value = status;
    if (gender != null) studentGenderFilter.value = gender;

    isLoadingStudents.value = true;
    studentsError.value = null;
    try {
      final query = <String, dynamic>{
        'page': studentsPage.value,
        'limit': studentsLimit.value,
      };
      if (studentSearch.value.trim().isNotEmpty) {
        query['search'] = studentSearch.value.trim();
      }
      if (studentStatusFilter.value != null &&
          studentStatusFilter.value!.isNotEmpty) {
        query['status'] = studentStatusFilter.value!;
      }
      if (studentGenderFilter.value != null &&
          studentGenderFilter.value!.isNotEmpty) {
        query['gender'] = studentGenderFilter.value!;
      }
      final res = await api.dio.get(
        '/allocations/student-list',
        queryParameters: query,
      );
      final data = Map<String, dynamic>.from(res.data as Map);
      final items = (data['items'] as List? ?? const [])
          .whereType<Map>()
          .map((e) => AllocationStudentItem.fromJson(Map<String, dynamic>.from(e)))
          .toList();
      students.assignAll(items);
      studentsTotal.value = _toInt(data['total']) ?? items.length;
    } on DioException catch (e) {
      studentsError.value = _messageOf(e, 'Failed to load students');
    } catch (e) {
      studentsError.value = e.toString();
    } finally {
      isLoadingStudents.value = false;
    }
  }

  int get studentsTotalPages =>
      (studentsTotal.value / studentsLimit.value).ceil().clamp(1, 9999);

  // ---------------------------------------------------------------------
  // Manual allocation
  // ---------------------------------------------------------------------
  Future<Map<String, dynamic>?> allocate({
    required String studentId,
    required String bedId,
    String? notes,
  }) async {
    isAllocating.value = true;
    allocationError.value = null;
    try {
      final res = await api.dio.post(
        '/allocations',
        data: {
          'studentId': studentId,
          'bedId': bedId,
          if (notes != null && notes.trim().isNotEmpty) 'notes': notes.trim(),
        },
      );
      await refreshAll();
      return Map<String, dynamic>.from(res.data as Map);
    } on DioException catch (e) {
      allocationError.value = _messageOf(e, 'Allocation failed');
      return null;
    } catch (e) {
      allocationError.value = e.toString();
      return null;
    } finally {
      isAllocating.value = false;
    }
  }

  Future<List<Map<String, dynamic>>> availableBuildings() async {
    final res = await api.dio.get('/allocations/available/buildings');
    return (res.data as List? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
  }

  Future<List<Map<String, dynamic>>> availableFloors(String buildingId) async {
    final res = await api.dio.get(
      '/allocations/available/floors',
      queryParameters: {'buildingId': buildingId},
    );
    return (res.data as List? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
  }

  Future<List<Map<String, dynamic>>> availableRooms({
    String? buildingId,
    String? floorId,
  }) async {
    final res = await api.dio.get(
      '/allocations/available/rooms',
      queryParameters: {
        'buildingId': ?buildingId,
        'floorId': ?floorId,
      },

    );
    return (res.data as List? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
  }

  Future<List<Map<String, dynamic>>> availableBeds(
    String roomId, {
    bool includeUnavailable = false,
  }) async {
    final res = await api.dio.get(
      '/allocations/available/beds',
      queryParameters: {
        'roomId': roomId,
        'includeUnavailable': includeUnavailable ? 'true' : 'false',
      },
    );
    return (res.data as List? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
  }

  // ---------------------------------------------------------------------
  // Automatic allocation (file upload -> preview -> confirm)
  // ---------------------------------------------------------------------
  Future<AllocationPreview?> previewFile({
    required Uint8List bytes,
    required String fileName,
    required bool isExcel,
  }) async {
    isPreviewing.value = true;
    previewError.value = null;
    preview.value = null;
    confirmation.value = null;
    try {
      final form = dio.FormData.fromMap({
        'file': dio.MultipartFile.fromBytes(bytes, filename: fileName),
      });
      final res = await api.dio.post(
        isExcel
            ? '/allocations/import/preview/xlsx'
            : '/allocations/import/preview/csv',
        data: form,
      );
      final parsed = AllocationPreview.fromJson(
        Map<String, dynamic>.from(res.data as Map),
      );
      preview.value = parsed;
      return parsed;
    } on DioException catch (e) {
      previewError.value = _messageOf(e, 'Import preview failed');
      return null;
    } catch (e) {
      previewError.value = e.toString();
      return null;
    } finally {
      isPreviewing.value = false;
    }
  }

  /// Preview allocation of all registered students from the database roster.
  Future<AllocationPreview?> previewAllStudents({String? purpose}) async {
    isPreviewing.value = true;
    previewError.value = null;
    preview.value = null;
    confirmation.value = null;
    try {
      final res = await api.dio.post(
        '/allocations/auto-allocate/preview',
        queryParameters: {
          if (purpose != null && purpose.trim().isNotEmpty)
            'purpose': purpose.trim(),
        },
      );
      final parsed = AllocationPreview.fromJson(
        Map<String, dynamic>.from(res.data as Map),
      );
      preview.value = parsed;
      return parsed;
    } on DioException catch (e) {
      previewError.value = _messageOf(e, 'Allocation preview failed');
      return null;
    } catch (e) {
      previewError.value = e.toString();
      return null;
    } finally {
      isPreviewing.value = false;
    }
  }

  Future<ConfirmationResult?> confirmPreview({String? batchId}) async {
    final id = batchId ?? preview.value?.batchId;
    if (id == null || id.isEmpty) {
      previewError.value = 'No preview batch to confirm';
      return null;
    }
    isConfirming.value = true;
    previewError.value = null;
    try {
      final res = await api.dio.post(
        '/allocations/import/confirm',
        data: {'batchId': id},
      );
      final parsed = ConfirmationResult.fromJson(
        Map<String, dynamic>.from(res.data as Map),
      );
      confirmation.value = parsed;
      await refreshAll();
      return parsed;
    } on DioException catch (e) {
      previewError.value = _messageOf(e, 'Confirmation failed');
      return null;
    } catch (e) {
      previewError.value = e.toString();
      return null;
    } finally {
      isConfirming.value = false;
    }
  }

  Future<Uint8List?> downloadTemplate({required bool isExcel}) async {
    try {
      final res = await api.dio.get<List<int>>(
        isExcel
            ? '/allocations/import/template/xlsx'
            : '/allocations/import/template/csv',
        options: Options(responseType: ResponseType.bytes),
      );
      final data = res.data;
      if (data == null) return null;
      return Uint8List.fromList(data);
    } catch (_) {
      return null;
    }
  }

  Future<Uint8List?> downloadBatchReport(
    String batchId, {
    required String format,
  }) async {
    try {
      final res = await api.dio.get<List<int>>(
        '/allocations/reports/allocation-history/$format',
        queryParameters: {'batchId': batchId},
        options: Options(responseType: ResponseType.bytes),
      );
      final data = res.data;
      if (data == null) return null;
      return Uint8List.fromList(data);
    } catch (_) {
      return null;
    }
  }

  // ---------------------------------------------------------------------
  // Transfers
  // ---------------------------------------------------------------------
  Future<List<Map<String, dynamic>>> transferHistory() async {
    try {
      final res = await api.dio.get('/allocations/reports/transfer-history');
      final data = res.data;
      Map<String, dynamic>? map;
      if (data is Map) {
        map = Map<String, dynamic>.from(data);
      }
      final rows = (map?['rows'] as List?) ?? const [];
      return rows
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
    } catch (_) {
      return [];
    }
  }

  Future<Map<String, dynamic>?> transfer({
    required String studentId,
    required String newBedId,
    String? reason,
  }) async {
    isTransferring.value = true;
    transferError.value = null;
    try {
      final res = await api.dio.post(
        '/allocations/transfer',
        data: {
          'studentId': studentId,
          'newBedId': newBedId,
          if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
        },
      );
      await refreshAll();
      return Map<String, dynamic>.from(res.data as Map);
    } on DioException catch (e) {
      transferError.value = _messageOf(e, 'Transfer failed');
      return null;
    } catch (e) {
      transferError.value = e.toString();
      return null;
    } finally {
      isTransferring.value = false;
    }
  }

  Future<Map<String, dynamic>?> cancelAllocation(
    String allocationId, {
    String? reason,
  }) async {
    isSaving.value = true;
    allocationError.value = null;
    try {
      final res = await api.dio.post(
        '/allocations/$allocationId/cancel',
        data: {if (reason != null) 'reason': reason.toString()},
      );
      await refreshAll();
      return Map<String, dynamic>.from(res.data as Map);
    } on DioException catch (e) {
      allocationError.value = _messageOf(e, 'Cancel failed');
      return null;
    } catch (e) {
      allocationError.value = e.toString();
      return null;
    } finally {
      isSaving.value = false;
    }
  }

  Future<Map<String, dynamic>?> studentHistory(String studentId) async {
    try {
      final res = await api.dio.get(
        '/allocations/student-detail/$studentId',
      );
      return Map<String, dynamic>.from(res.data as Map);
    } catch (_) {
      return null;
    }
  }

  Future<Map<String, dynamic>?> studentByCode(String code) async {
    try {
      final res = await api.dio.get(
        '/allocations/eligibility',
        queryParameters: {'studentId': code},
      );
      return Map<String, dynamic>.from(res.data as Map);
    } catch (_) {
      return null;
    }
  }

  // ---------------------------------------------------------------------
  // Settings / policy
  // ---------------------------------------------------------------------
  Future<Map<String, dynamic>?> loadPolicy() async {
    try {
      final res = await api.dio.get('/allocations/settings/policy');
      return Map<String, dynamic>.from(res.data as Map);
    } catch (_) {
      return null;
    }
  }

  Future<Map<String, dynamic>?> updatePolicy(Map<String, dynamic> patch) async {
    isSaving.value = true;
    allocationError.value = null;
    try {
      final res = await api.dio.put(
        '/allocations/settings/policy',
        data: patch,
      );
      return Map<String, dynamic>.from(res.data as Map);
    } on DioException catch (e) {
      allocationError.value = _messageOf(e, 'Saving policy failed');
      return null;
    } catch (e) {
      allocationError.value = e.toString();
      return null;
    } finally {
      isSaving.value = false;
    }
  }

  Future<Map<String, dynamic>?> updateEligibility(
    String studentId,
    Map<String, dynamic> fields,
  ) async {
    isSaving.value = true;
    allocationError.value = null;
    try {
      final res = await api.dio.patch(
        '/allocations/students/$studentId/eligibility',
        data: fields,
      );
      await loadStudents();
      return Map<String, dynamic>.from(res.data as Map);
    } on DioException catch (e) {
      allocationError.value = _messageOf(e, 'Updating eligibility failed');
      return null;
    } catch (e) {
      allocationError.value = e.toString();
      return null;
    } finally {
      isSaving.value = false;
    }
  }

  // ---------------------------------------------------------------------
  // Reports
  // ---------------------------------------------------------------------
  Future<Uint8List?> downloadReport(
    String reportType, {
    required String format,
    Map<String, String>? filters,
  }) async {
    try {
      final res = await api.dio.get<List<int>>(
        '/allocations/reports/$reportType/$format',
        queryParameters: filters,
        options: Options(responseType: ResponseType.bytes),
      );
      final data = res.data;
      if (data == null) return null;
      return Uint8List.fromList(data);
    } catch (_) {
      return null;
    }
  }

  Future<List<Map<String, dynamic>>> reportRows(
    String reportType, {
    Map<String, String>? filters,
  }) async {
    try {
      final res = await api.dio.get(
        '/allocations/reports/$reportType',
        queryParameters: filters,
      );
      final data = Map<String, dynamic>.from(res.data as Map);
      final rows = (data['rows'] as List?) ?? const [];
      return rows
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
    } catch (_) {
      return [];
    }
  }


  String _messageOf(DioException e, String fallback) {
    final body = e.response?.data;
    if (body is Map && body['message'] != null) {
      final msg = body['message'];
      if (msg is List) return msg.join(', ');
      return msg.toString();
    }
    if (body is String && body.trim().isNotEmpty) return body;
    if (e.response?.statusCode == 409) return 'Conflict: $fallback';
    return e.message ?? fallback;
  }
}

/// Convenience: decode JSON bytes (for template previews etc.).
String decodeUtf8(List<int> bytes) => utf8.decode(bytes, allowMalformed: true);