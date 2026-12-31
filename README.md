# Dormitory Management System

A comprehensive Dormitory Management System designed to manage student accommodation, users, buildings, rooms, beds, attendance, leave requests, maintenance, and administrative operations through a centralized digital platform.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Project Objectives](#2-project-objectives)
3. [Main Features](#3-main-features)
4. [Technology Stack](#4-technology-stack)
5. [System Architecture](#5-system-architecture)
6. [Project Structure](#6-project-structure)
7. [Requirements](#7-requirements)
8. [Installation and Setup](#8-installation-and-setup)
9. [Environment Configuration](#9-environment-configuration)
10. [Database Architecture](#10-database-architecture)
11. [Authentication and Authorization](#11-authentication-and-authorization)
12. [API Documentation](#12-api-documentation)
13. [Flutter Application](#13-flutter-application)
14. [Backend Modules](#14-backend-modules)
15. [API Integration](#15-api-integration)
16. [Notifications](#16-notifications)
17. [Testing](#17-testing)
18. [Running the Application](#18-running-the-application)
19. [Security](#19-security)
20. [Troubleshooting](#20-troubleshooting)
21. [Development Guidelines](#21-development-guidelines)
22. [Future Improvements](#22-future-improvements)
23. [License](#23-license)

---

## 1. Project Overview

The Dormitory Management System is a digital platform developed to improve the administration and management of university or college dormitory facilities.

The system provides a centralized platform for administrators and authorized staff to manage:

- User accounts and roles.
- Student registration and information.
- Dormitory buildings.
- Floors, rooms, and beds.
- Student room and bed allocation.
- Attendance monitoring.
- Student leave requests.
- Maintenance requests.
- Notifications.
- Reports and analytics.

The application consists of two main components:

**Backend API:** Responsible for business logic, authentication, authorization, database operations, and data management.

**Flutter Application:** Provides the user interface for administrators and authorized users to access system functionality.

---

## 2. Project Objectives

The main objectives are:

1. Digitize dormitory administration.
2. Reduce manual paperwork.
3. Improve student registration and information management.
4. Simplify room and bed allocation.
5. Improve attendance monitoring.
6. Manage student leave requests efficiently.
7. Improve communication through notifications.
8. Provide accurate reports and statistics.
9. Improve accountability and data security.
10. Provide real-time access to dormitory information.

---

## 3. Main Features

### 3.1 User Management

- Create user accounts.
- View registered users.
- Search users.
- Update user information.
- Assign user roles.
- Activate and deactivate accounts.
- Change passwords.
- Control access according to user permissions.

### 3.2 Student Management

- Register students.
- View student information.
- Search students.
- Filter students by department and academic year.
- Update student information.
- View student allocation history.
- Manage student records.

### 3.3 Building Management

- Register dormitory buildings.
- Update building information.
- View buildings.
- Manage building capacity.
- Manage building gender categories.
- View building occupancy.

### 3.4 Room Management

- Create rooms.
- Assign rooms to floors.
- Define room capacity.
- Manage room status.
- View available and occupied rooms.
- Manage room beds.

### 3.5 Bed Management

- Create beds.
- Assign beds to rooms.
- View available beds.
- Track occupied beds.
- Update bed status.

### 3.6 Student Allocation

- Allocate students to available beds.
- Prevent duplicate active allocations.
- Check bed availability.
- Track allocation history.
- Release allocated beds.
- View current allocation information.

### 3.7 Attendance Management

- Create attendance sessions.
- Record student attendance.
- Mark students as present, absent, late, or on leave.
- Automatically detect unrecorded students as absent.
- Search attendance records.
- Generate attendance reports.
- View attendance summaries.

Attendance records are managed by authorized staff.

### 3.8 Leave Management

- Submit student leave requests.
- Review leave requests.
- Approve or reject requests.
- Track leave status.
- View leave history.
- Manage approved leave information.

### 3.9 Maintenance Management

- Submit maintenance requests.
- View maintenance requests.
- Assign maintenance tasks.
- Update maintenance status.
- Track completed and pending maintenance work.

### 3.10 Reports and Analytics

- Student statistics.
- Building occupancy.
- Room availability.
- Bed availability.
- Attendance statistics.
- Leave statistics.
- Maintenance reports.
- Allocation reports.

### 3.11 Notifications

- Firebase Cloud Messaging integration.
- Send notifications to users.
- Notify users about important system activities.
- Attendance reminders.
- Leave request status notifications.
- Administrative announcements.

---

## 4. Technology Stack

### Backend Technologies

| Technology | Purpose |
|---|---|
| Node.js | JavaScript runtime |
| NestJS | Backend framework |
| TypeScript | Backend programming language |
| PostgreSQL | Relational database |
| Prisma | Database ORM and schema management |
| Raw SQL | Database queries where required |
| JWT | Authentication |
| Passport | Authentication strategy |
| class-validator | Request validation |
| Swagger | API documentation |
| REST API | Backend communication |

### Frontend Technologies

| Technology | Purpose |
|---|---|
| Flutter | Cross-platform application |
| Dart | Programming language |
| GetX | State management and navigation |
| Dio | HTTP client |
| Material 3 | UI design |
| SQLite | Local storage |
| Firebase Cloud Messaging | Push notifications |

### Development Tools

- Visual Studio Code
- Android Studio
- Git
- GitHub
- PostgreSQL
- Postman
- Swagger UI
- Linux

---

## 5. System Architecture

The application follows a client-server architecture.

```text
+--------------------------------------+
|          Flutter Application         |
|                                      |
|  Users | Students | Buildings        |
|  Rooms | Attendance | Leaves         |
|  Reports | Notifications             |
+------------------+-------------------+
                   |
                   | HTTP / REST API
                   | JSON
                   | JWT Authentication
                   |
+------------------v-------------------+
|             NestJS Backend           |
|                                      |
| Controllers                          |
| Services                             |
| DTO Validation                       |
| JWT Authentication                   |
| Role-Based Authorization             |
| Database Queries                     |
+------------------+-------------------+
                   |
                   | Prisma / SQL
                   |
+------------------v-------------------+
|             PostgreSQL               |
|                                      |
| Users | Roles | Students             |
| Buildings | Floors | Rooms           |
| Beds | Allocations                   |
| Attendance | Leaves                  |
| Maintenance                          |
+--------------------------------------+

          Firebase Cloud Messaging
                   |
                   v
             Notifications
```

---

## 6. Project Structure

### Main Directory

```text
Dorm/
├── dorm-management-api/
│   ├── src/
│   │   ├── auth/
│   │   ├── users/
│   │   ├── students/
│   │   ├── buildings/
│   │   ├── rooms/
│   │   ├── allocations/
│   │   ├── attendance/
│   │   ├── leaves/
│   │   ├── maintenance/
│   │   ├── reports/
│   │   ├── prisma/
│   │   ├── app.module.ts
│   │   └── main.ts
│   ├── migrations/
│   ├── prisma/
│   ├── test/
│   ├── package.json
│   ├── tsconfig.json
│   └── .env.example
│
├── dorm_mobile_app/
│   ├── lib/
│   │   ├── core/
│   │   │   ├── network/
│   │   │   ├── routes/
│   │   │   ├── theme/
│   │   │   ├── storage/
│   │   │   └── widgets/
│   │   ├── modules/
│   │   │   ├── auth/
│   │   │   ├── users/
│   │   │   ├── students/
│   │   │   ├── buildings/
│   │   │   ├── rooms/
│   │   │   ├── attendance/
│   │   │   ├── leaves/
│   │   │   ├── maintenance/
│   │   │   └── reports/
│   │   └── main.dart
│   ├── android/
│   ├── ios/
│   ├── test/
│   └── pubspec.yaml
│
└── README.md
```

The actual source directory may contain additional modules and files. Preserve the existing project structure when implementing new features.

---

## 7. Requirements

Install the following tools:

- Node.js compatible with the project's package configuration.
- npm.
- Flutter SDK.
- Dart SDK included with Flutter.
- PostgreSQL.
- Git.
- Android Studio or another supported Flutter development environment.

Verify installations:

```bash
node --version
npm --version
flutter --version
dart --version
psql --version
git --version
```

---

## 8. Installation and Setup

### 8.1 Clone the Repository

```bash
git clone <YOUR_GITHUB_REPOSITORY_URL>
cd Dorm
```

If the project already exists locally, navigate to the project directory instead.

### 8.2 Backend Installation

```bash
cd dorm-management-api
npm install
```

### 8.3 Configure PostgreSQL

Start PostgreSQL:

```bash
sudo systemctl start postgresql
```

Check PostgreSQL clusters:

```bash
sudo pg_lsclusters
```

Create a database if one does not already exist:

```sql
CREATE DATABASE dorm_management;
```

Connect to the database:

```bash
psql -U postgres -d dorm_management
```

Configure the database connection using the project's environment variables.

### 8.4 Database Migration

Inspect the existing migrations before applying them.

If the project uses SQL migration files, apply them in the documented order.

Example:

```bash
cd dorm-management-api
for f in migrations/*.sql; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"; done
```

Migration order (all verified on a fresh database; every file is idempotent):

1. `001_dorm_schema.sql` — roles, users, departments, academic years, students, buildings, floors, rooms, beds, allocations, audit_logs
2. `002_dorm_modules.sql` — attendance, leaves, maintenance, complaints, clearances, settings, announcements, notifications
3. `003_allocation_unique.sql` — one-active-allocation unique indexes
4. `004_supervisor_building_assignments.sql`, `005_proctor_building_assignments.sql`, `006_student_building_eligibility.sql` — assignment tables
5. `007_allocation_system.sql` — allocation lifecycle, policy, batches, transfers, immutable audit
6. `008_accommodation_assets.sql` — building/floor/room/bed fields, furniture inventory, maintenance workflow
7. `009_attendance_lifecycle.sql` — attendance session lifecycle, officers, audit log
8. `010_offline_sync.sql` — offline sync operation ledger (`sync_operations`)
9. `011_complaints_workflow.sql` — complaint assignment, progress, feedback workflow
10. `012_device_tokens.sql` — push-notification device registrations (`device_tokens`)
11. `013_student_auth_lifecycle.sql` — `users.must_change_password`, `password_reset_otps`, reset-token lifecycle columns
12. `014_password_reset_tokens.sql` — password reset token table (originally numbered 009; renumbered to avoid colliding with `009_attendance_lifecycle`)

Seed the database (roles, admin user, departments, academic years, buildings/rooms/beds):

```bash
npx tsx src/prisma/seed.ts
```

Do not rerun migrations blindly. Check which migrations have already been applied and whether they are safe to execute.

If Prisma migrations are used, follow the existing Prisma migration workflow.

#### Running a local PostgreSQL without sudo (dev)

If `sudo` is unavailable and the system cluster is not running, a user-owned cluster on the default port works:

```bash
/usr/lib/postgresql/16/bin/initdb -D .pgenv-main/data -U postgres --auth=trust
/usr/lib/postgresql/16/bin/pg_ctl -D .pgenv-main/data \
  -o "-p 5432 -k /tmp -c listen_addresses=127.0.0.1" -l .pgenv-main/pg.log start
/usr/lib/postgresql/16/bin/psql -h 127.0.0.1 -p 5432 -U postgres -c "CREATE DATABASE dorm_db;"
```

`.env` then uses `DATABASE_URL="postgresql://postgres:postgres@localhost:5432/dorm_db"`.

### 8.5 Start Backend

```bash
npm run start:dev
```

Health check: `GET /` returns `Hello World!` (AppController). API docs: `/api/docs`.

```bash
curl http://localhost:3000/
```

Build the backend:

```bash
npm run build
```

---

## 9. Environment Configuration

Create a `.env` file in the backend directory.

Example:

```env
NODE_ENV=development

PORT=3000

DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/dorm_management?schema=public"

JWT_SECRET="REPLACE_WITH_A_STRONG_SECRET"
JWT_EXPIRES_IN="15m"

JWT_REFRESH_SECRET="REPLACE_WITH_ANOTHER_STRONG_SECRET"
JWT_REFRESH_EXPIRES_IN="7d"
```

Important:

- Replace placeholder values with actual local configuration.
- Use strong secrets.
- Never commit `.env` to GitHub.
- Follow the actual environment variable names used by the existing source code.
- Do not expose database passwords or JWT secrets.

For Flutter, configure the API base URL through the existing application configuration.

Example local Android emulator URL:

```text
http://10.0.2.2:3000
```

Example local Linux desktop URL:

```text
http://localhost:3000
```

For a physical Android device, use the development computer's reachable local network IP address.

---

## 10. Database Architecture

The system uses PostgreSQL.

Main entities include:

| Table | Description |
|---|---|
| users | User accounts |
| roles | User roles |
| students | Student information |
| departments | Academic departments |
| academic_years | Academic year information |
| buildings | Dormitory buildings |
| floors | Building floors |
| rooms | Dormitory rooms |
| beds | Beds within rooms |
| allocations | Student bed allocations |
| attendance_sessions | Attendance sessions |
| attendance_records | Student attendance records |
| leave_requests | Student leave requests |
| maintenance_requests | Maintenance records |

### Important Relationships

- A user can be assigned a role.
- A student may optionally be linked to a user account.
- A building contains floors.
- A floor contains rooms.
- A room contains beds.
- An allocation connects a student with a bed.
- An attendance session contains attendance records.
- Leave requests belong to students.

The actual database schema and foreign-key constraints are authoritative.

---

## 11. Authentication and Authorization

The system uses JWT-based authentication.

### Login

Endpoint:

```http
POST /auth/login
```

Request:

```json
{
  "email": "admin@dorm.edu",
  "password": "YOUR_PASSWORD"
}
```

The API returns authentication tokens according to the implemented authentication response format.

### Authentication Flow

1. User enters login credentials.
2. Backend validates the credentials.
3. Backend verifies account status.
4. Backend generates JWT tokens.
5. Flutter stores tokens using the existing secure storage strategy.
6. Dio attaches the access token to protected API requests.
7. Backend validates the token.
8. Role guards enforce authorization.

### Supported Roles

- ADMIN
- DIRECTOR
- SUPERVISOR
- ATTENDANCE_OFFICER
- MAINTENANCE_STAFF
- STUDENT

Permissions must be enforced by the backend, not only by hiding Flutter buttons.

---

## 12. API Documentation

Swagger documentation is configured at:

```text
http://localhost:3000/api/docs
```

The backend exposes REST endpoints for the implemented modules.

### Authentication APIs

| Method | Endpoint | Description |
|---|---|---|
| POST | /auth/login | Login |
| POST | /auth/refresh | Refresh access token |
| POST | /auth/logout | Logout |

### Users APIs

The following are the intended Users Management API operations. Verify their implementation in the backend before relying on them.

| Method | Endpoint | Description |
|---|---|---|
| GET | /users | List users |
| GET | /users/:id | Get user details |
| POST | /users | Create user |
| PATCH | /users/:id | Update user |
| PATCH | /users/:id/role | Update role |
| PATCH | /users/:id/status | Activate/deactivate |
| PATCH | /users/:id/password | Change password |
| DELETE | /users/:id | Delete user if supported |

### Students APIs

| Method | Endpoint | Description |
|---|---|---|
| GET | /students | List students |
| GET | /students/:id | Student details |
| POST | /students | Register student |
| GET | /students/:id/history | Student history |

### Attendance APIs

| Method | Endpoint | Description |
|---|---|---|
| POST | /attendance/sessions | Create session |
| POST | /attendance/check-in | Record check-in |
| POST | /attendance/records | Record attendance |
| POST | /attendance/sessions/:sessionId/detect-absents | Detect absences |
| GET | /attendance/report | Attendance report |

Other module endpoints should be checked in Swagger.

### API Request Example

```http
GET /attendance/report
Authorization: Bearer YOUR_ACCESS_TOKEN
```

---

## 13. Flutter Application

The Flutter application uses GetX for state management and navigation.

### Main Application Components

- Models
- Services
- Controllers
- Bindings
- Views
- Reusable widgets

### API Client

The existing Dio API client handles:

- Base URL.
- Request headers.
- JWT access token.
- Token refresh where implemented.
- API errors.
- Response handling.

### GetX State Management

Controllers manage:

- Loading states.
- API requests.
- Observable data.
- Search and filtering.
- Form submissions.
- Error messages.
- Refresh operations.

### Run Flutter Application

```bash
cd ~/Dorm/dorm_mobile_app
flutter pub get
flutter run
```

Check code quality:

```bash
flutter analyze
```

---

## 14. Backend Modules

### Authentication Module

Responsible for:
- Login.
- JWT token generation.
- Token refresh.
- Logout.
- Authentication validation.

### Users Module

Responsible for:
- Account management.
- Role management.
- Account status.
- Password management.

### Students Module

Responsible for:
- Student registration.
- Student information.
- Student search.
- Student history.

### Buildings Module

Responsible for:
- Building registration.
- Building information.
- Capacity management.

### Rooms Module

Responsible for:
- Floor and room management.
- Bed management.
- Room availability.

### Allocations Module

Responsible for:
- Student bed allocation.
- Allocation history.
- Bed release.

### Attendance Module

Responsible for:
- Attendance sessions.
- Check-in.
- Attendance recording.
- Absence detection.
- Reports.

### Leaves Module

Responsible for:
- Leave requests.
- Approval and rejection.
- Leave history.

### Maintenance Module

Responsible for:
- Maintenance requests.
- Assignment.
- Status updates.

### Reports Module

Responsible for:
- Administrative reports.
- Occupancy statistics.
- Attendance summaries.
- Allocation statistics.

---

## 15. API Integration

Flutter communicates with the backend using Dio.

Example:

```dart
final response = await dio.get(
  '/attendance/report',
);
```

The actual Dio client should automatically handle the authorization header through the existing interceptor.

### Integration Requirements

- Correct API paths.
- Correct HTTP methods.
- Correct request payloads.
- Correct JSON parsing.
- Correct response models.
- Proper loading indicators.
- Proper error handling.
- JWT authentication.
- Pagination support.
- Refresh after successful mutations.

Never access PostgreSQL directly from Flutter.

---

## 16. Notifications

Firebase Cloud Messaging is used for push notification integration.

Potential notification events:

- Attendance reminders.
- Leave approval.
- Leave rejection.
- Maintenance updates.
- Administrative announcements.
- Important account notifications.

Notification delivery requires valid Firebase configuration and backend integration.

Do not assume notifications are operational until Firebase credentials, device tokens, and delivery have been tested.

---

## 17. Testing

### Backend Build

```bash
cd ~/Dorm/dorm-management-api
npm run build
```

### Backend Tests

```bash
npm test
```

### Flutter Analysis

```bash
cd ~/Dorm/dorm_mobile_app
flutter analyze
```

### Flutter Tests

```bash
flutter test
```

### API Testing

Use Swagger or Postman.

Verify:

1. Login.
2. JWT authentication.
3. Role permissions.
4. User creation and updates.
5. Student registration.
6. Building and room management.
7. Bed allocation.
8. Attendance recording.
9. Leave requests.
10. Report generation.

Test both successful requests and invalid requests.

---

## 18. Running the Application

### Terminal 1: PostgreSQL

```bash
sudo systemctl start postgresql
```

### Terminal 2: Backend

```bash
cd ~/Dorm/dorm-management-api
npm run start:dev
```

### Terminal 3: Flutter

```bash
cd ~/Dorm/dorm_mobile_app
flutter run
```

### Swagger

Open:

```text
http://localhost:3000/api/docs
```

---

## 19. Security

Security requirements:

- JWT authentication.
- Role-based authorization.
- Secure password hashing.
- Input validation.
- SQL injection prevention.
- Protected API endpoints.
- Secure token management.
- Environment variable protection.
- Database access control.
- Sensitive information protection.

Never:

- Store plaintext passwords.
- Return password hashes.
- Commit secrets to GitHub.
- Trust frontend role values.
- Expose protected data without authorization.

---

## 20. Troubleshooting

### PostgreSQL Not Running

Check:

```bash
sudo pg_lsclusters
```

Start PostgreSQL:

```bash
sudo systemctl start postgresql
```

### Backend Port Already in Use

Check:

```bash
sudo lsof -i :3000
```

Identify the existing process before stopping anything. Do not terminate an active backend process unnecessarily.

### Backend Build Errors

Run:

```bash
npm run build
```

Inspect the reported TypeScript errors and fix the relevant source files.

### Flutter Dependency Problems

Run:

```bash
flutter pub get
```

### Flutter Compilation Problems

Run:

```bash
flutter analyze
```

### API Unauthorized Error

Check:

- Access token validity.
- Authorization header.
- User account status.
- JWT configuration.
- Required user role.

### Android Emulator Cannot Connect

Use:

```text
http://10.0.2.2:3000
```

instead of `localhost` when connecting from the Android emulator to the host computer.

---

## 21. Development Guidelines

All developers should follow these guidelines:

1. Inspect existing code before modifying it.
2. Preserve the existing project architecture.
3. Use reusable components.
4. Keep controllers and services separate.
5. Validate backend request DTOs.
6. Enforce backend authorization.
7. Use consistent API response formats.
8. Avoid duplicate endpoints.
9. Back up files before major modifications.
10. Test changes before committing.
11. Do not introduce unnecessary dependencies.
12. Do not modify unrelated modules.

### Git Workflow

Check project changes:

```bash
git status
```

Create a feature branch:

```bash
git checkout -b feature/users-management
```

Commit changes:

```bash
git add .
git commit -m "Implement users management module"
```

Push changes:

```bash
git push origin feature/users-management
```

---

## 22. Future Improvements

Possible future enhancements:

- QR-based attendance.
- Advanced analytics dashboard.
- Export reports to PDF and Excel.
- Bulk student import using CSV and XLSX.
- Advanced notification management.
- Audit logs.
- Automated backups.
- Improved offline support.
- Web-based administration dashboard.
- Advanced permission management.

---

## 23. License

This project is developed for educational and institutional dormitory management purposes.

Add the appropriate institutional or open-source license before public distribution.

---

## Project Information

**Project Name:** Dormitory Management System

**Backend:** NestJS + TypeScript

**Frontend:** Flutter + Dart + GetX

**Database:** PostgreSQL

**Authentication:** JWT

**API Documentation:** Swagger

**Notifications:** Firebase Cloud Messaging

**Development Environment:** Linux

**Repository:** Add your GitHub repository URL here.

---

## Final Note

This README describes the intended system architecture and functionality. The actual implementation, database schema, available endpoints, and completed integrations must be verified against the source code and running application.

Keep this document updated whenever modules, API endpoints, database migrations, or application configurations change.
