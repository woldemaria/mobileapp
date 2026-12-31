import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../controllers/students_controller.dart';

class StudentsView extends StatelessWidget {
  final StudentsController controller;

  const StudentsView({super.key, required this.controller});

  Future<void> _openCreateDialog(BuildContext context) async {
    final idCtrl = TextEditingController();
    final nameCtrl = TextEditingController();
    final deptCtrl = TextEditingController(text: 'Computer Science');
    final yearCtrl = TextEditingController(text: '1');
    final emailCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    var gender = 'MALE';

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: const Text('Add Student'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: idCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Student ID *',
                  ),
                ),
                TextField(
                  controller: nameCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Full Name *',
                  ),
                ),
                TextField(
                  controller: emailCtrl,
                  keyboardType: TextInputType.emailAddress,
                  decoration: const InputDecoration(
                    labelText: 'University Email *',
                    helperText: 'Used for the student login account',
                  ),
                ),
                TextField(
                  controller: phoneCtrl,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(labelText: 'Phone'),
                ),
                const SizedBox(height: 8),
                DropdownButtonFormField<String>(
                  initialValue: gender,
                  decoration: const InputDecoration(labelText: 'Gender'),
                  items: const [
                    DropdownMenuItem(value: 'MALE', child: Text('Male')),
                    DropdownMenuItem(value: 'FEMALE', child: Text('Female')),
                  ],
                  onChanged: (v) => setDialogState(() => gender = v ?? 'MALE'),
                ),
                TextField(
                  controller: deptCtrl,
                  decoration: const InputDecoration(labelText: 'Department *'),
                ),
                TextField(
                  controller: yearCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Year of Study *',
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );

    if (confirmed != true) return;
    if (idCtrl.text.trim().isEmpty || nameCtrl.text.trim().isEmpty) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Student ID and Full Name are required')),
        );
      }
      return;
    }
    if (emailCtrl.text.trim().isEmpty) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('University email is required to create the account'),
          ),
        );
      }
      return;
    }

    final year = int.tryParse(yearCtrl.text.trim()) ?? 1;
    final ok = await controller.createStudent(
      studentId: idCtrl.text,
      fullName: nameCtrl.text,
      department: deptCtrl.text,
      yearOfStudy: year,
      email: emailCtrl.text,
      phone: phoneCtrl.text,
      gender: gender,
    );

    if (!context.mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          ok
              ? 'Student created and login account provisioned'
              : (controller.error.value ?? 'Could not create student'),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Student Management'),
        actions: [
          IconButton(
            onPressed: controller.loadStudents,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openCreateDialog(context),
        icon: const Icon(Icons.person_add),
        label: const Text('Add Student'),
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 6),
            child: TextField(
              onChanged: (v) => controller.searchQuery.value = v,
              decoration: const InputDecoration(
                prefixIcon: Icon(Icons.search),
                hintText: 'Search by ID, name, or department',
                border: OutlineInputBorder(),
              ),
            ),
          ),
          Obx(() {
            if (!controller.isOfflineCache.value) {
              return const SizedBox.shrink();
            }
            return Container(
              width: double.infinity,
              margin: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: Colors.amber.shade100,
                borderRadius: BorderRadius.circular(8),
              ),
              child: const Text('Showing offline cached students (sqflite)'),
            );
          }),
          Expanded(
            child: Obx(() {
              if (controller.isLoading.value) {
                return const Center(child: CircularProgressIndicator());
              }
              if (controller.error.value != null &&
                  controller.students.isEmpty) {
                return Center(child: Text(controller.error.value!));
              }
              final items = controller.filteredStudents;
              if (items.isEmpty) {
                return const Center(child: Text('No students found'));
              }
              return RefreshIndicator(
                onRefresh: controller.loadStudents,
                child: ListView.separated(
                  padding: const EdgeInsets.all(12),
                  itemCount: items.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (_, i) {
                    final row = items[i] as Map;
                    final id = (row['student_id'] ?? '').toString();
                    final name = (row['full_name'] ?? '').toString();
                    final dept = (row['department'] ?? '').toString();
                    final year = (row['year_of_study'] ?? '').toString();
                    final status = (row['status'] ?? '').toString();
                    final room = row['current_room']?.toString();

                    return Card(
                      child: ListTile(
                        leading: const CircleAvatar(child: Icon(Icons.school)),
                        title: Text('$name ($id)'),
                        subtitle: Text(
                          '$dept • Year $year • $status${room == null ? '' : ' • Room $room'}',
                        ),
                      ),
                    );
                  },
                ),
              );
            }),
          ),
        ],
      ),
    );
  }
}
