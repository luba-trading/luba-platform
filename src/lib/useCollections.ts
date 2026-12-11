import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from '../auth/AuthProvider'
import type { Collection } from './types'

const COLUMNS = 'id, hub_id, commodity_id, grams, collector_name, collector_phone, preferred_date, ' +
  'collection_code, status, note, created_at, released_at'

async function fetchCollections(userId: string) {
  const { data, error } = await supabase.from('collection_requests').select(COLUMNS)
    .eq('investor_id', userId).order('created_at', { ascending: false }).limit(20)
  return { error: error?.message ?? null, collections: (data ?? []) as unknown as Collection[] }
}

/** The signed-in investor's recent collection requests. */
export function useCollections() {
  const { session } = useAuth()
  const userId = session?.user.id
  const [collections, setCollections] = useState<Collection[]>([])
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!userId) return
    const d = await fetchCollections(userId)
    setError(d.error)
    setCollections(d.collections)
  }, [userId])

  useEffect(() => {
    if (!userId) return
    let active = true
    void fetchCollections(userId).then((d) => {
      if (!active) return
      setError(d.error)
      setCollections(d.collections)
    })
    return () => { active = false }
  }, [userId])

  return { collections, error, reload }
}
