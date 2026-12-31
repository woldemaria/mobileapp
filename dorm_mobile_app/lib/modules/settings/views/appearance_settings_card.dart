import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../../core/theme/app_theme.dart';
import '../../../core/theme/theme_controller.dart';

/// Appearance settings: choose one of the six accent themes with a live
/// preview and pick Light / Dark / System independently.
class AppearanceSettingsCard extends StatelessWidget {
  const AppearanceSettingsCard({super.key});

  @override
  Widget build(BuildContext context) {
    final tc = Get.isRegistered<ThemeController>()
        ? Get.find<ThemeController>()
        : Get.put(ThemeController(), permanent: true);
    final theme = Theme.of(context);

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(Icons.palette_outlined, color: theme.colorScheme.primary),
                const SizedBox(width: 8),
                Text('Appearance', style: theme.textTheme.titleMedium),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              'Choose a color theme and light or dark appearance. Changes '
              'apply immediately across the whole app.',
              style: theme.textTheme.bodySmall,
            ),
            const SizedBox(height: 14),
            Obx(() {
              final currentMode = tc.mode.value;
              return Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  _ModeChip(
                    label: 'Light',
                    icon: Icons.light_mode_outlined,
                    selected: currentMode == ThemeMode.light,
                    onTap: () => tc.setMode(ThemeMode.light),
                  ),
                  _ModeChip(
                    label: 'Dark',
                    icon: Icons.dark_mode_outlined,
                    selected: currentMode == ThemeMode.dark,
                    onTap: () => tc.setMode(ThemeMode.dark),
                  ),
                  _ModeChip(
                    label: 'System',
                    icon: Icons.settings_brightness_outlined,
                    selected: currentMode == ThemeMode.system,
                    onTap: () => tc.setMode(ThemeMode.system),
                  ),
                ],
              );
            }),
            const SizedBox(height: 14),
            Text('Color Theme', style: theme.textTheme.titleSmall),
            const SizedBox(height: 8),
            Obx(() {
              final selectedId = tc.themeId.value;
              return LayoutBuilder(
                builder: (context, constraints) {
                  final width = constraints.maxWidth;
                  final columns = width >= 900
                      ? 3
                      : width >= 560
                      ? 2
                      : 1;
                  final cardWidth = (width - (columns - 1) * 12) / columns;
                  return Wrap(
                    spacing: 12,
                    runSpacing: 12,
                    children: [
                      for (final spec in AppThemeCatalog.all)
                        SizedBox(
                          width: cardWidth,
                          child: ThemePreviewCard(
                            spec: spec,
                            selected: selectedId == spec.id,
                            onTap: () => tc.setTheme(spec.id),
                          ),
                        ),
                    ],
                  );
                },
              );
            }),
          ],
        ),
      ),
    );
  }
}

class _ModeChip extends StatelessWidget {
  const _ModeChip({
    required this.label,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ChoiceChip(
      avatar: Icon(
        icon,
        size: 18,
        color: selected ? scheme.onPrimary : scheme.primary,
      ),
      label: Text(label),
      selected: selected,
      selectedColor: scheme.primary,
      labelStyle: TextStyle(
        color: selected ? scheme.onPrimary : null,
        fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
      ),
      onSelected: (_) => onTap(),
    );
  }
}

/// A self-contained live preview of a theme, rendered with that theme's own
/// [Theme] so it looks correct regardless of the active app theme.
class ThemePreviewCard extends StatelessWidget {
  const ThemePreviewCard({
    super.key,
    required this.spec,
    required this.selected,
    required this.onTap,
  });

  final AppThemeSpec spec;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tc = Get.isRegistered<ThemeController>()
        ? Get.find<ThemeController>()
        : null;
    final useDark = tc == null
        ? false
        : tc.mode.value == ThemeMode.dark ||
              (tc.mode.value == ThemeMode.system && tc.isDarkEffective);
    final previewTheme = useDark ? AppTheme.dark(spec) : AppTheme.light(spec);

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: Container(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: selected
                ? spec.primary
                : Theme.of(context).colorScheme.outline,
            width: selected ? 2 : 1,
          ),
        ),
        padding: const EdgeInsets.all(10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Theme(
              data: previewTheme,
              child: Container(
                height: 64,
                decoration: BoxDecoration(
                  color: previewTheme.scaffoldBackgroundColor,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: previewTheme.dividerColor),
                ),
                padding: const EdgeInsets.all(8),
                child: Row(
                  children: [
                    Container(
                      width: 28,
                      height: 40,
                      decoration: BoxDecoration(
                        color: previewTheme.colorScheme.primary,
                        borderRadius: BorderRadius.circular(6),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Container(
                            height: 8,
                            width: double.infinity,
                            decoration: BoxDecoration(
                              color: previewTheme.colorScheme.secondary,
                              borderRadius: BorderRadius.circular(4),
                            ),
                          ),
                          const SizedBox(height: 6),
                          Container(
                            height: 8,
                            width: 60,
                            decoration: BoxDecoration(
                              color: previewTheme.colorScheme.tertiary,
                              borderRadius: BorderRadius.circular(4),
                            ),
                          ),
                          const SizedBox(height: 6),
                          Container(
                            height: 12,
                            width: 46,
                            decoration: BoxDecoration(
                              color: previewTheme.colorScheme.primary,
                              borderRadius: BorderRadius.circular(6),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: Text(
                    spec.name,
                    style: Theme.of(context).textTheme.titleSmall,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                if (selected)
                  Icon(
                    Icons.check_circle,
                    size: 18,
                    color: Theme.of(context).colorScheme.primary,
                  ),
              ],
            ),
            const SizedBox(height: 2),
            Text(
              spec.description,
              style: Theme.of(context).textTheme.bodySmall,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ),
      ),
    );
  }
}
