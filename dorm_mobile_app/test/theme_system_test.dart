import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:dorm_mobile_app/core/theme/app_theme.dart';
import 'package:dorm_mobile_app/core/theme/theme_controller.dart';
import 'package:dorm_mobile_app/modules/settings/views/appearance_settings_card.dart';

void main() {
  setUp(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    SharedPreferences.setMockInitialValues({});
    Get.reset();
  });

  test('catalog exposes all six visual themes with full palettes', () {
    expect(AppThemeCatalog.all.length, 6);
    final ids = AppThemeCatalog.all.map((t) => t.id).toSet();
    expect(ids.length, 6);

    final ocean = AppThemeCatalog.byId(AppThemeId.oceanBlue);
    expect(ocean.primary, const Color(0xFF075985));
    expect(ocean.secondary, const Color(0xFF0EA5E9));
    expect(ocean.accent, const Color(0xFF06B6D4));
    expect(ocean.background, const Color(0xFFF0F9FF));
    expect(ocean.text, const Color(0xFF0F172A));

    final sunset = AppThemeCatalog.byId(AppThemeId.sunsetAmber);
    expect(sunset.primary, const Color(0xFFB45309));
    expect(sunset.secondary, const Color(0xFFF59E0B));
    expect(sunset.accent, const Color(0xFFEA580C));
    expect(sunset.background, const Color(0xFFFFFBEB));
    expect(sunset.text, const Color(0xFF292524));
  });

  test('every theme builds valid light and dark ThemeData', () {
    for (final spec in AppThemeCatalog.all) {
      final light = AppTheme.light(spec);
      final dark = AppTheme.dark(spec);
      expect(light.brightness, Brightness.light);
      expect(dark.brightness, Brightness.dark);
      expect(light.colorScheme.primary, spec.primary);
      expect(dark.colorScheme.surface, spec.darkSurface);
      expect(light.scaffoldBackgroundColor, spec.background);
      expect(dark.scaffoldBackgroundColor, spec.darkBackground);
      // Accent themes remain distinguishable.
      expect(light.colorScheme.secondary, spec.secondary);
    }
  });

  test('ThemeController switches theme and appearance mode', () async {
    final tc = Get.put(ThemeController(), permanent: true);
    expect(tc.themeId.value, AppThemeId.smartCampus);
    expect(tc.mode.value, ThemeMode.light);

    await tc.setTheme(AppThemeId.oceanBlue);
    expect(tc.themeId.value, AppThemeId.oceanBlue);
    expect(tc.lightTheme.colorScheme.primary, const Color(0xFF075985));

    await tc.setTheme(AppThemeId.sunsetAmber);
    expect(tc.lightTheme.colorScheme.primary, const Color(0xFFB45309));

    await tc.setMode(ThemeMode.dark);
    expect(tc.mode.value, ThemeMode.dark);
    expect(tc.isDark, true);

    await tc.setMode(ThemeMode.system);
    expect(tc.mode.value, ThemeMode.system);

    await tc.setMode(ThemeMode.light);
    expect(tc.isDark, false);
  });

  test('appearance mode is independent of the accent theme', () async {
    final tc = Get.put(ThemeController(), permanent: true);
    await tc.setTheme(AppThemeId.emeraldCampus);
    await tc.setMode(ThemeMode.dark);
    expect(tc.themeId.value, AppThemeId.emeraldCampus);
    expect(tc.mode.value, ThemeMode.dark);
    // Dark palette still belongs to the emerald theme.
    expect(
      tc.darkTheme.scaffoldBackgroundColor,
      AppThemeCatalog.emeraldCampus.darkBackground,
    );

    await tc.setTheme(AppThemeId.oceanBlue);
    expect(tc.mode.value, ThemeMode.dark);
    expect(
      tc.darkTheme.scaffoldBackgroundColor,
      AppThemeCatalog.oceanBlue.darkBackground,
    );
  });

  testWidgets('appearance settings card renders themes and applies on tap', (
    WidgetTester tester,
  ) async {
    Get.put(ThemeController(), permanent: true);
    tester.view.physicalSize = const Size(1200, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    await tester.pumpWidget(
      GetMaterialApp(
        theme: AppTheme.light(),
        home: const Scaffold(
          body: SingleChildScrollView(child: AppearanceSettingsCard()),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // All six accent themes are shown in the live preview.
    for (final spec in AppThemeCatalog.all) {
      expect(find.text(spec.name), findsOneWidget);
    }
    expect(find.text('Light'), findsOneWidget);
    expect(find.text('Dark'), findsOneWidget);
    expect(find.text('System'), findsOneWidget);

    // Tapping Ocean Blue applies it immediately to the controller.
    await tester.tap(find.text('Ocean Blue'));
    await tester.pumpAndSettle();
    final tc = Get.find<ThemeController>();
    expect(tc.themeId.value, AppThemeId.oceanBlue);

    // Selecting Dark mode switches the appearance independently.
    await tester.tap(find.text('Dark'));
    await tester.pumpAndSettle();
    expect(tc.mode.value, ThemeMode.dark);
    // Still the Ocean Blue accent theme.
    expect(tc.themeId.value, AppThemeId.oceanBlue);
  });
}
