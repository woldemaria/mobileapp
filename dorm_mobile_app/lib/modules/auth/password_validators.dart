/// Shared client-side password validation rules, mirroring the backend policy
/// (PASSWORD_STRENGTH_REGEX): >=8 chars with uppercase, lowercase and digit.
class PasswordValidators {
  PasswordValidators._();

  static final RegExp _strength = RegExp(
    r'^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,128}$',
  );

  static bool isStrong(String value) => _strength.hasMatch(value);

  static String? validateNewPassword(String? value) {
    if (value == null || value.isEmpty) return 'Password is required';
    if (value.length < 8) return 'Must be at least 8 characters';
    if (!isStrong(value)) {
      return 'Include uppercase, lowercase and a number';
    }
    return null;
  }

  static String? validateConfirm(String? value, String password) {
    if (value == null || value.isEmpty) return 'Please confirm your password';
    if (value != password) return 'Passwords do not match';
    return null;
  }
}
