import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../controllers/allocation_management_controller.dart';
import '../widgets/allocation_widgets.dart';

/// Automatic Allocation — preview the deterministic engine for all registered
/// students, inspect the plan, then confirm.
class AutoAllocationView extends StatefulWidget {
  final AllocationManagementController controller;

  const AutoAllocationView({super.key, required this.controller});

  @override
  State<AutoAllocationView> createState() => _AutoAllocationViewState();
}

class _AutoAllocationViewState extends State<AutoAllocationView> {
  @override
  void initState() {
    super.initState();
    widget.controller.preview.value = null;
    widget.controller.confirmation.value = null;
    widget.controller.previewError.value = null;
    widget.controller.loadPurposes();
  }

  Future<void> _runPreview() async {
    final result = await widget.controller.previewAllStudents(
      purpose: widget.controller.selectedPurpose.value,
    );
    if (!mounted) return;
    if (result == null) {
      Get.snackbar(
        'Preview failed',
        widget.controller.previewError.value ?? 'Unknown error',
      );
    }
  }

  Future<void> _confirm() async {
    final preview = widget.controller.preview.value;
    if (preview == null) return;
    if (preview.previewAllocated == 0) {
      Get.snackbar('Nothing to confirm', 'The preview has no allocations');
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Confirm allocations?'),
        content: Text(
          'This will commit ${preview.previewAllocated} allocations from batch '
          '${preview.batchId.substring(0, 8)}. Beds are locked and revalidated '
          'inside a transaction. This cannot be undone (use cancel/transfer to correct).',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    final confirmed = await widget.controller.confirmPreview();
    if (!mounted) return;
    if (confirmed != null) {
      Get.snackbar(
        'Allocation committed',
        '${confirmed.allocatedStudents} allocated, '
            '${confirmed.awaitingAllocation} awaiting a bed, '
            '${confirmed.allocationFailures} failed.',
      );
    } else {
      Get.snackbar(
        'Confirmation failed',
        widget.controller.previewError.value ?? 'Unknown error',
      );
    }
  }

  Future<void> _downloadReport() async {
    final batchId =
        widget.controller.confirmation.value?.batchId ??
        widget.controller.preview.value?.batchId;
    if (batchId == null) return;
    final bytes = await widget.controller.downloadBatchReport(
      batchId,
      format: 'csv',
    );
    if (bytes == null) {
      Get.snackbar(
        'Download failed',
        'Could not download the allocation report',
      );
      return;
    }
    Get.snackbar(
      'Report ready',
      '${bytes.length} bytes fetched for batch ${batchId.substring(0, 8)} (${formatBytes(bytes.length)}).',
    );
  }

  String formatBytes(int bytes) {
    if (bytes < 1024) return '$bytes B';
    if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(1)} KB';
    return '${(bytes / (1024 * 1024)).toStringAsFixed(2)} MB';
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Automatic Allocation'),
        actions: [
          IconButton(
            tooltip: 'Preview all registered students',
            onPressed: c.isPreviewing.value ? null : _runPreview,
            icon: const Icon(Icons.play_arrow_outlined),
          ),
        ],
      ),
      body: Obx(() {
        final preview = c.preview.value;
        final confirmation = c.confirmation.value;
        return Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
              child: Card(
                elevation: 0,
                color: theme.colorScheme.surfaceContainerHighest,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Deterministic allocation engine',
                        style: theme.textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Eligible registered students are ranked by the configured '
                        'priority rules (accessibility, special accommodation, seniority, '
                        'returning students, department) and matched to the first suitable '
                        'available bed respecting gender, year, department, capacity and '
                        'accessibility restrictions. You must review the preview before '
                        'committing.',
                        style: theme.textTheme.bodySmall,
                      ),
                      const SizedBox(height: 12),
                      Obx(() {
                        final purposes = c.allocationPurposes;
                        if (purposes.isEmpty) return const SizedBox.shrink();
                        final selected = c.selectedPurpose.value;
                        return Padding(
                          padding: const EdgeInsets.only(bottom: 12),
                          child: DropdownButtonFormField<String>(
                            initialValue: purposes.any(
                              (p) => p['key']?.toString() == selected,
                            )
                                ? selected
                                : null,
                            isExpanded: true,
                            decoration: const InputDecoration(
                              labelText: 'Allocation purpose',
                              border: OutlineInputBorder(),
                            ),
                            items: purposes
                                .map(
                                  (p) => DropdownMenuItem<String>(
                                    value: p['key']?.toString() ?? '',
                                    child: Text(
                                      (p['label'] ?? p['key'] ?? '').toString(),
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                )
                                .toList(),
                            onChanged: (v) =>
                                c.selectedPurpose.value = v,
                          ),
                        );
                      }),
                      SizedBox(
                        width: double.infinity,
                        child: FilledButton.icon(
                          onPressed: c.isPreviewing.value ? null : _runPreview,
                          icon: c.isPreviewing.value
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                )
                              : const Icon(Icons.preview_outlined),
                          label: const Text('Generate allocation preview'),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            if (c.previewError.value != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                child: AllocationErrorBanner(
                  message: c.previewError.value!,
                  onRetry: _runPreview,
                ),
              ),
            Expanded(
              child: preview == null
                  ? AllocationEmptyState(
                      icon: Icons.auto_fix_high_outlined,
                      title: 'No preview yet',
                      message: 'Run the automatic allocation preview to see which students would receive which beds before committing.',
                      action: FilledButton.icon(
                        onPressed: c.isPreviewing.value ? null : _runPreview,
                        icon: const Icon(Icons.preview_outlined),
                        label: const Text('Preview'),
                      ),
                    )
                  : _previewBody(context, c, preview, confirmation),
            ),
          ],
        );
      }),
    );
  }

  Widget _previewBody(
    BuildContext context,
    AllocationManagementController c,
    AllocationPreview preview,
    ConfirmationResult? confirmation,
  ) {
    final theme = Theme.of(context);
    final rows = confirmation?.rows ?? preview.rows;
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          child: Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              _chip(context, 'Total', '${preview.totalRows}'),
              _chip(context, 'Registered', '${preview.registeredStudents}'),
              _chip(context, 'Eligible', '${preview.eligibleStudents}'),
              _chip(context, 'Allocated', '${preview.previewAllocated}'),
              _chip(context, 'No bed', '${preview.noBedAvailable}'),
              _chip(
                context,
                'Already allocated',
                '${preview.alreadyAllocated}',
              ),
              _chip(context, 'Invalid', '${preview.invalidRows}'),
            ],
          ),
        ),
        if (confirmation != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
            child: Card(
              elevation: 0,
              color: theme.colorScheme.primaryContainer,
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Row(
                  children: [
                    const Icon(Icons.check_circle),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Batch confirmed: ${confirmation.allocatedStudents} allocated, '
                        '${confirmation.allocationFailures} failed, '
                        '${confirmation.awaitingAllocation} awaiting a bed.',
                        style: TextStyle(
                          color: theme.colorScheme.onPrimaryContainer,
                        ),
                      ),
                    ),
                    IconButton(
                      tooltip: 'Download report (CSV)',
                      onPressed: _downloadReport,
                      icon: const Icon(Icons.download),
                    ),
                  ],
                ),
              ),
            ),
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          child: Row(
            children: [
              Expanded(
                child: FilledButton.icon(
                  onPressed: c.isConfirming.value || confirmation != null
                      ? null
                      : _confirm,
                  icon: c.isConfirming.value
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.check),
                  label: Text(
                    confirmation != null
                        ? 'Committed'
                        : 'Confirm ${preview.previewAllocated} allocations',
                  ),
                ),
              ),
              const SizedBox(width: 8),
              OutlinedButton.icon(
                onPressed: preview.batchId.isEmpty ? null : _downloadReport,
                icon: const Icon(Icons.download),
                label: const Text('Report'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 8),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: SizedBox(
            width: double.infinity,
            child: Text(
              'Batch ${preview.batchId}',
              style: theme.textTheme.bodySmall,
            ),
          ),
        ),
        const SizedBox(height: 8),
        Expanded(
          child: rows.isEmpty
              ? const AllocationEmptyState(
                  icon: Icons.table_rows_outlined,
                  title: 'No rows in preview',
                  message: 'The preview returned no student rows.',
                )
              : ListView.builder(
                  padding: const EdgeInsets.fromLTRB(12, 0, 12, 96),
                  itemCount: rows.length,
                  itemBuilder: (context, index) {
                    final row = rows[index];
                    final isCommitted = confirmation != null;
                    final color = row.allocationStatus == 'ALLOCATED'
                        ? Colors.green.shade700
                        : row.allocationStatus == 'NO_BED_AVAILABLE'
                        ? Colors.orange.shade700
                        : Colors.red.shade700;
                    return Card(
                      elevation: 0,
                      margin: const EdgeInsets.only(bottom: 8),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                        side: BorderSide(
                          color: theme.colorScheme.outlineVariant,
                        ),
                      ),
                      child: ListTile(
                        dense: true,
                        leading: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Text(
                              row.allocationStatus == 'ALLOCATED'
                                  ? '${row.priorityScore ?? '-'}'
                                  : '—',
                              style: theme.textTheme.labelSmall,
                            ),
                            Text(
                              'P',
                              style: theme.textTheme.labelSmall?.copyWith(
                                color: theme.colorScheme.onSurfaceVariant,
                              ),
                            ),
                          ],
                        ),
                        title: Text(
                          '${row.fullName} (${row.studentId})',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        subtitle: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              row.isAllocated
                                  ? '${row.building} / ${row.room} / ${row.bed}'
                                  : (row.error ?? row.displayStatus),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                            ),
                            if (row.reason != null && row.isAllocated)
                              Text(
                                row.reason!,
                                style: theme.textTheme.bodySmall?.copyWith(
                                  color: theme.colorScheme.onSurfaceVariant,
                                ),
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                              ),
                          ],
                        ),
                        trailing: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            AllocationStatusChip(status: row.allocationStatus),
                            if (isCommitted)
                              Icon(Icons.verified, size: 16, color: color),
                          ],
                        ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  Widget _chip(BuildContext context, String label, String value) {
    final theme = Theme.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Text('$label: $value', style: theme.textTheme.labelMedium),
    );
  }
}

/// Kept for type safety when building previews in tests.
T previewAs<T>(AllocationPreview preview) => preview as T;

/// Utility to detect whether a filename is Excel.
bool isExcelFile(String fileName) {
  final lower = fileName.toLowerCase();
  return lower.endsWith('.xlsx') || lower.endsWith('.xls');
}

/// Synchronous bytes helper for tests.
Uint8List unsafeBytes(List<int> data) => Uint8List.fromList(data);
