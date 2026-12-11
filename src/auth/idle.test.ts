import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const signOut = vi.fn().mockResolvedValue({ error: null })
vi.mock('../lib/supabase', () => ({ supabase: { auth: { signOut } } }))

const { IDLE_MINUTES, clearActivity, markActive, takeIdleSignOutFlag, useIdleSignOut } = await import('./idle')

const MINUTE = 60_000

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-12T09:00:00Z'))
  localStorage.clear()
  sessionStorage.clear()
  signOut.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useIdleSignOut', () => {
  it('signs out this device only when the stored activity time is stale on load', () => {
    markActive()
    vi.setSystemTime(Date.now() + (IDLE_MINUTES + 1) * MINUTE)

    renderHook(() => useIdleSignOut(true))

    expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' })
    expect(localStorage.getItem('luba.lastActiveAt')).toBeNull()
    expect(takeIdleSignOutFlag()).toBe(true)
  })

  it('leaves a recently active session alone', () => {
    markActive()
    vi.setSystemTime(Date.now() + (IDLE_MINUTES - 1) * MINUTE)

    renderHook(() => useIdleSignOut(true))

    expect(signOut).not.toHaveBeenCalled()
  })

  it('does nothing while signed out', () => {
    markActive()
    vi.setSystemTime(Date.now() + 5 * IDLE_MINUTES * MINUTE)

    renderHook(() => useIdleSignOut(false))
    vi.advanceTimersByTime(10 * MINUTE)

    expect(signOut).not.toHaveBeenCalled()
  })

  it('signs out when the interval check finds the user has gone quiet', () => {
    renderHook(() => useIdleSignOut(true)) // stamps "active now"
    expect(signOut).not.toHaveBeenCalled()

    vi.advanceTimersByTime((IDLE_MINUTES + 1) * MINUTE)

    expect(signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('stays signed in while the user keeps interacting', () => {
    renderHook(() => useIdleSignOut(true))

    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime((IDLE_MINUTES - 5) * MINUTE)
      window.dispatchEvent(new Event('pointerdown'))
    }

    expect(signOut).not.toHaveBeenCalled()
  })

  it('stops listening after unmount', () => {
    const { unmount } = renderHook(() => useIdleSignOut(true))
    unmount()

    vi.advanceTimersByTime(2 * IDLE_MINUTES * MINUTE)

    expect(signOut).not.toHaveBeenCalled()
  })

  it('treats a tab that was never active as not idle', () => {
    clearActivity()
    renderHook(() => useIdleSignOut(true))
    expect(signOut).not.toHaveBeenCalled()
  })
})

describe('takeIdleSignOutFlag', () => {
  it('reports the idle sign-out once, then forgets it', () => {
    sessionStorage.setItem('luba.idleSignedOut', '1')
    expect(takeIdleSignOutFlag()).toBe(true)
    expect(takeIdleSignOutFlag()).toBe(false)
  })
})
