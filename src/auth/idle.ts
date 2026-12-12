import { useEffect } from 'react'
import { supabase } from '../lib/supabase'

// The proposal asks for sessions to end after a period of inactivity.
// ASSUMPTION: 15 minutes. Not yet confirmed by the client.
export const IDLE_MINUTES = 15

const LAST_ACTIVE_KEY = 'luba.lastActiveAt'
const SIGNED_OUT_FLAG = 'luba.idleSignedOut'

/** Record activity now. Shared by all tabs through localStorage. */
export function markActive() {
  try { localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now())) } catch { /* storage unavailable */ }
}

/** Forget the last-activity time (on any sign-out). */
export function clearActivity() {
  try { localStorage.removeItem(LAST_ACTIVE_KEY) } catch { /* storage unavailable */ }
}

/** True while an inactivity sign-out is waiting to be explained on the sign-in screen. Does not consume it. */
export function peekIdleSignOutFlag(): boolean {
  try { return sessionStorage.getItem(SIGNED_OUT_FLAG) === '1' } catch { return false }
}

/** True once, on the sign-in screen, after an inactivity sign-out. */
export function takeIdleSignOutFlag(): boolean {
  try {
    const set = sessionStorage.getItem(SIGNED_OUT_FLAG) === '1'
    sessionStorage.removeItem(SIGNED_OUT_FLAG)
    return set
  } catch {
    return false
  }
}

/**
 * Signs this device out after IDLE_MINUTES without a tap, key press or scroll
 * in any tab. Works from a stored timestamp rather than a timer, because
 * phones pause timers while the screen is locked; the check runs again when
 * the page becomes visible. A tab left signed in overnight is signed out as
 * soon as it is opened.
 */
export function useIdleSignOut(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) return
    const limit = IDLE_MINUTES * 60_000

    const expireIfIdle = () => {
      let last = 0
      try { last = Number(localStorage.getItem(LAST_ACTIVE_KEY) ?? 0) } catch { /* storage unavailable */ }
      if (last && Date.now() - last > limit) {
        try { sessionStorage.setItem(SIGNED_OUT_FLAG, '1') } catch { /* storage unavailable */ }
        clearActivity()
        // 'local' ends this device's session only, not the investor's other devices.
        void supabase.auth.signOut({ scope: 'local' })
        return true
      }
      return false
    }

    if (expireIfIdle()) return

    let lastWrite = 0
    const onActivity = () => {
      const now = Date.now()
      if (now - lastWrite < 10_000) return // at most one write every 10 seconds
      lastWrite = now
      markActive()
    }
    const onVisible = () => { if (document.visibilityState === 'visible') expireIfIdle() }

    onActivity()
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const
    events.forEach((e) => window.addEventListener(e, onActivity, { passive: true }))
    document.addEventListener('visibilitychange', onVisible)
    const timer = window.setInterval(expireIfIdle, 30_000)

    return () => {
      events.forEach((e) => window.removeEventListener(e, onActivity))
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(timer)
    }
  }, [signedIn])
}
