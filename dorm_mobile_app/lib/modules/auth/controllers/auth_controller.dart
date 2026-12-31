import 'package:dio/dio.dart';
import 'package:get/get.dart';

import '../../../services/auth_session_service.dart';
import '../../../services/secure_storage_service.dart';
import '../../../services/sync_service.dart';

import '../../../core/network/api_client.dart';

class AuthController extends GetxController {
  final RxnString avatarUrl = RxnString();

  void setAvatarUrl(String? rawUrl) {
    final trimmed = rawUrl?.trim();
    avatarUrl.value = (trimmed == null || trimmed.isEmpty) ? null : trimmed;
  }

  void hydrateAvatarFromPayload(dynamic payload) {
    if (payload is! Map) return;
    final candidates = <dynamic>[
      payload,
      if (payload['data'] is Map) payload['data'],
      if (payload['user'] is Map) payload['user'],
      if (payload['data'] is Map && (payload['data'] as Map)['user'] is Map)
        (payload['data'] as Map)['user'],
    ];

    for (final map in candidates) {
      if (map is! Map) continue;
      final raw =
          map['avatarUrl'] ??
          map['avatar_url'] ??
          map['photoUrl'] ??
          map['photo_url'];
      if (raw != null && raw.toString().trim().isNotEmpty) {
        setAvatarUrl(raw.toString());
        return;
      }
    }
  }

  Future<void> refreshMeAvatar() async {
    try {
      final res = await api.dio.get('/auth/me');
      hydrateAvatarFromPayload(res.data);
    } catch (_) {}
  }

  final ApiClient api;
  AuthController({required this.api});

  final isLoading = false.obs;
  final error = RxnString();
  final accessToken = RxnString();
  final userRole = ''.obs;
  final userEmail = ''.obs;

  /// Whether the gate currently renders the authenticated shell. Managed by
  /// `RootGate`, but observable so an `Obx` can depend on it.
  final authenticated = false.obs;

  /// True when the logged-in account still uses an admin-provisioned initial
  /// password and must change it before reaching the dashboard.
  final mustChangePassword = false.obs;

  bool get needsPasswordChange => mustChangePassword.value;

  /// Called after a successful /auth/change-password with the fresh token pair.
  void markPasswordChanged(String newAccessToken) {
    accessToken.value = newAccessToken;
    api.dio.options.headers['Authorization'] = 'Bearer $newAccessToken';
    mustChangePassword.value = false;
  }

  bool get isStudent => userRole.value.trim().toUpperCase() == 'STUDENT';
  bool get isAdmin => userRole.value.trim().toUpperCase() == 'ADMIN';

  Future<bool> login({
    required String email,
    required String password,
    String? baseUrl,
  }) async {
    isLoading.value = true;
    error.value = null;
    try {
      if (baseUrl != null && baseUrl.trim().isNotEmpty) {
        api.dio.options.baseUrl = baseUrl.trim();
      }

      final res = await api.dio.post(
        '/auth/login',
        data: {'email': email.trim(), 'password': password},
      );

      final data = res.data;
      final token = data is Map
          ? (data['accessToken'] ?? data['access_token'] ?? data['token'])
                ?.toString()
          : null;

      if (token == null || token.isEmpty) {
        error.value = 'Login succeeded but no access token returned';
        return false;
      }

      final rawRole = data is Map
          ? (data['user'] is Map
                ? (data['user']['role'] ?? data['role'])
                : data['role'])
          : null;

      final resolvedRole = (rawRole ?? '').toString().trim().toUpperCase();

      if (resolvedRole.isEmpty) {
        error.value = 'Login response does not contain a valid user role';
        return false;
      }

      accessToken.value = token;
      userRole.value = resolvedRole;
      api.dio.options.headers['Authorization'] = 'Bearer $token';

      final rawMustChange = data is Map
          ? (data['mustChangePassword'] ??
                (data['user'] is Map
                    ? (data['user'] as Map)['mustChangePassword']
                    : null))
          : null;
      mustChangePassword.value = rawMustChange == true;

      if (!Get.isRegistered<AuthSessionService>()) {
        Get.put<AuthSessionService>(AuthSessionService(), permanent: true);
      }

      Get.find<AuthSessionService>().setSession(
        accessToken: token,
        userRole: resolvedRole,
      );

      // Persist the token in the platform's secure keystore.
      try {
        if (!Get.isRegistered<SecureStorageService>()) {
          Get.put<SecureStorageService>(
            SecureStorageService(),
            permanent: true,
          );
        }
        await Get.find<SecureStorageService>().saveSession(
          token: token,
          role: resolvedRole,
        );
      } catch (_) {}

      if (data is Map && data['user'] is Map) {
        final user = data['user'] as Map;
        userEmail.value = (user['email'] ?? email).toString();
      } else {
        userEmail.value = email.trim();
      }

      return true;
    } on DioException catch (e) {
      final body = e.response?.data;
      error.value = body is Map && body['message'] != null
          ? body['message'].toString()
          : (e.message ?? 'Login failed');
      return false;
    } catch (e) {
      error.value = e.toString();
      return false;
    } finally {
      isLoading.value = false;
    }
  }

  Future<void> logout() async {
    authenticated.value = false;
    accessToken.value = null;
    userRole.value = '';
    userEmail.value = '';
    mustChangePassword.value = false;
    api.dio.options.headers.remove('Authorization');
    // Clear secure tokens and all locally cached data (security policy).
    try {
      if (Get.isRegistered<SecureStorageService>()) {
        await Get.find<SecureStorageService>().clearSession();
      }
    } catch (_) {}
    try {
      if (Get.isRegistered<SyncService>()) {
        await Get.find<SyncService>().localDb.clearAllCachedData();
        await Get.find<SyncService>().refreshLocalState();
      }
    } catch (_) {}
  }

  /// Try to restore a previously stored session (for offline reopening).
  Future<bool> restoreSession() async {
    try {
      if (!Get.isRegistered<SecureStorageService>()) {
        Get.put<SecureStorageService>(SecureStorageService(), permanent: true);
      }
      final storage = Get.find<SecureStorageService>();
      final token = await storage.readToken();
      if (token == null || token.isEmpty) return false;
      final role = (await storage.readRole()) ?? '';
      accessToken.value = token;
      userRole.value = role;
      api.dio.options.headers['Authorization'] = 'Bearer $token';
      // Restored sessions must verify whether a password change is still due.
      try {
        final res = await api.dio.get('/auth/me');
        final data = res.data;
        if (data is Map) {
          mustChangePassword.value = data['mustChangePassword'] == true;
          if (data['email'] != null) userEmail.value = data['email'].toString();
        }
      } catch (_) {}
      return true;
    } catch (_) {
      return false;
    }
  }

  // -----------------------------------------------------------------------
  // Student account activation (email OTP → set own password → login)
  // -----------------------------------------------------------------------

  final activationMessage = RxnString();
  final activationError = RxnString();
  final activationLoading = false.obs;
  final activationAttemptsRemaining = RxnInt();

  /// Requests (or resends) an account activation code for the given email or
  /// Student ID. The backend returns a generic message.
  Future<bool> requestActivation(String identifier) async {
    activationLoading.value = true;
    activationError.value = null;
    activationMessage.value = null;
    try {
      final res = await api.dio.post(
        '/auth/request-activation',
        data: {'identifier': identifier.trim()},
      );
      final data = res.data;
      activationMessage.value = data is Map && data['message'] != null
          ? data['message'].toString()
          : 'If the account needs activation, a code has been sent.';
      return true;
    } on DioException catch (e) {
      activationError.value = _extractMessage(e, 'Unable to send activation code');
      return false;
    } catch (e) {
      activationError.value = e.toString();
      return false;
    } finally {
      activationLoading.value = false;
    }
  }

  /// Verifies the activation OTP and sets the student's permanent password.
  Future<bool> activateAccount({
    required String identifier,
    required String otp,
    required String password,
    required String confirmPassword,
  }) async {
    activationLoading.value = true;
    activationError.value = null;
    activationAttemptsRemaining.value = null;
    try {
      await api.dio.post(
        '/auth/activate-account',
        data: {
          'identifier': identifier.trim(),
          'otp': otp.trim(),
          'password': password,
          'confirmPassword': confirmPassword,
        },
      );
      return true;
    } on DioException catch (e) {
      final body = e.response?.data;
      if (body is Map && body['attemptsRemaining'] is num) {
        activationAttemptsRemaining.value =
            (body['attemptsRemaining'] as num).toInt();
      }
      activationError.value = _extractMessage(e, 'Activation failed');
      return false;
    } catch (e) {
      activationError.value = e.toString();
      return false;
    } finally {
      activationLoading.value = false;
    }
  }

  String _extractMessage(DioException e, String fallback) {
    final body = e.response?.data;
    if (body is Map && body['message'] != null) {
      final msg = body['message'];
      if (msg is String) return msg;
      if (msg is List && msg.isNotEmpty) return msg.join(', ');
    }
    return e.message ?? fallback;
  }
}
