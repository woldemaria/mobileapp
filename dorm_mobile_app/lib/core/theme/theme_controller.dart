import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app_theme.dart';

/// Persists and exposes the user's appearance preferences:
///   * accent theme (one of the six [AppThemeCatalog] themes)
///   * appearance mode: Light / Dark / System — independent of the accent
///
/// Preferences are persisted through `shared_preferences`. When the platform
/// plugin is unavailable (e.g. widget tests, web without plugin setup) the
/// controller silently falls back to an in-memory store so the app still works.
class ThemeController extends GetxController {
  static const _keyTheme = 'app_accent_theme';
  static const _keyMode = 'app_appearance_mode';

  final Rx<AppThemeId> themeId = AppThemeId.smartCampus.obs;
  final Rx<ThemeMode> mode = ThemeMode.light.obs;

  bool _persistenceAvailable = true;
  final Map<String, String> _memory = {};

  bool get _isCurrentlyDark {
    if (mode.value == ThemeMode.dark) return true;
    if (mode.value == ThemeMode.light) return false;
    return WidgetsBinding.instance.platformDispatcher.platformBrightness ==
        Brightness.dark;
  }

  /// True when dark mode is currently effective (reactive on [mode]).
  bool get isDark => _isCurrentlyDark;
  bool get isDarkEffective => _isCurrentlyDark;

  AppThemeSpec get spec => AppThemeCatalog.byId(themeId.value);

  ThemeData get lightTheme => AppTheme.light(spec);
  ThemeData get darkTheme => AppTheme.dark(spec);

  @override
  void onInit() {
    super.onInit();
    _load();
  }

  Future<void> _load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final storedTheme = prefs.getString(_keyTheme);
      final storedMode = prefs.getString(_keyMode);
      if (storedTheme != null) {
        themeId.value = AppThemeCatalog.byName(storedTheme).id;
      }
      final parsedMode = _parseMode(storedMode);
      if (parsedMode != null) mode.value = parsedMode;
    } catch (_) {
      _persistenceAvailable = false;
      final storedTheme = _memory[_keyTheme];
      if (storedTheme != null) {
        themeId.value = AppThemeCatalog.byName(storedTheme).id;
      }
      final parsedMode = _parseMode(_memory[_keyMode]);
      if (parsedMode != null) mode.value = parsedMode;
    }
  }

  ThemeMode? _parseMode(String? raw) {
    switch (raw) {
      case 'light':
        return ThemeMode.light;
      case 'dark':
        return ThemeMode.dark;
      case 'system':
        return ThemeMode.system;
      default:
        return null;
    }
  }

  String _modeName(ThemeMode m) {
    switch (m) {
      case ThemeMode.light:
        return 'light';
      case ThemeMode.dark:
        return 'dark';
      case ThemeMode.system:
        return 'system';
    }
  }

  Future<void> _persist() async {
    final theme = themeId.value.name;
    final m = _modeName(mode.value);
    _memory[_keyTheme] = theme;
    _memory[_keyMode] = m;
    if (!_persistenceAvailable) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_keyTheme, theme);
      await prefs.setString(_keyMode, m);
    } catch (_) {
      _persistenceAvailable = false;
    }
  }

  /// Select an accent theme. Applies immediately across the whole app.
  Future<void> setTheme(AppThemeId id) async {
    themeId.value = id;
    await _persist();
  }

  /// Select appearance mode (Light / Dark / System).
  Future<void> setMode(ThemeMode m) async {
    mode.value = m;
    await _persist();
  }

  /// Backwards-compatible toggle used by the drawer switch.
  Future<void> toggle() async {
    await setMode(_isCurrentlyDark ? ThemeMode.light : ThemeMode.dark);
  }

  /// Backwards-compatible setter.
  Future<void> setDark(bool value) async {
    await setMode(value ? ThemeMode.dark : ThemeMode.light);
  }

  String get activeThemeName => spec.name;
  String get activeModeLabel {
    switch (mode.value) {
      case ThemeMode.light:
        return 'Light';
      case ThemeMode.dark:
        return 'Dark';
      case ThemeMode.system:
        return 'System';
    }
  }
}
