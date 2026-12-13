import type { AppRole } from './types'

/**
 * Roles that run, hold or watch the platform. Whoever has one does not trade: the database
 * refuses it (`_assert_not_staff`, and the guard on `user_roles`), and the screens follow.
 * Keep this list the same as `_is_staff_member` in the database.
 */
export const STAFF_ROLES: AppRole[] = ['platform_admin', 'hub_manager', 'auditor']

export const isStaff = (hasRole: (role: AppRole) => boolean) => STAFF_ROLES.some(hasRole)

/** The screen a staff member's role exists for, and where they land instead of the investor home. */
export function staffHome(hasRole: (role: AppRole) => boolean): string {
  if (hasRole('platform_admin')) return '/admin/overview'
  if (hasRole('hub_manager')) return '/hub'
  return '/auditor'
}
