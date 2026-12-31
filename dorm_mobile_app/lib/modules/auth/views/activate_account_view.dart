import 'dart:async';

import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../../core/theme/app_theme.dart';
import '../controllers/auth_controller.dart';
import '../password_validators.dart';

/// Student account activation: request an email OTP, verify it, and set a
/// permanent password. Uses the real `/auth/request-activation` and
/// `/auth/activate-account` endpoints.
class ActivateAccountView extends StatefulWidget {
  final String initialIdentifier;
  final AuthController? authController;

  const ActivateAccountView({
    super.key,
    this.initialIdentifier = '',
    this.authController,
  });

  @override
  State<ActivateAccountView> createState() => _ActivateAccountViewState();
}

class _ActivateAccountViewState extends State<ActivateAccountView> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _identifierController;
  final _otpController = TextEditingController();
  final _passwordController = TextEditingController();
  final _confirmController = TextEditingController();

  final _obscurePassword = true.obs;
  final _obscureConfirm = true.obs;
  final _step = 1.obs; // 1 = request code, 2 = verify + set password
  final _resendCooldown = 0.obs;
  Timer? _timer;

  AuthController get _auth {
    if (widget.authController != null) return widget.authController!;
    if (Get.isRegistered<AuthController>()) return Get.find<AuthController>();
    return Get.put(AuthController(api: Get.find()));
  }

  @override
  void initState() {
    super.initState();
    _identifierController = TextEditingController(
      text: widget.initialIdentifier.trim(),
    );
  }

  @override
  void dispose() {
    _timer?.cancel();
    _identifierController.dispose();
    _otpController.dispose();
    _passwordController.dispose();
    _confirmController.dispose();
    super.dispose();
  }

  void _startCooldown() {
    _resendCooldown.value = 60;
    _timer?.cancel();
    _timer = Timer.periodic(const Duration(seconds: 1), (t) {
      if (_resendCooldown.value <= 1) {
        _resendCooldown.value = 0;
        t.cancel();
      } else {
        _resendCooldown.value--;
      }
    });
  }

  Future<void> _requestCode({bool isResend = false}) async {
    final identifier = _identifierController.text.trim();
    if (identifier.isEmpty) {
      _auth.activationError.value = 'Enter your Student ID or email address';
      return;
    }
    final ok = await _auth.requestActivation(identifier);
    if (!mounted) return;
    if (ok) {
      _step.value = 2;
      _startCooldown();
      if (isResend) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('A new activation code has been sent')),
        );
      }
    }
  }

  Future<void> _activate() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    final ok = await _auth.activateAccount(
      identifier: _identifierController.text.trim(),
      otp: _otpController.text.trim(),
      password: _passwordController.text,
      confirmPassword: _confirmController.text,
    );
    if (!mounted) return;
    if (ok) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Account activated. You can now sign in.'),
        ),
      );
      Get.back<void>();
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Activate Student Account')),
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: Form(
              key: _formKey,
              child: Obx(() {
                final step = _step.value;
                final error = _auth.activationError.value;
                final remaining = _auth.activationAttemptsRemaining.value;
                final loading = _auth.activationLoading.value;
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      'Welcome to Woldia University Dormitory System',
                      style: theme.textTheme.titleLarge,
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Enter your Student ID or university email to receive a '
                      '6-digit activation code, then create your own password.',
                      style: theme.textTheme.bodyMedium,
                    ),
                    const SizedBox(height: 20),
                    TextFormField(
                      controller: _identifierController,
                      decoration: const InputDecoration(
                        labelText: 'Student ID or Email',
                        prefixIcon: Icon(Icons.badge_outlined),
                      ),
                      validator: (v) =>
                          (v == null || v.trim().isEmpty) ? 'Required' : null,
                    ),
                    if (step == 1) ...[
                      const SizedBox(height: 16),
                      FilledButton.icon(
                        onPressed: loading ? null : () => _requestCode(),
                        icon: const Icon(Icons.email_outlined),
                        label: Text(
                          loading ? 'Sending…' : 'Send Activation Code',
                        ),
                      ),
                    ],
                    if (step == 2) ...[
                      const SizedBox(height: 16),
                      TextFormField(
                        controller: _otpController,
                        keyboardType: TextInputType.number,
                        maxLength: 6,
                        decoration: const InputDecoration(
                          labelText: '6-digit Activation Code',
                          prefixIcon: Icon(Icons.verified_outlined),
                          counterText: '',
                        ),
                        validator: (v) {
                          final t = (v ?? '').trim();
                          if (!RegExp(r'^\d{6}$').hasMatch(t)) {
                            return 'Enter the 6-digit code';
                          }
                          return null;
                        },
                      ),
                      const SizedBox(height: 12),
                      Obx(
                        () => TextFormField(
                          controller: _passwordController,
                          obscureText: _obscurePassword.value,
                          decoration: InputDecoration(
                            labelText: 'Create Password',
                            prefixIcon: const Icon(Icons.lock_outline),
                            suffixIcon: IconButton(
                              onPressed: () => _obscurePassword.toggle(),
                              icon: Icon(
                                _obscurePassword.value
                                    ? Icons.visibility_off
                                    : Icons.visibility,
                              ),
                            ),
                          ),
                          validator: PasswordValidators.validateNewPassword,
                        ),
                      ),
                      const SizedBox(height: 12),
                      Obx(
                        () => TextFormField(
                          controller: _confirmController,
                          obscureText: _obscureConfirm.value,
                          decoration: InputDecoration(
                            labelText: 'Confirm Password',
                            prefixIcon: const Icon(Icons.lock_outline),
                            suffixIcon: IconButton(
                              onPressed: () => _obscureConfirm.toggle(),
                              icon: Icon(
                                _obscureConfirm.value
                                    ? Icons.visibility_off
                                    : Icons.visibility,
                              ),
                            ),
                          ),
                          validator: (v) => PasswordValidators.validateConfirm(
                            v,
                            _passwordController.text,
                          ),
                        ),
                      ),
                      if (remaining != null) ...[
                        const SizedBox(height: 8),
                        Text(
                          '$remaining attempt(s) remaining',
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: AppTheme.warning,
                          ),
                        ),
                      ],
                      const SizedBox(height: 16),
                      FilledButton.icon(
                        onPressed: loading ? null : _activate,
                        icon: const Icon(Icons.check_circle_outline),
                        label: Text(
                          loading ? 'Activating…' : 'Activate Account',
                        ),
                      ),
                      const SizedBox(height: 8),
                      TextButton(
                        onPressed: _resendCooldown.value > 0 || loading
                            ? null
                            : () => _requestCode(isResend: true),
                        child: Text(
                          _resendCooldown.value > 0
                              ? 'Resend code in ${_resendCooldown.value}s'
                              : 'Resend activation code',
                        ),
                      ),
                    ],
                    if (error != null && error.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppTheme.danger.withValues(alpha: 0.08),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: AppTheme.danger.withValues(alpha: 0.4),
                          ),
                        ),
                        child: Text(
                          error,
                          style: const TextStyle(color: AppTheme.danger),
                        ),
                      ),
                    ],
                  ],
                );
              }),
            ),
          ),
        ),
      ),
    );
  }
}
