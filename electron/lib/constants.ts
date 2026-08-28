// Fallback used when a user has no per-user override set (users.daily_apply_limit is
// NULL) — see getDailyApplyLimit() in electron/db/queries/users.ts. Admin sets a
// per-user value via `npm run db:seed -- --daily-limit`.
export const DEFAULT_DAILY_APPLY_LIMIT = 7
