import 'package:flutter/material.dart';
import 'package:get/get.dart';

import 'forgot_password_view.dart';
import 'activate_account_view.dart';

class LoginView extends StatefulWidget {
  const LoginView({
    super.key,
    this.authController,
    this.initialServerUrl = 'http://127.0.0.1:3000',
    this.onSuccess,
    this.onServerUrlChanged,
  });

  final dynamic authController;
  final String initialServerUrl;
  final VoidCallback? onSuccess;
  final ValueChanged<String>? onServerUrlChanged;

  @override
  State<LoginView> createState() => _LoginViewState();
}

class _LoginViewState extends State<LoginView> {
  final GlobalKey<FormState> _formKey = GlobalKey<FormState>();
  late final TextEditingController _emailController;
  late final TextEditingController _passwordController;

  final RxBool _obscurePassword = true.obs;
  final RxBool _rememberMe = true.obs;
  final RxBool _isSubmitting = false.obs;
  final RxnString _errorMessage = RxnString();
  late final RxString _serverUrl;

  // Theme-derived brand colors so the login screen follows the active accent
  // theme (defaults to the Smart Campus blue palette).
  ColorScheme get _scheme => Theme.of(context).colorScheme;
  Color get _brandBlue => _scheme.primary;
  Color get _brandDark => _scheme.onSurface;
  Color get _softBadge => _scheme.primaryContainer;
  Color get _borderBlue => _scheme.primary;
  Color get _borderGray => _scheme.outline;
  Color get _mutedText => _scheme.onSurfaceVariant;

  dynamic get _controller => widget.authController;

  @override
  void initState() {
    super.initState();
    _emailController = TextEditingController(
      text: _readControllerText(const [
        'emailController',
        'emailTextController',
      ], fallback: 'admin@dorm.edu'),
    );
    _passwordController = TextEditingController(
      text: _readControllerText(const [
        'passwordController',
        'passwordTextController',
      ], fallback: 'Admin@12345'),
    );
    _serverUrl = widget.initialServerUrl.obs;
  }

  @override
  void dispose() {
    _emailController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  String _readControllerText(List<String> keys, {required String fallback}) {
    final ctrl = _controller;
    if (ctrl == null) return fallback;
    for (final key in keys) {
      try {
        final text = switch (key) {
          'emailController' => ctrl.emailController?.text,
          'emailTextController' => ctrl.emailTextController?.text,
          'passwordController' => ctrl.passwordController?.text,
          'passwordTextController' => ctrl.passwordTextController?.text,
          _ => null,
        };
        if (text is String && text.isNotEmpty) return text;
      } catch (_) {}
    }
    return fallback;
  }

  void _applyServerUrl(String url) {
    _serverUrl.value = url;
    widget.onServerUrlChanged?.call(url);
    final ctrl = _controller;
    if (ctrl == null) return;
    for (final fn in <void Function()>[
      () => ctrl.setServerUrl(url),
      () => ctrl.setBaseUrl(url),
      () => ctrl.updateServerUrl(url),
      () => ctrl.apiClient?.setBaseUrl(url),
    ]) {
      try {
        fn();
        return;
      } catch (_) {}
    }
  }

  String? _readControllerError(dynamic ctrl) {
    if (ctrl == null) return null;
    for (final fn in <dynamic Function()>[
      () => ctrl.errorMessage?.value,
      () => ctrl.errorMessage,
      () => ctrl.error?.value,
      () => ctrl.error,
    ]) {
      try {
        final v = fn();
        if (v is String && v.trim().isNotEmpty) return v.trim();
      } catch (_) {}
    }
    return null;
  }

  bool get _controllerLoading {
    final ctrl = _controller;
    if (ctrl == null) return false;
    for (final fn in <dynamic Function()>[
      () => ctrl.isLoading?.value,
      () => ctrl.isLoading,
    ]) {
      try {
        final v = fn();
        if (v is bool) return v;
      } catch (_) {}
    }
    return false;
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;

    final email = _emailController.text.trim();
    final password = _passwordController.text;
    final baseUrl = _serverUrl.value.trim();

    _errorMessage.value = null;
    _isSubmitting.value = true;

    try {
      final ctrl = _controller;
      if (ctrl == null) {
        throw StateError('AuthController is not attached.');
      }

      try {
        ctrl.rememberMe?.value = _rememberMe.value;
      } catch (_) {}

      final dynamic result = await ctrl.login(
        email: email,
        password: password,
        baseUrl: baseUrl.isEmpty ? null : baseUrl,
      );

      if (result is bool && !result) {
        throw StateError(_readControllerError(ctrl) ?? 'Sign in failed.');
      }

      if (!mounted) return;
      widget.onSuccess?.call();
    } catch (e) {
      _errorMessage.value = _readControllerError(_controller) ?? e.toString();
    } finally {
      _isSubmitting.value = false;
    }
  }

  Future<void> _openServerUrlDialog() async {
    final controller = TextEditingController(text: _serverUrl.value);
    final chosen = await showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Server URL'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: controller,
              decoration: const InputDecoration(
                labelText: 'API Base URL',
                hintText: 'http://127.0.0.1:3000',
              ),
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              children: [
                ActionChip(
                  label: const Text('127.0.0.1:3000'),
                  onPressed: () =>
                      Navigator.pop(dialogContext, 'http://127.0.0.1:3000'),
                ),
                ActionChip(
                  label: const Text('localhost:3000'),
                  onPressed: () =>
                      Navigator.pop(dialogContext, 'http://localhost:3000'),
                ),
                ActionChip(
                  label: const Text('10.0.2.2:3000'),
                  onPressed: () =>
                      Navigator.pop(dialogContext, 'http://10.0.2.2:3000'),
                ),
              ],
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () =>
                Navigator.pop(dialogContext, controller.text.trim()),
            child: const Text('Save'),
          ),
        ],
      ),
    );
    controller.dispose();
    if (chosen != null && chosen.isNotEmpty) {
      _applyServerUrl(chosen);
    }
  }

  void _showSnack(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      body: LayoutBuilder(
        builder: (context, constraints) {
          return SingleChildScrollView(
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: constraints.maxHeight),
              child: IntrinsicHeight(
                child: Column(
                  children: [
                    Stack(
                      clipBehavior: Clip.none,
                      children: [
                        SizedBox(
                          height: 290,
                          width: double.infinity,
                          child: Stack(
                            fit: StackFit.expand,
                            children: [
                              CustomPaint(painter: _CampusScenePainter()),
                              CustomPaint(painter: _HeaderBlueCurvePainter()),
                              SafeArea(
                                bottom: false,
                                child: Padding(
                                  padding: const EdgeInsets.fromLTRB(
                                    16,
                                    14,
                                    16,
                                    0,
                                  ),
                                  child: Row(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      _BrandEmblem(color: _brandBlue),
                                      const SizedBox(width: 10),
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            Text(
                                              'Dormitory\nManagement\nSystem',
                                              style: TextStyle(
                                                fontSize: 21,
                                                height: 1.08,
                                                fontWeight: FontWeight.w800,
                                                color: _brandDark,
                                              ),
                                            ),
                                            SizedBox(height: 6),
                                            Text(
                                              'Smart Management,\nBetter Living',
                                              style: TextStyle(
                                                fontSize: 12,
                                                fontWeight: FontWeight.w600,
                                                color: _brandDark,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                      IconButton(
                                        tooltip: 'Server URL',
                                        onPressed: _openServerUrlDialog,
                                        icon: Icon(
                                          Icons.dns_outlined,
                                          color: _brandDark,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                        Padding(
                          padding: const EdgeInsets.fromLTRB(0, 210, 0, 0),
                          child: Material(
                            color: Colors.white,
                            elevation: 0,
                            shape: const _ArchedCardShape(radius: 0),
                            child: Padding(
                              padding: const EdgeInsets.fromLTRB(
                                20,
                                50,
                                20,
                                20,
                              ),
                              child: Form(
                                key: _formKey,
                                child: Column(
                                  children: [
                                    Text(
                                      'Welcome Back!',
                                      style: TextStyle(
                                        fontSize: 26,
                                        fontWeight: FontWeight.w800,
                                        color: _brandDark,
                                      ),
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      'Sign in to your account to continue',
                                      style: TextStyle(
                                        fontSize: 13,
                                        color: _mutedText,
                                      ),
                                    ),
                                    const SizedBox(height: 18),
                                    _FloatingField(
                                      label: 'Email or Student ID',
                                      controller: _emailController,
                                      borderColor: _borderBlue,
                                      prefix: Icon(
                                        Icons.mail,
                                        color: _brandBlue,
                                        size: 20,
                                      ),
                                      validator: (v) =>
                                          (v == null || v.trim().isEmpty)
                                          ? 'Required'
                                          : null,
                                    ),
                                    const SizedBox(height: 14),
                                    Obx(
                                      () => _FloatingField(
                                        label: 'Password',
                                        controller: _passwordController,
                                        borderColor: _borderGray,
                                        obscureText: _obscurePassword.value,
                                        prefix: Icon(
                                          Icons.lock,
                                          color: _brandBlue,
                                          size: 20,
                                        ),
                                        suffix: IconButton(
                                          onPressed: () =>
                                              _obscurePassword.toggle(),
                                          icon: Icon(
                                            _obscurePassword.value
                                                ? Icons.visibility_off
                                                : Icons.visibility,
                                            color: _mutedText,
                                          ),
                                        ),
                                        validator: (v) =>
                                            (v == null || v.isEmpty)
                                            ? 'Required'
                                            : null,
                                      ),
                                    ),
                                    const SizedBox(height: 8),
                                    Row(
                                      children: [
                                        Obx(
                                          () => SizedBox(
                                            width: 24,
                                            height: 24,
                                            child: Checkbox(
                                              value: _rememberMe.value,
                                              activeColor: _brandBlue,
                                              shape: RoundedRectangleBorder(
                                                borderRadius:
                                                    BorderRadius.circular(4),
                                              ),
                                              onChanged: (v) =>
                                                  _rememberMe.value = v ?? true,
                                            ),
                                          ),
                                        ),
                                        const SizedBox(width: 8),
                                        const Text(
                                          'Remember Me',
                                          style: TextStyle(fontSize: 13),
                                        ),
                                        const Spacer(),
                                        TextButton(
                                          style: TextButton.styleFrom(
                                            padding: EdgeInsets.zero,
                                            minimumSize: Size.zero,
                                            tapTargetSize: MaterialTapTargetSize
                                                .shrinkWrap,
                                          ),
                                           onPressed: () => Get.to(
                                             () => ForgotPasswordView(
                                               initialEmail:
                                                   _emailController.text.trim(),
                                             ),
                                           ),
                                          child: Text(
                                            'Forgot Password?',
                                            style: TextStyle(
                                              fontSize: 13,
                                              fontWeight: FontWeight.w600,
                                              color: _brandBlue,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                    Center(
                                      child: TextButton(
                                        onPressed: () => Get.to(
                                          () => ActivateAccountView(
                                            initialIdentifier:
                                                _emailController.text.trim(),
                                          ),
                                        ),
                                        child: Text(
                                          'New student? Activate your account',
                                          style: TextStyle(
                                            fontSize: 13,
                                            fontWeight: FontWeight.w600,
                                            color: _brandBlue,
                                          ),
                                        ),
                                      ),
                                    ),
                                    Obx(() {
                                      final err = _errorMessage.value;
                                      if (err == null || err.isEmpty) {
                                        return const SizedBox(height: 12);
                                      }
                                      return Container(
                                        width: double.infinity,
                                        margin: const EdgeInsets.symmetric(
                                          vertical: 10,
                                        ),
                                        padding: const EdgeInsets.all(10),
                                        decoration: BoxDecoration(
                                          color: const Color(0xFFFDECEC),
                                          borderRadius: BorderRadius.circular(
                                            10,
                                          ),
                                        ),
                                        child: Text(
                                          err,
                                          style: const TextStyle(
                                            fontSize: 12,
                                            color: Color(0xFF9E1C1C),
                                          ),
                                        ),
                                      );
                                    }),
                                    Obx(() {
                                      final busy =
                                          _isSubmitting.value ||
                                          _controllerLoading;
                                      return SizedBox(
                                        width: double.infinity,
                                        height: 50,
                                        child: DecoratedBox(
                                          decoration: BoxDecoration(
                                            borderRadius: BorderRadius.circular(
                                              12,
                                            ),
                                            gradient: const LinearGradient(
                                              colors: [
                                                Color(0xFF0077E6),
                                                Color(0xFF0052B4),
                                              ],
                                            ),
                                          ),
                                          child: ElevatedButton.icon(
                                            style: ElevatedButton.styleFrom(
                                              backgroundColor:
                                                  Colors.transparent,
                                              shadowColor: Colors.transparent,
                                              foregroundColor: Colors.white,
                                              shape: RoundedRectangleBorder(
                                                borderRadius:
                                                    BorderRadius.circular(12),
                                              ),
                                            ),
                                            onPressed: busy ? null : _submit,
                                            icon: busy
                                                ? const SizedBox(
                                                    width: 18,
                                                    height: 18,
                                                    child:
                                                        CircularProgressIndicator(
                                                          strokeWidth: 2.2,
                                                          color: Colors.white,
                                                        ),
                                                  )
                                                : const Icon(Icons.login),
                                            label: Text(
                                              busy
                                                  ? 'Signing In...'
                                                  : 'Sign In',
                                              style: const TextStyle(
                                                fontSize: 16,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                          ),
                                        ),
                                      );
                                    }),
                                    const SizedBox(height: 16),
                                    Text(
                                      'Or continue with',
                                      style: TextStyle(
                                        fontSize: 12,
                                        color: _mutedText,
                                      ),
                                    ),
                                    const SizedBox(height: 12),
                                    Row(
                                      children: [
                                        Expanded(
                                          child: _SocialTile(
                                            label: 'Google',
                                            icon: const Text(
                                              'G',
                                              style: TextStyle(
                                                fontWeight: FontWeight.w900,
                                                fontSize: 18,
                                                color: Color(0xFF4285F4),
                                              ),
                                            ),
                                            onTap: () => _showSnack(
                                              'Google sign-in is not enabled.',
                                            ),
                                          ),
                                        ),
                                        const SizedBox(width: 12),
                                        Expanded(
                                          child: _SocialTile(
                                            label: 'Microsoft',
                                            icon: const Icon(
                                              Icons.window,
                                              size: 18,
                                              color: Color(0xFFF25022),
                                            ),
                                            onTap: () => _showSnack(
                                              'Microsoft sign-in is not enabled.',
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                        Positioned(
                          top: 176,
                          left: 0,
                          right: 0,
                          child: Center(
                            child: Container(
                              width: 68,
                              height: 68,
                              decoration: BoxDecoration(
                                color: _softBadge,
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: Colors.white,
                                  width: 4,
                                ),
                              ),
                              child: Icon(
                                Icons.group,
                                color: _brandBlue,
                                size: 34,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const Spacer(),
                    SizedBox(
                      width: double.infinity,
                      height: 92,
                      child: Stack(
                        fit: StackFit.expand,
                        children: [
                          CustomPaint(painter: _FooterWavePainter()),
                          Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  Icon(
                                    Icons.verified_user,
                                    size: 14,
                                    color: _brandBlue,
                                  ),
                                  SizedBox(width: 5),
                                  Text(
                                    'Secure & Reliable',
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700,
                                      color: _brandDark,
                                    ),
                                  ),
                                ],
                              ),
                              SizedBox(height: 2),
                              Text(
                                'Dormitory Management System v1.0.0',
                                style: TextStyle(
                                  fontSize: 11,
                                  color: _mutedText,
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

class _BrandEmblem extends StatelessWidget {
  const _BrandEmblem({required this.color});
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 56,
      height: 56,
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.92),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Icon(Icons.school, color: color, size: 34),
    );
  }
}

class _FloatingField extends StatelessWidget {
  const _FloatingField({
    required this.label,
    required this.controller,
    required this.borderColor,
    required this.prefix,
    this.suffix,
    this.obscureText = false,
    this.validator,
  });

  final String label;
  final TextEditingController controller;
  final Color borderColor;
  final Widget prefix;
  final Widget? suffix;
  final bool obscureText;
  final String? Function(String?)? validator;

  @override
  Widget build(BuildContext context) {
    return Stack(
      clipBehavior: Clip.none,
      children: [
        TextFormField(
          controller: controller,
          obscureText: obscureText,
          validator: validator,
          decoration: InputDecoration(
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 12,
              vertical: 14,
            ),
            prefixIcon: prefix,
            suffixIcon: suffix,
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: BorderSide(color: borderColor, width: 1.4),
            ),
            focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: BorderSide(
                color: Theme.of(context).colorScheme.primary,
                width: 1.8,
              ),
            ),
            errorBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: const BorderSide(
                color: Color(0xFFB91C1C),
                width: 1.4,
              ),
            ),
            focusedErrorBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: const BorderSide(
                color: Color(0xFFB91C1C),
                width: 1.8,
              ),
            ),
          ),
        ),
        Positioned(
          top: -9,
          left: 14,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 6),
            color: Theme.of(context).colorScheme.surface,
            child: Text(
              label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: borderColor == const Color(0xFF1E73D8)
                    ? Theme.of(context).colorScheme.primary
                    : Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _SocialTile extends StatelessWidget {
  const _SocialTile({
    required this.label,
    required this.icon,
    required this.onTap,
  });

  final String label;
  final Widget icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return OutlinedButton(
      style: OutlinedButton.styleFrom(
        padding: const EdgeInsets.symmetric(vertical: 11),
        side: BorderSide(color: Theme.of(context).colorScheme.outline),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        foregroundColor: Theme.of(context).colorScheme.onSurface,
      ),
      onPressed: onTap,
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          icon,
          const SizedBox(width: 7),
          Text(label, style: const TextStyle(fontWeight: FontWeight.w600)),
        ],
      ),
    );
  }
}

class _ArchedCardShape extends ShapeBorder {
  const _ArchedCardShape({required this.radius});
  final double radius;

  @override
  EdgeInsetsGeometry get dimensions => EdgeInsets.zero;

  @override
  Path getInnerPath(Rect rect, {TextDirection? textDirection}) =>
      getOuterPath(rect, textDirection: textDirection);

  @override
  Path getOuterPath(Rect rect, {TextDirection? textDirection}) {
    return Path()
      ..moveTo(rect.left, rect.bottom - radius)
      ..lineTo(rect.left, rect.top + radius + 12)
      ..quadraticBezierTo(
        rect.center.dx,
        rect.top - 18,
        rect.right,
        rect.top + radius + 12,
      )
      ..lineTo(rect.right, rect.bottom - radius)
      ..quadraticBezierTo(
        rect.right,
        rect.bottom,
        rect.right - radius,
        rect.bottom,
      )
      ..lineTo(rect.left + radius, rect.bottom)
      ..quadraticBezierTo(
        rect.left,
        rect.bottom,
        rect.left,
        rect.bottom - radius,
      )
      ..close();
  }

  @override
  void paint(Canvas canvas, Rect rect, {TextDirection? textDirection}) {}

  @override
  ShapeBorder scale(double t) => _ArchedCardShape(radius: radius * t);
}

class _CampusScenePainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final skyPaint = Paint()
      ..shader = const LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [Color(0xFF9ACCF6), Color(0xFFE7F3FC)],
      ).createShader(Offset.zero & size);
    canvas.drawRect(Offset.zero & size, skyPaint);

    final cloudPaint = Paint()..color = Colors.white.withValues(alpha: 0.72);
    canvas.drawCircle(
      Offset(size.width * 0.25, size.height * 0.16),
      28,
      cloudPaint,
    );
    canvas.drawCircle(
      Offset(size.width * 0.34, size.height * 0.18),
      22,
      cloudPaint,
    );
    canvas.drawCircle(
      Offset(size.width * 0.78, size.height * 0.14),
      30,
      cloudPaint,
    );

    final backBlock = Paint()..color = const Color(0xFFC8D2DC);
    canvas.drawRect(
      Rect.fromLTWH(
        size.width * 0.44,
        size.height * 0.36,
        size.width * 0.18,
        size.height * 0.42,
      ),
      backBlock,
    );

    final mainBlock = Paint()..color = const Color(0xFFD9CBB8);
    final blockRect = Rect.fromLTWH(
      size.width * 0.56,
      size.height * 0.14,
      size.width * 0.42,
      size.height * 0.68,
    );
    canvas.drawRect(blockRect, mainBlock);

    final windowPaint = Paint()..color = const Color(0xFF3E5368);
    for (var row = 0; row < 4; row++) {
      for (var col = 0; col < 4; col++) {
        canvas.drawRect(
          Rect.fromLTWH(
            blockRect.left + 12 + col * 34,
            blockRect.top + 22 + row * 36,
            20,
            22,
          ),
          windowPaint,
        );
      }
    }

    final lawnPaint = Paint()..color = const Color(0xFF7CB368);
    final lawnPath = Path()
      ..moveTo(size.width * 0.36, size.height * 0.85)
      ..quadraticBezierTo(
        size.width * 0.65,
        size.height * 0.66,
        size.width,
        size.height * 0.72,
      )
      ..lineTo(size.width, size.height)
      ..lineTo(size.width * 0.36, size.height)
      ..close();
    canvas.drawPath(lawnPath, lawnPaint);

    final hedgePaint = Paint()..color = const Color(0xFF3E7C3A);
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromLTWH(
          size.width * 0.62,
          size.height * 0.72,
          size.width * 0.38,
          22,
        ),
        const Radius.circular(10),
      ),
      hedgePaint,
    );
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class _HeaderBlueCurvePainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..shader = const LinearGradient(
        begin: Alignment.centerLeft,
        end: Alignment.centerRight,
        colors: [Color(0xFF0066CC), Color(0xB32196F3), Color(0x00FFFFFF)],
        stops: [0.0, 0.52, 1.0],
      ).createShader(Offset.zero & size);

    final path = Path()
      ..moveTo(0, size.height * 0.56)
      ..quadraticBezierTo(
        size.width * 0.28,
        size.height * 0.62,
        size.width * 0.54,
        size.height * 0.84,
      )
      ..lineTo(0, size.height * 0.94)
      ..close();

    canvas.drawPath(path, paint);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class _FooterWavePainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final back = Paint()..color = const Color(0xFFD6E8FA);
    final front = Paint()..color = const Color(0xFFAED2F5);

    final p1 = Path()
      ..moveTo(0, size.height * 0.35)
      ..quadraticBezierTo(
        size.width * 0.5,
        -size.height * 0.1,
        size.width,
        size.height * 0.38,
      )
      ..lineTo(size.width, size.height)
      ..lineTo(0, size.height)
      ..close();

    final p2 = Path()
      ..moveTo(0, size.height * 0.7)
      ..quadraticBezierTo(
        size.width * 0.55,
        size.height * 0.4,
        size.width,
        size.height * 0.74,
      )
      ..lineTo(size.width, size.height)
      ..lineTo(0, size.height)
      ..close();

    canvas.drawPath(p1, back);
    canvas.drawPath(p2, front);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
