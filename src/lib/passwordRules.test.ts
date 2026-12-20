import { describe, expect, it } from 'vitest'
import { PASSWORD_MAX, PASSWORD_MIN, passwordProblem } from './passwordRules'

describe('passwordProblem', () => {
  it('accepts a long passphrase with no symbols or capitals', () => {
    expect(passwordProblem('three green maize sacks')).toBeNull()
  })
  it('refuses a short password however clever it looks', () => {
    expect(passwordProblem('Tr0ub4dor&3')).toMatch(/at least 12/)
    expect(passwordProblem('a'.repeat(PASSWORD_MIN - 1))).not.toBeNull()
    expect(passwordProblem('a'.repeat(PASSWORD_MIN))).toBeNull()
  })
  it('refuses one that is too long for the service', () => {
    expect(passwordProblem('a'.repeat(PASSWORD_MAX + 1))).toMatch(/at most 128/)
    expect(passwordProblem('a'.repeat(PASSWORD_MAX))).toBeNull()
  })
  it('refuses the email address as a password, in any case', () => {
    expect(passwordProblem('Grace.Admin@luba.example', ' grace.admin@luba.example ')).toMatch(/email address/)
  })
})
