import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../audit/controllers/audit_logs_controller.dart';
import '../../audit/views/audit_logs_view.dart';
import '../../auth/controllers/auth_controller.dart';
import '../controllers/settings_controller.dart';
import 'appearance_settings_card.dart';

class SettingsView extends StatefulWidget {
  final SettingsController controller;
  final AuthController authController;
  final AuditLogsController? auditController;
  final VoidCallback? onLogout;

  const SettingsView({
    super.key,
    required this.controller,
    required this.authController,
    this.auditController,
    this.onLogout,
  });

  @override
  State<SettingsView> createState() => _SettingsViewState();
}

class _SettingsViewState extends State<SettingsView> {
  late final TextEditingController _urlCtrl;

  @override
  void initState() {
    super.initState();
    _urlCtrl = TextEditingController(text: widget.controller.baseUrl.value);
  }

  @override
  void dispose() {
    _urlCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const AppearanceSettingsCard(),
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'API Connectivity',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _urlCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Backend Base URL',
                      helperText: 'Emulator: http://10.0.2.2:3000 • Local: http://localhost:3000',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 10),
                  FilledButton.tonal(
                    onPressed: () {
                      widget.controller.updateBaseUrl(_urlCtrl.text);
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          content: Text(
                            widget.controller.statusMessage.value ?? 'Saved',
                          ),
                        ),
                      );
                    },
                    child: const Text('Save Base URL'),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: Obx(
              () => SwitchListTile(
                title: const Text('Offline sqflite Cache'),
                subtitle: const Text(
                  'Use local student_cache when API is unreachable',
                ),
                value: widget.controller.offlineCacheEnabled.value,
                onChanged: (v) =>
                    widget.controller.offlineCacheEnabled.value = v,
              ),
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: Obx(
              () => ListTile(
                leading: const Icon(Icons.verified_user_outlined),
                title: Text(
                  widget.authController.userEmail.value.isEmpty
                      ? 'Not signed in'
                      : widget.authController.userEmail.value,
                ),
                subtitle: Text(
                  'Role: ${widget.authController.userRole.value.isEmpty ? 'N/A' : widget.authController.userRole.value}',
                ),
              ),
            ),
          ),
          const SizedBox(height: 12),
          if (widget.auditController != null)
            Card(
              child: ListTile(
                leading: const Icon(Icons.history),
                title: const Text('Audit Logs'),
                subtitle: const Text('Inspect /settings/audit-logs history'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () {
                  widget.auditController!.fetchLogs();
                  Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) =>
                          AuditLogsView(controller: widget.auditController!),
                    ),
                  );
                },
              ),
            ),
          const SizedBox(height: 20),
          if (widget.onLogout != null)
            OutlinedButton.icon(
              onPressed: () {
                widget.authController.logout();
                widget.onLogout!();
              },
              icon: const Icon(Icons.logout),
              label: const Text('Sign Out'),
            ),
        ],
      ),
    );
  }
}
