import 'package:flutter/material.dart';
import '../theme/app_theme.dart';

class ElegantSidebar extends StatelessWidget {
  final String title;
  final String subtitle;
  final List<SidebarItem> items;
  final String? selectedKey;
  final ValueChanged<String> onSelected;
  final Widget? footer;

  const ElegantSidebar({
    super.key,
    required this.title,
    required this.subtitle,
    required this.items,
    this.selectedKey,
    required this.onSelected,
    this.footer,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    // Refined navy panel in light mode; theme surface/sidebar in dark mode.
    final sidebarBg = isDark ? scheme.surface : AppTheme.deepMidnightNavy;
    final itemHover = isDark
        ? scheme.surfaceContainerHighest
        : const Color(0xFF1E293B);
    final mutedIcon = isDark ? scheme.onSurfaceVariant : const Color(0xFF94A3B8);
    final mutedLabel = isDark ? scheme.onSurface : const Color(0xFFCBD5E1);
    final divider = isDark ? scheme.outlineVariant : const Color(0xFF1E293B);
    final accent = scheme.primary;
    final onAccent = scheme.onPrimary;

    return Container(
      width: 260,
      color: sidebarBg,
      child: Column(
        children: [
          Container(
            padding: const EdgeInsets.fromLTRB(20, 24, 20, 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      width: 40,
                      height: 40,
                      decoration: BoxDecoration(
                        color: accent,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Icon(
                        Icons.apartment,
                        color: onAccent,
                        size: 22,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            title,
                            style: TextStyle(
                              color: isDark ? scheme.onSurface : Colors.white,
                              fontWeight: FontWeight.w700,
                              fontSize: 16,
                            ),
                            overflow: TextOverflow.ellipsis,
                          ),
                          Text(
                            subtitle,
                            style: TextStyle(
                              color: mutedIcon,
                              fontSize: 12,
                            ),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          Divider(color: divider, height: 1),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.symmetric(vertical: 8),
              children: items.map((item) {
                final selected = item.key == selectedKey;
                return Padding(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
                  child: Material(
                    color: selected ? accent : Colors.transparent,
                    borderRadius: BorderRadius.circular(10),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(10),
                      onTap: () => onSelected(item.key),
                      hoverColor: itemHover,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 10,
                        ),
                        child: Row(
                          children: [
                            Icon(
                              selected ? item.selectedIcon : item.icon,
                              color: selected ? onAccent : mutedIcon,
                              size: 20,
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Text(
                                item.label,
                                style: TextStyle(
                                  color: selected ? onAccent : mutedLabel,
                                  fontWeight: selected
                                      ? FontWeight.w600
                                      : FontWeight.w500,
                                  fontSize: 14,
                                ),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                );
              }).toList(),
            ),
          ),
          if (footer != null) footer!,
        ],
      ),
    );
  }
}

class SidebarItem {
  final String key;
  final String label;
  final IconData icon;
  final IconData selectedIcon;

  const SidebarItem({
    required this.key,
    required this.label,
    required this.icon,
    IconData? selectedIcon,
  }) : selectedIcon = selectedIcon ?? icon;
}
