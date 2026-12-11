# Property and Facility Management System

A web-based system for managing properties, facilities, SOAs, and utilities.

## Live Website

https://e-notarte.github.io/property_and_facility_mgt/

## Local Setup

1. Clone the repository:

```bash
git clone https://github.com/e-notarte/property_and_facility_mgt.git
cd property_and_facility_mgt
```

2. Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
3. Run `npm ci` and `npm run dev`.

## Supabase setup

1. In the Supabase SQL Editor, run [`supabase/migrations/20261202000000_create_property_management_state.sql`](./supabase/migrations/20261202000000_create_property_management_state.sql). If you already ran an earlier version, run this updated SQL again to enable Realtime for the shared table.
2. Keep the existing staff accounts in Supabase Auth. Only the approved R-II email domains listed in the migration can access the shared workspace.
3. For GitHub Pages builds, add repository Actions variables named `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.

The dashboard imports this browser's saved business data only when the shared workspace has no row yet. Supabase is authoritative thereafter. Open dashboards receive shared changes through Realtime and periodically check for updates as a fallback. The last confirmed cloud snapshot and pending edits are retained locally so an authenticated user can reopen the dashboard offline and retry changes when the connection returns. If the cloud version changed while this device was offline, syncing is blocked to prevent overwriting newer shared data. The publishable key is intended for browser use; never use a service-role key in the app.

The Building Maintenance Schedule is a separate registry from Job Orders. Import a JSON payload containing a `building_maintenance` array from the schedule view; the imported records are saved with the shared workspace state, sync for authenticated Supabase users, and are included in registry backups. The schedule remains empty until an authorized user imports its data.

The Job Order Monitoring workbook for January through September 2026 can be seeded through Data Registry -> Import Backup using `JO_Monitoring_Jan_to_Sep_2026_Import.json`. The import creates 121 registry records with source metadata; workbook rows that have no Job Order number receive sequential identifiers `JO-2026-001` through `JO-2026-121`.

The Job Order Registry summarizes total, completed, open, and cancelled records with a completion rate. Its month filter updates the metrics and table; its status filter and search narrow the table. Use **Print KPI Report** to preview or print the current filtered Job Order report, including its KPI summary.

The Meter Readings Ledger can be filtered by SOA month (falling back to the bill period when no SOA date is available). Its **Print KPI Report** includes the selected month, company, category, and search filters, with reading counts and Power, Water, and combined net amounts.

Deleted SOAs and their meter readings, meters, and tenants are kept in the Recycle Bin. Restores, permanent deletions, and the Recycle Bin contents sync as part of the shared `property_management_state` record.
