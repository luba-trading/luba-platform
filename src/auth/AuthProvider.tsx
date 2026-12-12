import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { AppRole, Profile } from '../lib/types'
import { clearActivity, useIdleSignOut } from './idle'

interface AuthState {
  session: Session | null
  profile: Profile | null
  roles: AppRole[]
  loading: boolean
  /** True once the profile and roles for the current session have been fetched (always true when signed out). */
  profileReady: boolean
  hasRole: (r: AppRole) => boolean
  refreshProfile: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [roles, setRoles] = useState<AppRole[]>([])
  const [loading, setLoading] = useState(true)
  const [loadedFor, setLoadedFor] = useState<string | null>(null)

  const loadProfile = useCallback(async (userId: string | undefined) => {
    if (!userId) {
      setProfile(null)
      setRoles([])
      setLoadedFor(null)
      return
    }
    const [p, r] = await Promise.all([
      supabase.from('profiles').select('id, full_name, email, phone, kyc_status, is_active, account_status, restrictions').eq('id', userId).maybeSingle(),
      supabase.from('user_roles').select('role').eq('user_id', userId),
    ])
    setProfile((p.data as Profile) ?? null)
    setRoles(((r.data ?? []) as { role: AppRole }[]).map((x) => x.role))
    setLoadedFor(userId)

    // Claim a referral code captured at sign-up (stored by /register?ref=CODE).
    const ref = localStorage.getItem('luba_referral_code')
    if (ref) {
      const { error } = await supabase.rpc('claim_referral_code', { _code: ref })
      // Clear on success or on any definitive "not applicable" outcome to avoid loops.
      const msg = (error?.message ?? '').toLowerCase()
      if (!error || msg.includes('not valid') || msg.includes('only be used') || msg.includes('own referral') || msg.includes('already')) {
        localStorage.removeItem('luba_referral_code')
      }
    }
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session)
      await loadProfile(data.session?.user.id)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      // Any sign-out, for whatever reason, forgets the last-activity time, so a
      // stale time can never sign out the next session straight away.
      if (event === 'SIGNED_OUT') clearActivity()
      setSession(s)
      // defer DB calls out of the auth callback
      setTimeout(() => void loadProfile(s?.user.id), 0)
    })
    return () => sub.subscription.unsubscribe()
  }, [loadProfile])

  useIdleSignOut(!!session)

  const value: AuthState = {
    session,
    profile,
    roles,
    loading,
    profileReady: !session || loadedFor === session.user.id,
    hasRole: (r) => roles.includes(r),
    refreshProfile: () => loadProfile(session?.user.id),
    signOut: async () => {
      await supabase.auth.signOut()
    },
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
