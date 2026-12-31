import 'dart:async';

import 'package:dio/dio.dart';
import 'package:get/get.dart';

import '../../../core/network/api_client.dart';
import '../../../core/storage/local_db.dart';

class StudentsController extends GetxController {
  final ApiClient api;
  final LocalDb localDb;

  StudentsController({required this.api, required this.localDb});

  final isLoading = false.obs;
  final isOfflineCache = false.obs;
  final error = RxnString();
  final searchQuery = ''.obs;
  final students = RxList<dynamic>();

  @override
  void onInit() {
    super.onInit();
    loadStudents();
  }

  Future<void> loadStudents() async {
    isLoading.value = true;
    error.value = null;
    isOfflineCache.value = false;

    try {
      final res = await api.dio.get('/students');
      final data = res.data;
      final list = <Map<String, dynamic>>[];

      if (data is List) {
        for (final row in data) {
          if (row is Map) {
            list.add(_normalizeStudent(Map<String, dynamic>.from(row)));
          }
        }
      } else if (data is Map && data['items'] is List) {
        for (final row in (data['items'] as List)) {
          if (row is Map) {
            list.add(_normalizeStudent(Map<String, dynamic>.from(row)));
          }
        }
      }

      students.assignAll(list);
      await _cacheStudents(list);
    } on DioException catch (e) {
      final cached = await _readCachedStudents();
      if (cached.isNotEmpty) {
        students.assignAll(cached);
        isOfflineCache.value = true;
      } else {
        final body = e.response?.data;
        error.value = body is Map && body['message'] != null
            ? body['message'].toString()
            : (e.message ?? 'Failed to load students');
      }
    } catch (e) {
      error.value = e.toString();
    } finally {
      isLoading.value = false;
    }
  }

  Future<bool> createStudent({
    required String studentId,
    required String fullName,
    required String department,
    required int yearOfStudy,
    String email = '',
    String gender = 'MALE',
    String? phone,
    String status = 'Active',
    String? currentRoom,
  }) async {
    final payload = <String, dynamic>{
      'studentId': studentId.trim(),
      'fullName': fullName.trim(),
      'department': department.trim(),
      'yearOfStudy': yearOfStudy,
      'gender': gender.trim().toUpperCase(),
      if (email.trim().isNotEmpty) 'email': email.trim().toLowerCase(),
      if (phone != null && phone.trim().isNotEmpty) 'phone': phone.trim(),
      'status': status,
    };

    try {
      await api.dio.post('/students', data: payload);
      await loadStudents();
      return true;
    } on DioException catch (e) {
      final statusCode = e.response?.statusCode;
      final body = e.response?.data;
      final serverMessage = body is Map && body['message'] != null
          ? body['message'].toString()
          : null;
      // Only fall back to the offline queue for network/5xx failures. A 4xx
      // (e.g. 400 validation, 409 duplicate) is a real failure and must be
      // surfaced, never masked as "saved locally".
      if (statusCode != null && statusCode < 500) {
        error.value = serverMessage ?? (e.message ?? 'Failed to create student');
        return false;
      }
      final normalized = _normalizeStudent({
        'student_id': studentId.trim(),
        'full_name': fullName.trim(),
        'email': email.trim(),
        'department': department.trim(),
        'year_of_study': yearOfStudy,
        'gender': gender,
        'status': status,
        'current_room': currentRoom?.trim(),
      });
      await _cacheStudents([normalized]);
      students.insert(0, normalized);
      isOfflineCache.value = true;
      error.value = serverMessage ?? 'Saved locally (API unavailable)';
      return false;
    }
  }

  List<dynamic> get filteredStudents {
    final q = searchQuery.value.trim().toLowerCase();
    if (q.isEmpty) return students;
    return students.where((item) {
      final row = item as Map;
      final id = (row['student_id'] ?? '').toString().toLowerCase();
      final name = (row['full_name'] ?? '').toString().toLowerCase();
      final dept = (row['department'] ?? '').toString().toLowerCase();
      return id.contains(q) || name.contains(q) || dept.contains(q);
    }).toList();
  }

  Map<String, dynamic> _normalizeStudent(Map<String, dynamic> raw) {
    final yearRaw =
        raw['year_of_study'] ?? raw['yearOfStudy'] ?? raw['year'] ?? 1;
    final year = yearRaw is int
        ? yearRaw
        : int.tryParse(yearRaw.toString()) ?? 1;
    final roomRaw = raw['current_room'] ?? raw['currentRoom'];

    return <String, dynamic>{
      'student_id': (raw['student_id'] ?? raw['studentId'] ?? raw['id'] ?? '')
          .toString(),
      'full_name': (raw['full_name'] ?? raw['fullName'] ?? raw['name'] ?? '')
          .toString(),
      'department': (raw['department'] ?? '').toString(),
      'year_of_study': year,
      'status': (raw['status'] ?? 'Active').toString(),
      'current_room': roomRaw == null || roomRaw.toString().isEmpty
          ? null
          : roomRaw.toString(),
    };
  }

  Future<void> _cacheStudents(List<Map<String, dynamic>> rows) async {
    if (rows.isEmpty) return;
    final db = await localDb.database;
    final batch = db.batch();
    for (final row in rows) {
      final id = (row['student_id'] ?? '').toString();
      if (id.isEmpty) continue;
      batch.rawInsert(
        '''
        INSERT OR REPLACE INTO student_cache
          (student_id, full_name, department, year_of_study, status, current_room)
        VALUES (?, ?, ?, ?, ?, ?)
        ''',
        [
          id,
          (row['full_name'] ?? '').toString(),
          (row['department'] ?? '').toString(),
          row['year_of_study'] ?? 1,
          (row['status'] ?? 'Active').toString(),
          row['current_room'],
        ],
      );
    }
    await batch.commit(noResult: true);
  }

  Future<List<Map<String, dynamic>>> _readCachedStudents() async {
    final db = await localDb.database;
    final rows = await db.query('student_cache', orderBy: 'full_name ASC');
    return rows.map((r) => Map<String, dynamic>.from(r)).toList();
  }
}
