export const PASSWORD_MIN = 12
export const PASSWORD_MAX = 128

/**
 * Why a new password is not acceptable, or null when it is. Length is what protects a password,
 * so that is the rule; there is no demand for capitals and symbols, which push people towards
 * short, predictable passwords. The project's own Supabase password settings still apply on top.
 */
export function passwordProblem(password: string, email?: string | null): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters. A few unrelated words is easy to remember and hard to guess.`
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`
  if (email && password.toLowerCase() === email.trim().toLowerCase()) return 'Your password cannot be your email address.'
  return null
}
