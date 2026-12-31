import 'package:flutter/material.dart';

import 'app_themes.dart';

/// Centralized theme builder for the Smart Campus design system.
///
/// All colors come from an [AppThemeSpec] (see [AppThemeCatalog]) so widgets
/// should prefer `Theme.of(context).colorScheme` / `Theme.of(context)`.
/// The named constants below are kept for backwards compatibility and point at
/// the default `Smart Campus` theme.
export 'app_themes.dart';

class AppTheme {
  // Default (Smart Campus) signature palette — kept for backwards compat.
  static const Color electricBlue = Color(0xFF2563EB);
  static const Color deepMidnightNavy = Color(0xFF14213D);
  static const Color royalBlue = Color(0xFF3B82F6);
  static const Color softBlue = Color(0xFFDBEAFE);
  static const Color background = Color(0xFFF5F7FB);
  static const Color pureWhite = Color(0xFFFFFFFF);
  static const Color mainText = Color(0xFF1E293B);
  static const Color secondaryText = Color(0xFF64748B);

  // Semantic status colors (consistent across every theme).
  static const Color success = AppThemeSpec.success;
  static const Color warning = AppThemeSpec.warning;
  static const Color danger = AppThemeSpec.danger;

  // Default dark palette (Smart Campus) for backwards compat.
  static const Color darkBackground = Color(0xFF0B1220);
  static const Color darkSidebar = Color(0xFF111C30);
  static const Color darkCard = Color(0xFF17243A);
  static const Color darkAccent = Color(0xFF3B82F6);
  static const Color darkText = Color(0xFFF8FAFC);

  /// Light theme for the given accent theme (defaults to Smart Campus).
  static ThemeData light([AppThemeSpec spec = AppThemeCatalog.smartCampus]) =>
      _build(spec: spec, brightness: Brightness.light);

  /// Dark theme for the given accent theme (defaults to Smart Campus).
  static ThemeData dark([AppThemeSpec spec = AppThemeCatalog.smartCampus]) =>
      _build(spec: spec, brightness: Brightness.dark);

  static ThemeData _build({
    required AppThemeSpec spec,
    required Brightness brightness,
  }) {
    final isDark = brightness == Brightness.dark;

    final scaffoldBg = isDark ? spec.darkBackground : spec.background;
    final surface = isDark ? spec.darkSurface : spec.surface;
    final onSurface = isDark ? spec.darkText : spec.text;
    final onSurfaceVariant = isDark
        ? spec.darkSecondaryText
        : spec.secondaryText;
    final border = isDark ? const Color(0xFF1E293B) : spec.border;
    final sidebar = isDark ? spec.darkSidebar : spec.surface;
    final indicator = isDark
        ? Color.alphaBlend(
            spec.primary.withValues(alpha: 0.28),
            spec.darkSidebar,
          )
        : spec.softAccent;
    final navUnselected = isDark ? spec.darkSecondaryText : spec.secondaryText;

    final colorScheme =
        ColorScheme.fromSeed(
          seedColor: spec.primary,
          brightness: brightness,
        ).copyWith(
          primary: isDark ? _lighter(spec.primary, spec) : spec.primary,
          onPrimary: spec.onPrimary,
          secondary: spec.secondary,
          onSecondary: spec.onPrimary,
          tertiary: spec.accent,
          onTertiary: spec.onPrimary,
          surface: surface,
          onSurface: onSurface,
          onSurfaceVariant: onSurfaceVariant,
          surfaceContainerHighest: isDark ? spec.darkSurface : spec.softAccent,
          outline: border,
          outlineVariant: border,
          error: AppThemeSpec.danger,
          onError: Colors.white,
        );

    final textTheme = TextTheme(
      displayLarge: TextStyle(
        color: onSurface,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.5,
      ),
      displayMedium: TextStyle(
        color: onSurface,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.5,
      ),
      headlineLarge: TextStyle(
        color: onSurface,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.5,
      ),
      headlineMedium: TextStyle(color: onSurface, fontWeight: FontWeight.w600),
      titleLarge: TextStyle(color: onSurface, fontWeight: FontWeight.w600),
      bodyLarge: TextStyle(color: onSurface),
      bodyMedium: TextStyle(color: onSurfaceVariant),
    );

    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      colorScheme: colorScheme,
      scaffoldBackgroundColor: scaffoldBg,
      canvasColor: scaffoldBg,
      cardColor: surface,
      dividerColor: border,
      cardTheme: CardThemeData(
        elevation: 0,
        color: surface,
        margin: const EdgeInsets.all(8),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(color: border, width: 1),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: surface,
        labelStyle: TextStyle(color: onSurfaceVariant),
        hintStyle: TextStyle(color: onSurfaceVariant),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: BorderSide(color: border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: BorderSide(color: border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: BorderSide(color: colorScheme.primary, width: 2),
        ),
        contentPadding: const EdgeInsets.symmetric(
          horizontal: 16,
          vertical: 14,
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: colorScheme.primary,
          foregroundColor: colorScheme.onPrimary,
          elevation: 0,
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: colorScheme.primary,
          foregroundColor: colorScheme.onPrimary,
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: colorScheme.primary,
          side: BorderSide(color: colorScheme.primary),
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: colorScheme.primary,
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
        ),
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: sidebar,
        foregroundColor: onSurface,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: false,
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: sidebar,
        indicatorColor: indicator,
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          if (states.contains(WidgetState.selected)) {
            return TextStyle(
              color: colorScheme.primary,
              fontWeight: FontWeight.w600,
              fontSize: 12,
            );
          }
          return TextStyle(color: navUnselected, fontSize: 12);
        }),
      ),
      drawerTheme: DrawerThemeData(backgroundColor: sidebar),
      dividerTheme: DividerThemeData(color: border, thickness: 1),
      chipTheme: ChipThemeData(
        backgroundColor: indicator,
        labelStyle: TextStyle(color: colorScheme.primary),
        side: BorderSide(color: border),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: isDark ? spec.darkSurface : spec.text,
        contentTextStyle: TextStyle(
          color: isDark ? spec.darkText : Colors.white,
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: surface,
        titleTextStyle: TextStyle(
          color: onSurface,
          fontSize: 20,
          fontWeight: FontWeight.w600,
        ),
        contentTextStyle: TextStyle(color: onSurfaceVariant),
      ),
      textTheme: textTheme,
    );
  }

  /// Small lightness boost for primary colors used on dark backgrounds.
  static Color _lighter(Color color, AppThemeSpec spec) {
    final hsl = HSLColor.fromColor(color);
    final adjusted = hsl.withLightness((hsl.lightness + 0.22).clamp(0.0, 0.85));
    // Fall back to the theme's secondary if the result is too dull.
    return adjusted.toColor().withValues(alpha: 1.0) == color
        ? spec.secondary
        : adjusted.toColor();
  }
}
