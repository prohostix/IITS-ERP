# IITS ERP (PYPE ERP)

Multi-tenant Education & Operations ERP built with React + Vite (`client/`) and Express + Prisma + PostgreSQL (`server/`).

## Prerequisites

- **Node.js** 20+ and **npm**
- **PostgreSQL** 14+

## Setup Steps

### 1. Clone & Install Dependencies

```bash
git clone <repo-url>
cd IITS-ERP-main

# Backend
cd server && npm install

# Frontend
cd ../client && npm install
```

### 2. Configure Environment Variables

Copy the backend environment template and fill in your real values:

```bash
cp server/.env.example server/.env
```

Required variables in `server/.env`:
- `DATABASE_URL` — PostgreSQL connection string
- `JWT_SECRET` — **Required** (minimum 16 characters, strong random value; the server refuses to start otherwise)
- `JWT_REFRESH_SECRET` — Strong random secret for refresh tokens (recommended to be distinct from `JWT_SECRET`)
- `CORS_ORIGIN` — Comma-separated exact origin allowlist (e.g. `http://localhost:5173`)

Create `client/.env` for local frontend development:

```env
VITE_API_URL=http://localhost:5001/api/v1
```

### 3. Database Schema Setup

> **Note:** `npx prisma migrate deploy` currently fails on an empty database because the migration history is incomplete. Use `npx prisma db push` to initialize or sync the schema for now:

```bash
cd server
npx prisma generate
npx prisma db push
```

### 4. Seed Data (Local Development Only)

> **WARNING — DESTRUCTIVE OPERATION:**  
> `npm run seed` and `npm run clean-reseed` **wipe all existing data** in the database before inserting sample records.  
> **NEVER run seed scripts against production or any database containing real data.**

```bash
# Local / disposable development database ONLY:
cd server
npm run seed
```

### 5. Run Locally

```bash
# Terminal 1 — Backend
cd server
npm run dev

# Terminal 2 — Frontend
cd client
npm run dev
```

### 6. Production Build & Deployment

```bash
# Build frontend and backend
cd client && npm run build
cd ../server && npm run build

# Deploy (requires server IP via environment variable)
DEPLOY_SERVER_IP=<server-ip> ./deploy.sh
```
