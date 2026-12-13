import type { ReactNode } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Badge, Box, Chip, Stack, Tab, Tabs } from '@mui/material'

export interface NavItem { to: string; label: string }
export interface NavGroup { key: string; label: string; icon: ReactNode; items: NavItem[] }

/**
 * Two-level navigation for a role with many screens: a short row of groups, then the
 * screens inside the group you are in. Fifteen flat tabs become five groups of at most
 * six, which fits a phone without scrolling the top row. Badges on a group add up the
 * work waiting inside it, so nothing hides behind a collapsed group.
 */
export default function GroupedNav({ groups, counts, pathname }: {
  groups: NavGroup[]
  counts: Record<string, number>
  pathname: string
}) {
  const at = (to: string) => pathname === to || pathname.startsWith(`${to}/`)
  const active = groups.find((g) => g.items.some((i) => at(i.to)))
  const current = active?.items.find((i) => at(i.to))?.to ?? false

  return (
    <Box sx={{ mb: 3 }}>
      <Stack direction="row" useFlexGap sx={{ gap: 1, flexWrap: 'wrap', mb: active && active.items.length > 1 ? 1 : 0 }}>
        {groups.map((g) => {
          const waiting = g.items.reduce((n, i) => n + (counts[i.to] ?? 0), 0)
          const selected = g === active
          return (
            <Badge key={g.key} color="error" badgeContent={waiting} max={99}>
              <Chip
                component={RouterLink} to={g.items[0].to} clickable icon={<>{g.icon}</>}
                label={g.label} color={selected ? 'primary' : 'default'}
                variant={selected ? 'filled' : 'outlined'}
                aria-current={selected ? 'page' : undefined}
                sx={{ fontWeight: 600, pl: 0.5 }}
              />
            </Badge>
          )
        })}
      </Stack>
      {active && active.items.length > 1 && (
        <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
          <Tabs value={current} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile>
            {active.items.map((i) => (
              <Tab key={i.to} component={RouterLink} to={i.to} value={i.to}
                label={counts[i.to]
                  ? <Badge color="error" badgeContent={counts[i.to]} sx={{ '& .MuiBadge-badge': { right: -14 } }}>{i.label}</Badge>
                  : i.label} />
            ))}
          </Tabs>
        </Box>
      )}
    </Box>
  )
}
