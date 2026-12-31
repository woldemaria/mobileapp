import 'package:flutter/material.dart';

/// The six visual themes of the Smart Campus design system.
///
/// Each [AppThemeId] maps to a fixed light palette; [AppThemeCatalog] also
/// derives a dark palette from it so every accent theme works in
/// Light, Dark and System appearance modes.
enum AppThemeId {
  smartCampus,
  oceanBlue,
  sunsetAmber,
  emeraldCampus,
  royalIndigo,
  graphiteSlate,
}

/// A single visual theme: light palette + the accent colors that are used to
/// derive the dark variant and component styling.
class AppThemeSpec {
  const AppThemeSpec({
    required this.id,
    required this.name,
    required this.description,
    required this.primary,
    required this.secondary,
    required this.accent,
    required this.background,
    required this.surface,
    required this.text,
    required this.secondaryText,
    required this.onPrimary,
    required this.border,
    required this.softAccent,
    required this.darkBackground,
    required this.darkSurface,
    required this.darkSidebar,
    required this.darkText,
  });

  final AppThemeId id;
  final String name;
  final String description;

  // Light palette
  final Color primary;
  final Color secondary;
  final Color accent;
  final Color background;
  final Color surface;
  final Color text;
  final Color secondaryText;
  final Color onPrimary;
  final Color border;
  final Color softAccent;

  // Dark palette derived for this accent theme
  final Color darkBackground;
  final Color darkSurface;
  final Color darkSidebar;
  final Color darkText;

  /// Semantic status colors (shared across all themes for recognisability).
  static const Color success = Color(0xFF16A34A);
  static const Color warning = Color(0xFFF59E0B);
  static const Color danger = Color(0xFFDC2626);

  Color get darkSecondaryText => const Color(0xFF94A3B8);
}

/// Central registry of all themes. Adding a theme here makes it available in
/// the Settings live preview and in [AppTheme].
class AppThemeCatalog {
  AppThemeCatalog._();

  static const AppThemeSpec smartCampus = AppThemeSpec(
    id: AppThemeId.smartCampus,
    name: 'Smart Campus',
    description: 'Signature electric blue and midnight navy',
    primary: Color(0xFF2563EB),
    secondary: Color(0xFF3B82F6),
    accent: Color(0xFF14213D),
    background: Color(0xFFF5F7FB),
    surface: Color(0xFFFFFFFF),
    text: Color(0xFF1E293B),
    secondaryText: Color(0xFF64748B),
    onPrimary: Color(0xFFFFFFFF),
    border: Color(0xFFE2E8F0),
    softAccent: Color(0xFFDBEAFE),
    darkBackground: Color(0xFF0B1220),
    darkSurface: Color(0xFF17243A),
    darkSidebar: Color(0xFF111C30),
    darkText: Color(0xFFF8FAFC),
  );

  /// Theme 5 — Ocean Blue: modern, refreshing, trustworthy.
  static const AppThemeSpec oceanBlue = AppThemeSpec(
    id: AppThemeId.oceanBlue,
    name: 'Ocean Blue',
    description: 'Deep ocean blue with sky and cyan accents',
    primary: Color(0xFF075985),
    secondary: Color(0xFF0EA5E9),
    accent: Color(0xFF06B6D4),
    background: Color(0xFFF0F9FF),
    surface: Color(0xFFFFFFFF),
    text: Color(0xFF0F172A),
    secondaryText: Color(0xFF475569),
    onPrimary: Color(0xFFFFFFFF),
    border: Color(0xFFD3E6F5),
    softAccent: Color(0xFFE0F2FE),
    darkBackground: Color(0xFF061A26),
    darkSurface: Color(0xFF0F2A3A),
    darkSidebar: Color(0xFF0A2230),
    darkText: Color(0xFFF0F9FF),
  );

  /// Theme 6 — Sunset Amber: elegant, warm, premium and welcoming.
  static const AppThemeSpec sunsetAmber = AppThemeSpec(
    id: AppThemeId.sunsetAmber,
    name: 'Sunset Amber',
    description: 'Deep amber with golden and warm orange accents',
    primary: Color(0xFFB45309),
    secondary: Color(0xFFF59E0B),
    accent: Color(0xFFEA580C),
    background: Color(0xFFFFFBEB),
    surface: Color(0xFFFFFFFF),
    text: Color(0xFF292524),
    secondaryText: Color(0xFF78716C),
    onPrimary: Color(0xFFFFFFFF),
    border: Color(0xFFF3E4C8),
    softAccent: Color(0xFFFEF3C7),
    darkBackground: Color(0xFF1C1307),
    darkSurface: Color(0xFF2C2010),
    darkSidebar: Color(0xFF221808),
    darkText: Color(0xFFFFF7ED),
  );

  /// Theme 3 — Emerald Campus: fresh and academic.
  static const AppThemeSpec emeraldCampus = AppThemeSpec(
    id: AppThemeId.emeraldCampus,
    name: 'Emerald Campus',
    description: 'Deep emerald with mint accents',
    primary: Color(0xFF047857),
    secondary: Color(0xFF10B981),
    accent: Color(0xFF0D9488),
    background: Color(0xFFF0FDF4),
    surface: Color(0xFFFFFFFF),
    text: Color(0xFF0F2A1F),
    secondaryText: Color(0xFF4B6358),
    onPrimary: Color(0xFFFFFFFF),
    border: Color(0xFFCDEEE0),
    softAccent: Color(0xFFD1FAE5),
    darkBackground: Color(0xFF061A13),
    darkSurface: Color(0xFF0E2B21),
    darkSidebar: Color(0xFF0A2119),
    darkText: Color(0xFFECFDF5),
  );

  /// Theme 4 — Royal Indigo.
  static const AppThemeSpec royalIndigo = AppThemeSpec(
    id: AppThemeId.royalIndigo,
    name: 'Royal Indigo',
    description: 'Deep indigo with violet accents',
    primary: Color(0xFF4338CA),
    secondary: Color(0xFF6366F1),
    accent: Color(0xFF8B5CF6),
    background: Color(0xFFF5F3FF),
    surface: Color(0xFFFFFFFF),
    text: Color(0xFF1E1B4B),
    secondaryText: Color(0xFF5B568A),
    onPrimary: Color(0xFFFFFFFF),
    border: Color(0xFFE0DBFA),
    softAccent: Color(0xFFEDE9FE),
    darkBackground: Color(0xFF0F0B2A),
    darkSurface: Color(0xFF1B1642),
    darkSidebar: Color(0xFF141033),
    darkText: Color(0xFFF5F3FF),
  );

  /// Theme 1 — Graphite Slate: neutral, enterprise, high-contrast.
  static const AppThemeSpec graphiteSlate = AppThemeSpec(
    id: AppThemeId.graphiteSlate,
    name: 'Graphite Slate',
    description: 'Neutral charcoal with steel-blue accents',
    primary: Color(0xFF334155),
    secondary: Color(0xFF0EA5E9),
    accent: Color(0xFF64748B),
    background: Color(0xFFF8FAFC),
    surface: Color(0xFFFFFFFF),
    text: Color(0xFF0F172A),
    secondaryText: Color(0xFF64748B),
    onPrimary: Color(0xFFFFFFFF),
    border: Color(0xFFE2E8F0),
    softAccent: Color(0xFFE2E8F0),
    darkBackground: Color(0xFF0B1016),
    darkSurface: Color(0xFF161E29),
    darkSidebar: Color(0xFF111820),
    darkText: Color(0xFFF1F5F9),
  );

  static const List<AppThemeSpec> all = [
    smartCampus,
    oceanBlue,
    sunsetAmber,
    emeraldCampus,
    royalIndigo,
    graphiteSlate,
  ];

  static AppThemeSpec byId(AppThemeId id) {
    for (final spec in all) {
      if (spec.id == id) return spec;
    }
    return smartCampus;
  }

  static AppThemeSpec byName(String name) {
    for (final spec in all) {
      if (spec.id.name.toLowerCase() == name.toLowerCase()) return spec;
    }
    return smartCampus;
  }
}
