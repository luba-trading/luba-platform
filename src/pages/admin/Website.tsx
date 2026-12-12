import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Divider, FormControlLabel, LinearProgress, Paper, Stack, Switch, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import {
  commodityImage, defaultCommodities, siteDefaults, websiteImageUrl, type SiteContent, type SiteKey,
} from '../../lib/siteContent'

interface Row { id: string; code: string; name: string; image_path: string | null; show_on_website: boolean }

const sections: { title: string; fields: [SiteKey, string][] }[] = [
  { title: 'Announcement', fields: [['announcement', 'Banner at the top of the page (blank hides it)']] },
  { title: 'Contact details', fields: [['contact_phone', 'Phone'], ['contact_whatsapp', 'WhatsApp number, with country code'], ['contact_email', 'Email'], ['contact_address', 'Address']] },
  { title: 'Top of the page', fields: [['hero_eyebrow', 'Small heading'], ['hero_title', 'Headline'], ['hero_text', 'Introduction']] },
  { title: 'Who it is for', fields: [['about_title', 'Heading'], ['about_text', 'Text']] },
  { title: 'How it works', fields: [['how_title', 'Heading'], ['how_text', 'Text']] },
  { title: 'Bottom of the page', fields: [['cta_title', 'Heading'], ['cta_text', 'Text']] },
]

async function load() {
  const [s, c] = await Promise.all([
    supabase.from('site_content').select('content').maybeSingle(),
    supabase.from('commodities').select('id, code, name, image_path, show_on_website').order('name'),
  ])
  return {
    error: s.error?.message ?? c.error?.message ?? null,
    content: ((s.data as { content?: SiteContent } | null)?.content ?? {}) as SiteContent,
    rows: (c.data ?? []) as Row[],
  }
}

/** Uploads under a new name each time and returns the stored path. */
async function upload(file: File) {
  if (file.size > 5 * 1024 * 1024) throw new Error('The photo must be 5 MB or smaller.')
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type]
  if (!ext) throw new Error('Use a JPEG, PNG or WebP photo.')
  const path = `${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('website').upload(path, file)
  if (error) throw new Error(error.message)
  return path
}

function PhotoButton({ label, onFile }: { label: string; onFile: (f: File) => void }) {
  return (
    <Button component="label" size="small" variant="outlined">
      {label}
      <input hidden type="file" accept="image/jpeg,image/png,image/webp"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = '' }} />
    </Button>
  )
}

export default function Website() {
  const [content, setContent] = useState<SiteContent>({})
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ severity: 'error' | 'success'; text: string } | null>(null)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')

  const reloadCommodities = useCallback(async () => setRows((await load()).rows), [])

  useEffect(() => {
    let active = true
    void load().then((d) => {
      if (!active) return
      if (d.error) setMessage({ severity: 'error', text: d.error })
      setContent(d.content)
      setRows(d.rows)
      setLoading(false)
    })
    return () => { active = false }
  }, [])

  const run = async (work: () => Promise<string | void>) => {
    setBusy(true)
    setMessage(null)
    try {
      const done = await work()
      if (done) setMessage({ severity: 'success', text: done })
    } catch (e) {
      setMessage({ severity: 'error', text: (e as Error).message })
    }
    setBusy(false)
  }

  const check = ({ error }: { error: { message: string } | null }) => { if (error) throw new Error(error.message) }

  const save = () => run(async () => {
    check(await supabase.rpc('save_site_content', { _content: content }))
    return 'Saved. The website shows the changes now.'
  })

  const changeRow = (id: string, values: Partial<Row>) => run(async () => {
    check(await supabase.from('commodities').update(values).eq('id', id))
    await reloadCommodities()
  })

  const addCommodity = () => run(async () => {
    check(await supabase.from('commodities').insert({ code: code.trim().toUpperCase(), name: name.trim(), show_on_website: true }))
    setCode('')
    setName('')
    await reloadCommodities()
  })

  // Matches by name so a commodity that already exists is not added twice.
  const addDefaults = () => run(async () => {
    for (const d of defaultCommodities) {
      const existing = rows.find((r) => r.name.toLowerCase() === d.name.toLowerCase())
      check(existing
        ? await supabase.from('commodities').update({ show_on_website: true }).eq('id', existing.id)
        : await supabase.from('commodities').insert({ code: d.code, name: d.name, show_on_website: true }))
    }
    await reloadCommodities()
  })

  const risky = Object.values(content).some((v) => /guarantee/i.test(v ?? ''))
  const codeValid = /^[A-Z0-9_]{2,20}$/.test(code.trim().toUpperCase())

  return (
    <Stack spacing={3}>
      {(loading || busy) && <LinearProgress />}
      {message && <Alert severity={message.severity}>{message.text}</Alert>}

      <Typography variant="h3" component="h2">Website</Typography>
      <Typography color="text.secondary">
        Changes appear on the public landing page. Leave a field blank to use the standard wording shown in grey.
        Prices are changed on the Prices tab.
      </Typography>

      {sections.map((s) => (
        <Paper key={s.title} sx={{ p: 2 }}>
          <Stack spacing={2}>
            <Typography sx={{ fontWeight: 600 }}>{s.title}</Typography>
            {s.fields.map(([key, label]) => (
              <TextField key={key} label={label} value={content[key] ?? ''} placeholder={siteDefaults[key]}
                multiline={key.endsWith('_text') || key === 'announcement'} disabled={loading}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { maxLength: 600 } }}
                onChange={(e) => setContent((c) => ({ ...c, [key]: e.target.value }))} />
            ))}
          </Stack>
        </Paper>
      ))}

      <Paper sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Typography sx={{ fontWeight: 600 }}>Page photos</Typography>
          {([['hero_image_path', 'Top of the page'], ['how_image_path', 'How it works']] as const).map(([key, label]) => (
            <Stack key={key} direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Typography sx={{ minWidth: 140 }}>{label}</Typography>
              {content[key] && <Box component="img" src={websiteImageUrl(content[key])} alt="" sx={{ width: 80, height: 60, objectFit: 'cover', borderRadius: 1 }} />}
              <PhotoButton label="Choose photo" onFile={(f) => void run(async () => {
                const path = await upload(f)
                setContent((c) => ({ ...c, [key]: path }))
                return 'Photo uploaded. Press "Save changes" to use it.'
              })} />
              {content[key] && <Button size="small" onClick={() => setContent((c) => ({ ...c, [key]: '' }))}>Use standard photo</Button>}
            </Stack>
          ))}
        </Stack>
      </Paper>

      {risky && <Alert severity="warning">The text says “guarantee”. Luba must not promise guaranteed returns or instant buy-back.</Alert>}
      <Button variant="contained" onClick={() => void save()} disabled={loading || busy} sx={{ alignSelf: 'flex-start' }}>
        Save changes
      </Button>

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1 }}>Commodities on the website</Typography>
        <Typography color="text.secondary" sx={{ mb: 1.5 }}>
          These changes save immediately. Showing a commodity here does not open it for trading.
        </Typography>
        {!loading && !rows.some((r) => r.show_on_website) && (
          <Alert severity="info" sx={{ mb: 2 }} action={<Button size="small" onClick={() => void addDefaults()} disabled={busy}>Set up</Button>}>
            The page is showing the standard list. Set up maize, beans, groundnuts, rice and coffee to manage it here.
          </Alert>
        )}
        <Paper>
          {rows.map((r, i) => (
            <Box key={r.id}>
              {i > 0 && <Divider />}
              <Stack direction="row" spacing={2} useFlexGap sx={{ p: 2, alignItems: 'center', flexWrap: 'wrap' }}>
                {commodityImage(r) && <Box component="img" src={commodityImage(r)} alt="" sx={{ width: 64, height: 48, objectFit: 'cover', borderRadius: 1 }} />}
                <Typography sx={{ fontWeight: 600, flex: 1 }}>{r.name}</Typography>
                <PhotoButton label={`Photo for ${r.name}`} onFile={(f) => void run(async () => {
                  const path = await upload(f)
                  check(await supabase.from('commodities').update({ image_path: path }).eq('id', r.id))
                  await reloadCommodities()
                })} />
                <FormControlLabel label="Show" control={
                  <Switch checked={r.show_on_website} disabled={busy}
                    onChange={(e) => void changeRow(r.id, { show_on_website: e.target.checked })} />} />
              </Stack>
            </Box>
          ))}
          <Divider />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ p: 2 }}>
            <TextField size="small" label="New commodity name" value={name} onChange={(e) => setName(e.target.value)} />
            <TextField size="small" label="Short code, e.g. SOYA" value={code} onChange={(e) => setCode(e.target.value)} />
            <Button variant="outlined" onClick={() => void addCommodity()} disabled={busy || !name.trim() || !codeValid}>Add commodity</Button>
          </Stack>
        </Paper>
      </section>
    </Stack>
  )
}
