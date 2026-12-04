# GW Manpower Backend

Node.js + Express + PostgreSQL + Prisma REST API structured to match the `frontend` UI modules.

## Setup

1. Copy `.env.example` to `.env` and configure `DATABASE_URL` and `JWT_SECRET`:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Generate Prisma client and push schema to PostgreSQL:
   ```bash
   npm run prisma:generate
   npm run prisma:push
   ```
4. Seed demo organization and role accounts (`Password@123`):
   ```bash
   npm run prisma:seed
   ```
5. Start the development server:
   ```bash
   npm run dev
   ```

## API Modules

- `GET /api/health`
- `/api/auth` — Login, register, profile, permissions, password change
- `/api/public` — Pricing plans, open jobs, org signup, demo/contact
- `/api/superadmin` — Platform stats, organizations, pricing plans, users, audit logs
- `/api/admin` — Org setup, departments, locations/geofencing, users, shifts, overtime, holidays, policies, roles, attendance, audit logs
- `/api/hr` — Jobs, applications, leaves, helpdesk tickets, exits, payroll snapshots
- `/api/manager` — Team, team attendance, leave approvals, tasks, reimbursements
- `/api/employee` — Dashboard, profile, geo-tagged clock-in/out, leaves, documents, performance goals, tickets, resignations, reimbursements
- `/api/notifications`, `/api/settings`, `/api/workflows`, `/api/upload`, `/api/backups`
