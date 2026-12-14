import type { ReactNode } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Box, Paper, Stack, Typography } from '@mui/material'
import ArrowForward from '@mui/icons-material/ArrowForward'
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutlineOutlined'
import { brand } from '../theme'

/**
 * Building blocks for role dashboards (admin overview, hub, auditor, farmer, investor),
 * so every role's home looks and behaves the same way.
 */

/** A big number with a small label: the shape every dashboard card shares. */
export function Stat({ label, value, note, accent, action }: {
  label: string; value: string; note?: string; accent?: string; action?: ReactNode
}) {
  return (
    <Paper sx={{ p: 2.5, borderTop: `4px solid ${accent ?? brand.leaf}` }}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="h2" component="p" sx={{ fontSize: { xs: '1.5rem', sm: '1.8rem' }, mt: 0.5 }}>{value}</Typography>
      {note && <Typography variant="body2" color="text.secondary">{note}</Typography>}
      {action}
    </Paper>
  )
}

export type Tone = 'error' | 'warning' | 'info'
const toneColor: Record<Tone, string> = { error: 'error.main', warning: 'warning.main', info: 'info.main' }

export interface AttentionItem { to: string; label: string; count: number; tone: Tone }

/**
 * Work waiting on this person. A `to` starting with `#` scrolls to a section of the same page.
 * Only items with a count show; with none, a calm "caught up"
 * card, so an empty queue reads as good news rather than a blank page.
 */
export function AttentionList({ items, caughtUp = 'Nothing is waiting on you right now.' }: { items: AttentionItem[]; caughtUp?: string }) {
  const waiting = items.filter((i) => i.count > 0)
  if (waiting.length === 0) {
    return (
      <Paper sx={{ p: 3, display: 'flex', gap: 2, alignItems: 'center' }}>
        <CheckCircleOutline color="success" fontSize="large" />
        <Box>
          <Typography sx={{ fontWeight: 600 }}>You’re all caught up</Typography>
          <Typography variant="body2" color="text.secondary">{caughtUp}</Typography>
        </Box>
      </Paper>
    )
  }
  return (
    <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
      {waiting.map((q) => (
        <Paper key={q.label} {...(q.to.startsWith('#') ? { component: 'a', href: q.to } : { component: RouterLink, to: q.to })}
          sx={{
            p: 2, display: 'flex', alignItems: 'center', gap: 2, textDecoration: 'none', color: 'inherit',
            borderLeft: '4px solid', borderLeftColor: toneColor[q.tone],
            '&:hover': { bgcolor: 'action.hover' },
          }}>
          <Typography variant="h2" component="span" sx={{ fontSize: '1.8rem', minWidth: 40, color: toneColor[q.tone] }}>
            {q.count}
          </Typography>
          <Typography sx={{ flex: 1, fontWeight: 600 }}>{q.label}</Typography>
          <ArrowForward fontSize="small" color="action" />
        </Paper>
      ))}
    </Box>
  )
}

/** Two quantities as one bar split in proportion, with a label under each end. */
export function SplitBar({ left, right, leftLabel, rightLabel, ariaLabel }: {
  left: number; right: number; leftLabel: string; rightLabel: string; ariaLabel: string
}) {
  const total = left + right
  return (
    <>
      <Box sx={{ display: 'flex', height: 14, borderRadius: 7, overflow: 'hidden', bgcolor: 'action.hover' }} role="img" aria-label={ariaLabel}>
        <Box sx={{ width: total ? `${(left / total) * 100}%` : 0, bgcolor: brand.leaf }} />
        <Box sx={{ width: total ? `${(right / total) * 100}%` : 0, bgcolor: brand.maize }} />
      </Box>
      <Stack direction="row" sx={{ justifyContent: 'space-between', mt: 0.75 }}>
        <Typography variant="caption" sx={{ color: brand.leaf, fontWeight: 600 }}>{leftLabel}</Typography>
        <Typography variant="caption" sx={{ color: brand.soil, fontWeight: 600 }}>{rightLabel}</Typography>
      </Stack>
    </>
  )
}

const palette = [brand.leaf, brand.maize, brand.field, brand.soil, '#7A9E9F', '#B5651D']

/** Parts of a whole as one coloured bar with a legend. Zero-sized parts are left out. */
export function CompositionBar({ parts, format, ariaLabel }: {
  parts: { label: string; value: number }[]
  format: (value: number) => string
  ariaLabel: string
}) {
  const shown = parts.filter((p) => p.value > 0)
  const total = shown.reduce((n, p) => n + p.value, 0)
  if (total === 0) return null
  return (
    <>
      <Box sx={{ display: 'flex', height: 14, borderRadius: 7, overflow: 'hidden', bgcolor: 'action.hover' }} role="img" aria-label={ariaLabel}>
        {shown.map((p, i) => (
          <Box key={p.label} sx={{ width: `${(p.value / total) * 100}%`, bgcolor: palette[i % palette.length] }} />
        ))}
      </Box>
      <Stack direction="row" useFlexGap sx={{ gap: 2, flexWrap: 'wrap', mt: 1 }}>
        {shown.map((p, i) => (
          <Stack key={p.label} direction="row" sx={{ alignItems: 'center', gap: 0.75 }}>
            <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: palette[i % palette.length] }} />
            <Typography variant="caption" color="text.secondary">{p.label} · {format(p.value)}</Typography>
          </Stack>
        ))}
      </Stack>
    </>
  )
}
