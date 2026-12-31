import 'dart:async';

import 'package:dio/dio.dart';
import 'package:get/get.dart';

import '../../../core/network/api_client.dart';

/// Student self-service password recovery controller:
///   forgot-password (email) → 6-digit OTP verification (with resend cooldown
///   and 5-attempt cap) → short-lived single-use reset token → reset-password.
class PasswordResetController extends GetxController {
  PasswordResetController({required this.api});

  final ApiClient api;

  final RxBool loading = false.obs;
  final RxString error = ''.obs;
  final RxString success = ''.obs;

  /// Registered email the OTP flow is bound to.
  final RxString email = ''.obs;

  /// Short-lived, single-use token issued after successful OTP verification.
  final RxString resetToken = ''.obs;

  /// Seconds remaining before a new OTP may be requested (60s cooldown).
  final RxInt resendCooldown = 0.obs;

  /// Remaining OTP verification attempts reported by the server.
  final RxnInt attemptsRemaining = RxnInt();

  Timer? _cooldownTimer;

  @override
  void onClose() {
    _cooldownTimer?.cancel();
    super.onClose();
  }

  void _startCooldown([int seconds = 60]) {
    _cooldownTimer?.cancel();
    resendCooldown.value = seconds;
    _cooldownTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (resendCooldown.value <= 1) {
        resendCooldown.value = 0;
        timer.cancel();
      } else {
        resendCooldown.value = resendCooldown.value - 1;
      }
    });
  }

  String _messageFrom(DioException e, String fallback) {
    final data = e.response?.data;
    if (data is Map && data['message'] != null) {
      final msg = data['message'];
      if (msg is List && msg.isNotEmpty) return msg.first.toString();
      return msg.toString();
    }
    return e.message ?? fallback;
  }

  /// Step 1 — request an OTP for the registered email. The backend always
  /// returns a generic message (no account enumeration).
  Future<bool> requestOtp(String emailAddress) async {
    loading.value = true;
    error.value = '';
    success.value = '';
    attemptsRemaining.value = null;
    try {
      final trimmed = emailAddress.trim();
      final res = await api.dio.post(
        '/auth/forgot-password',
        data: {'email': trimmed},
      );
      email.value = trimmed;
      final data = res.data;
      success.value = data is Map && data['message'] != null
          ? data['message'].toString()
          : 'If the email is registered, a 6-digit verification code has been sent.';
      _startCooldown(60);
      return true;
    } on DioException catch (e) {
      if (e.response?.statusCode == 429) {
        final retry = e.response?.data is Map
            ? e.response!.data['retryAfter']
            : null;
        if (retry is num) _startCooldown(retry.toInt());
      }
      error.value = _messageFrom(e, 'Request failed');
      return false;
    } finally {
      loading.value = false;
    }
  }

  /// Step 2 — verify the 6-digit OTP. On success the server issues a
  /// short-lived single-use reset token which is kept in [resetToken].
  Future<bool> verifyOtp(String otp) async {
    loading.value = true;
    error.value = '';
    success.value = '';
    try {
      final res = await api.dio.post(
        '/auth/verify-reset-otp',
        data: {'email': email.value.trim(), 'otp': otp.trim()},
      );
      final data = res.data;
      if (data is Map && data['resetToken'] != null) {
        resetToken.value = data['resetToken'].toString();
        success.value = 'Verification successful.';
        return true;
      }
      error.value = 'Verification failed: no reset token returned';
      return false;
    } on DioException catch (e) {
      final data = e.response?.data;
      if (data is Map && data['attemptsRemaining'] != null) {
        attemptsRemaining.value = int.tryParse(
          data['attemptsRemaining'].toString(),
        );
      }
      error.value = _messageFrom(e, 'OTP verification failed');
      return false;
    } finally {
      loading.value = false;
    }
  }

  /// Resend the OTP after the 60-second cooldown has elapsed.
  Future<bool> resendOtp() async {
    if (resendCooldown.value > 0) {
      error.value =
          'Please wait ${resendCooldown.value}s before requesting a new code.';
      return false;
    }
    loading.value = true;
    error.value = '';
    success.value = '';
    attemptsRemaining.value = null;
    try {
      final res = await api.dio.post(
        '/auth/resend-reset-otp',
        data: {'email': email.value.trim()},
      );
      final data = res.data;
      success.value = data is Map && data['message'] != null
          ? data['message'].toString()
          : 'A new verification code has been sent.';
      _startCooldown(60);
      return true;
    } on DioException catch (e) {
      if (e.response?.statusCode == 429) {
        final retry = e.response?.data is Map
            ? e.response!.data['retryAfter']
            : null;
        if (retry is num) _startCooldown(retry.toInt());
      }
      error.value = _messageFrom(e, 'Unable to resend code');
      return false;
    } finally {
      loading.value = false;
    }
  }

  /// Step 3 — reset the password with the token from OTP verification.
  Future<bool> resetPassword(
    String token,
    String password,
    String confirm,
  ) async {
    loading.value = true;
    error.value = '';
    success.value = '';
    try {
      await api.dio.post(
        '/auth/reset-password',
        data: {
          'token': token,
          'password': password,
          'confirmPassword': confirm,
        },
      );
      resetToken.value = '';
      success.value = 'Password reset successful. Please log in.';
      return true;
    } on DioException catch (e) {
      error.value = _messageFrom(e, 'Reset failed');
      return false;
    } finally {
      loading.value = false;
    }
  }
}
