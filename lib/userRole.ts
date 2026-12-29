// lib/userRole.ts
//
// "Filter by User Role": which login (Admin / Sales / Staff) made a record. The role is saved by the
// server when the record is created (from the signed login cookie) and never changes afterwards, so
// editing, settling or converting a record by somebody else does not move it.
//   bills, advance orders, credits -> orders.split_details.created_by
//   quotations                     -> quotations.created_by
//   stock movements                -> inventory_logs.actor
// Older records without a saved role are shown under All only: they are never guessed.

export type UserRole = 'admin' | 'sales' | 'staff';
export type RoleFilter = 'ALL' | UserRole;

export const ROLE_FILTERS: readonly (readonly [RoleFilter, string])[] = [
  ['ALL', 'All'],
  ['admin', 'Admin'],
  ['sales', 'Sales'],
  ['staff', 'Staff'],
];

/** The saved role in one spelling, or null when none was saved. */
export function normalizeUserRole(v: unknown): UserRole | null {
  const s = String(v ?? '').trim().toLowerCase();
  return s === 'admin' || s === 'sales' || s === 'staff' ? s : null;
}

export const matchesRoleFilter = (savedRole: unknown, filter: RoleFilter): boolean =>
  filter === 'ALL' || normalizeUserRole(savedRole) === filter;
