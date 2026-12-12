import { useEffect, useState } from 'react'
import { Box, Container, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { supabase } from '../lib/supabase'

interface BoardRow {
  code: string
  name: string
  buy_price_per_kg_ugx: number
  sell_price_per_kg_ugx: number
  previous_buy_price_per_kg_ugx: number | null
  published_at: string
}

const ugx = (n: number) => n.toLocaleString('en-UG')
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', {
  timeZone: 'Africa/Kampala', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
})

function Change({ row }: { row?: BoardRow }) {
  if (!row || row.previous_buy_price_per_kg_ugx === null) return <>–</>
  const diff = row.buy_price_per_kg_ugx - row.previous_buy_price_per_kg_ugx
  if (diff === 0) return <Box component="span" aria-label="No change">● 0</Box>
  const up = diff > 0
  return (
    <Box component="span" aria-label={`${up ? 'Up' : 'Down'} ${ugx(Math.abs(diff))}`}
      sx={{ color: up ? '#5BE37D' : '#FF7B72', whiteSpace: 'nowrap' }}>
      {up ? '▲ +' : '▼ −'}{ugx(Math.abs(diff))}
    </Box>
  )
}

/** Published prices only. A commodity without one says so; nothing is made up. */
export default function PriceBoard({ names }: { names: string[] }) {
  const [rows, setRows] = useState<BoardRow[]>([])

  useEffect(() => {
    let active = true
    const load = async () => {
      const result = await supabase.rpc('public_price_board')
      if (active && result?.data) setRows(result.data as BoardRow[])
    }
    void load()
    return () => { active = false }
  }, [])

  const byName = new Map(rows.map((r) => [r.name.toLowerCase(), r]))
  const listed = new Set(names.map((n) => n.toLowerCase()))
  const all = [...names, ...rows.filter((r) => !listed.has(r.name.toLowerCase())).map((r) => r.name)]
  const latest = rows.map((r) => r.published_at).sort().at(-1)
  const cell = { color: 'inherit', borderColor: 'rgba(255,255,255,.14)', px: { xs: 1, sm: 2 }, py: 1.75, fontSize: { xs: '.85rem', sm: '1.05rem' } }
  const head = { ...cell, color: 'rgba(255,255,255,.6)', py: 1, fontSize: '.75rem' }

  return (
    <Box id="prices" sx={{ bgcolor: '#0B1F2A', color: '#fff', py: { xs: 6, md: 8 } }}>
      <Container maxWidth="md">
        <Typography component="h2" sx={{ fontFamily: '"Playfair Display", Georgia, serif', fontSize: { xs: '2rem', md: '2.7rem' }, fontWeight: 700, mb: 1 }}>
          Market prices
        </Typography>
        <Typography sx={{ color: 'rgba(255,255,255,.7)', mb: 3 }}>
          UGX per kg. {latest ? `Last published ${when(latest)} (Kampala time).` : 'Prices will appear here once published.'}
        </Typography>
        <TableContainer>
          <Table aria-label="Commodity prices">
            <TableHead>
              <TableRow>
                {['Commodity', 'Buy', 'Sell', 'Change'].map((h, i) => (
                  <TableCell key={h} align={i ? 'right' : 'left'} sx={head}>{h}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {all.map((name) => {
                const row = byName.get(name.toLowerCase())
                return (
                  <TableRow key={name}>
                    <TableCell component="th" scope="row" sx={{ ...cell, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase' }}>{name}</TableCell>
                    <TableCell align="right" sx={cell}>{row ? ugx(row.buy_price_per_kg_ugx) : '–'}</TableCell>
                    <TableCell align="right" sx={cell}>{row ? ugx(row.sell_price_per_kg_ugx) : '–'}</TableCell>
                    <TableCell align="right" sx={cell}><Change row={row} /></TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Container>
    </Box>
  )
}
