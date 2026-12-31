import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../../core/network/api_client.dart';
import '../controllers/auth_controller.dart';
import '../password_validators.dart';

/// Mandatory screen shown when a student logs in with an admin-provisioned
/// initial password (`mustChangePassword == true`). The student must set a
/// new password before the app grants dashboard access.
class MustChangePasswordView extends StatefulWidget {
  const MustChangePasswordView({
    super.key,
    required this.authController,
    required this.email,
    this.viaOtp = false,
  });

  final AuthController authController;
  final String email;

  /// When true the student arrived via OTP reset (no current password needed).
  final bool viaOtp;

  @override
  State<MustChangePasswordView> createState() => _MustChangePasswordViewState();
}

class _MustChangePasswordViewState extends State<MustChangePasswordView> {
  final _formKey = GlobalKey<FormState>();
  final _currentController = TextEditingController();
  final _newController = TextEditingController();
  final _confirmController = TextEditingController();
  bool _obscureCurrent = true;
  bool _obscureNew = true;
  bool _obscureConfirm = true;
  bool _submitting = false;
  String? _error;

  @override
  void dispose() {
    _currentController.dispose();
    _newController.dispose();
    _confirmController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final api = Get.find<ApiClient>();
      final res = await api.dio.post(
        '/auth/change-password',
        data: {
          if (!widget.viaOtp) 'currentPassword': _currentController.text,
          'newPassword': _newController.text,
          'confirmPassword': _confirmController.text,
        },
      );
      final data = res.data;
      if (data is Map && data['accessToken'] != null) {
        final token = data['accessToken'].toString();
        api.dio.options.headers['Authorization'] = 'Bearer $token';
        widget.authController.markPasswordChanged(token);
      }
      widget.authController.mustChangePassword.value = false;
      if (!mounted) return;
      Navigator.of(context).popUntil((route) => route.isFirst);
    } on DioException catch (e) {
      final body = e.response?.data;
      final message = body is Map && body['message'] != null
          ? (body['message'] is List
                ? (body['message'] as List).first.toString()
                : body['message'].toString())
          : e.message ?? 'Unable to change password';
      setState(() => _error = message);
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  InputDecoration _decoration(
    String label,
    IconData icon,
    VoidCallback toggle,
    bool obscure,
  ) {
    return InputDecoration(
      labelText: label,
      prefixIcon: Icon(icon),
      suffixIcon: IconButton(
        tooltip: obscure ? 'Show' : 'Hide',
        icon: Icon(obscure ? Icons.visibility : Icons.visibility_off),
        onPressed: toggle,
      ),
      border: const OutlineInputBorder(),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Change Password'),
        automaticallyImplyLeading: false,
        actions: [
          IconButton(
            tooltip: 'Log out',
            icon: const Icon(Icons.logout),
            onPressed: () async {
              await widget.authController.logout();
              Get.offAllNamed('/login');
            },
          ),
        ],
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Form(
            key: _formKey,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: theme.colorScheme.tertiaryContainer,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        Icons.security_rounded,
                        color: theme.colorScheme.onTertiaryContainer,
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Text(
                          'Your account was created by the administrator with '
                          'your Student ID as the initial password. You must '
                          'set a new password before continuing.',
                          style: TextStyle(
                            color: theme.colorScheme.onTertiaryContainer,
                            fontSize: 13,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 20),
                Text(
                  widget.email,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
                const SizedBox(height: 16),
                if (!widget.viaOtp) ...[
                  TextFormField(
                    controller: _currentController,
                    obscureText: _obscureCurrent,
                    decoration: _decoration(
                      'Current Password',
                      Icons.lock_outline,
                      () => setState(() => _obscureCurrent = !_obscureCurrent),
                      _obscureCurrent,
                    ),
                    validator: (v) => (v == null || v.isEmpty)
                        ? 'Current password is required'
                        : null,
                  ),
                  const SizedBox(height: 14),
                ],
                TextFormField(
                  controller: _newController,
                  obscureText: _obscureNew,
                  autofillHints: const [AutofillHints.newPassword],
                  decoration:
                      _decoration(
                        'New Password',
                        Icons.lock_reset,
                        () => setState(() => _obscureNew = !_obscureNew),
                        _obscureNew,
                      ).copyWith(
                        helperText: 'At least 8 characters, uppercase, lowercase and a number',
                      ),
                  validator: PasswordValidators.validateNewPassword,
                ),
                const SizedBox(height: 14),
                TextFormField(
                  controller: _confirmController,
                  obscureText: _obscureConfirm,
                  autofillHints: const [AutofillHints.newPassword],
                  decoration: _decoration(
                    'Confirm New Password',
                    Icons.lock_reset,
                    () => setState(() => _obscureConfirm = !_obscureConfirm),
                    _obscureConfirm,
                  ),
                  validator: (v) => PasswordValidators.validateConfirm(
                    v,
                    _newController.text,
                  ),
                ),
                const SizedBox(height: 16),
                if (_error != null)
                  Container(
                    padding: const EdgeInsets.all(12),
                    margin: const EdgeInsets.only(bottom: 12),
                    decoration: BoxDecoration(
                      color: theme.colorScheme.errorContainer,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      _error!,
                      style: TextStyle(
                        color: theme.colorScheme.onErrorContainer,
                        fontSize: 13,
                      ),
                    ),
                  ),
                FilledButton.icon(
                  onPressed: _submitting ? null : _submit,
                  icon: _submitting
                      ? const SizedBox(
                          height: 18,
                          width: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.check_rounded),
                  label: Text(_submitting ? 'Updating...' : 'Change Password'),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(50),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
