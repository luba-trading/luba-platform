import { useEffect, useState } from 'react'
import { supabase } from './supabase'

/** The wording used until an admin changes it on Admin → Website. */
export const siteDefaults = {
  announcement: '',
  hero_eyebrow: 'A connected agricultural marketplace',
  hero_title: 'Connecting agriculture to opportunity.',
  hero_text: 'Luba brings farmers, investors and bulk buyers together around real agricultural commodities — creating clearer connections between produce, markets and opportunity.',
  about_title: 'Built around the people who move agriculture forward.',
  about_text: 'Whether you grow, invest in or buy agricultural commodities, Luba is designed to connect your role to a wider marketplace.',
  how_title: 'From agricultural produce to a connected marketplace.',
  how_text: 'Luba is being built to bring commodity sourcing, storage, pricing and trade into a more connected experience. Participants can engage with the marketplace according to their role and the services available to them.',
  cta_title: 'Be part of a more connected agricultural market.',
  cta_text: 'Create an account to explore the Luba platform, or contact our team to discuss supplying or sourcing commodities.',
  contact_phone: '',
  contact_email: '',
  contact_whatsapp: '',
  contact_address: '',
  hero_image_path: '',
  how_image_path: '',
}
export type SiteKey = keyof typeof siteDefaults
export type SiteContent = Partial<Record<SiteKey, string>>

export interface SiteCommodity { name: string; image_path: string | null }

export const defaultCommodities = [
  { code: 'MAIZE', name: 'Maize', image: '/images/maize.jpg' },
  { code: 'BEANS', name: 'Beans', image: '/images/beans.jpg' },
  { code: 'GNUTS', name: 'Groundnuts', image: '/images/groundnuts.jpg' },
  { code: 'RICE', name: 'Rice', image: '/images/rice.jpg' },
  // Unsplash License; Michael Starkie, taken in Kampala.
  { code: 'COFFEE', name: 'Coffee', image: 'https://images.unsplash.com/photo-1741012253421-365cf4c78083?auto=format&fit=crop&w=800&h=600&q=80' },
]

export const websiteImageUrl = (path: string) => supabase.storage.from('website').getPublicUrl(path).data.publicUrl

export function commodityImage(c: SiteCommodity) {
  if (c.image_path) return websiteImageUrl(c.image_path)
  return defaultCommodities.find((d) => d.name.toLowerCase() === c.name.toLowerCase())?.image
}

/** Falls back to the built-in page if nothing is saved or the call fails. */
export function useSiteContent() {
  const [content, setContent] = useState<SiteContent>({})
  const [commodities, setCommodities] = useState<SiteCommodity[]>(
    defaultCommodities.map((c) => ({ name: c.name, image_path: null })))

  useEffect(() => {
    let active = true
    const load = async () => {
      const result = await supabase.rpc('public_site_content')
      const data = result?.data as { content?: SiteContent; commodities?: SiteCommodity[] } | null
      if (!active || !data) return
      setContent(data.content ?? {})
      if (data.commodities?.length) setCommodities(data.commodities)
    }
    void load()
    return () => { active = false }
  }, [])

  const text = (key: SiteKey) => content[key] || siteDefaults[key]
  return { text, commodities }
}
