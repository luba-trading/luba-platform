import { useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import MenuIcon from '@mui/icons-material/Menu'
import { Box, Button, Container, Divider, Drawer, IconButton, Stack, Typography, useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'

/** The public site's colours, shared by the landing page and the contact page. */
export const green = '#123D2D'
export const greenMid = '#246447'
export const cream = '#F7F6EF'
export const gold = '#D8A43B'

export function SiteHeader() {
  const theme = useTheme()
  const mobile = useMediaQuery(theme.breakpoints.down('md'))
  const [menuOpen, setMenuOpen] = useState(false)
  const links = [
    ['About', '/about'],
    ['How it works', '/how-it-works'],
    ['Commodities', '/commodities'],
    ['Contact', '/contact'],
  ]
  const nav = (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 2.5, md: 3 }} sx={{ alignItems: { xs: 'stretch', md: 'center' } }}>
      {links.map(([label, href]) => (
        <Typography key={href} component={RouterLink} to={href} onClick={() => setMenuOpen(false)}
          sx={{ color: green, textDecoration: 'none', fontWeight: 600, fontSize: '.93rem', '&:hover': { color: greenMid } }}>
          {label}
        </Typography>
      ))}
      <Button component={RouterLink} to="/sign-in" variant="outlined" color="inherit" sx={{ borderColor: '#B9C9BE', color: green }}>
        Login
      </Button>
      <Button component={RouterLink} to="/register" variant="contained" sx={{ bgcolor: green, '&:hover': { bgcolor: greenMid } }}>
        Start trading
      </Button>
    </Stack>
  )
  return (
    <Box component="header" sx={{ bgcolor: 'rgba(255,255,255,.96)', borderBottom: '1px solid #E8E8DF', position: 'relative', zIndex: 2 }}>
      <Container maxWidth="lg">
        <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', minHeight: 78 }}>
          <Box component={RouterLink} to="/" sx={{ textDecoration: 'none', color: green, display: 'flex', alignItems: 'center', gap: 1 }}>
            <Box sx={{ width: 38, height: 38, borderRadius: '12px 12px 12px 3px', bgcolor: green, color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 20 }}>L</Box>
            <Box>
              <Typography sx={{ fontWeight: 800, letterSpacing: '.13em', lineHeight: 1.1, fontSize: 19 }}>LUBA</Typography>
              <Typography sx={{ color: '#68786D', letterSpacing: '.13em', fontSize: 9, fontWeight: 700 }}>COMMODITY TRADING</Typography>
            </Box>
          </Box>
          {mobile ? (
            <>
              <IconButton aria-label="Open navigation" onClick={() => setMenuOpen(true)}><MenuIcon /></IconButton>
              <Drawer anchor="right" open={menuOpen} onClose={() => setMenuOpen(false)}>
                <Box sx={{ width: 280, p: 3, pt: 6 }}>{nav}</Box>
              </Drawer>
            </>
          ) : nav}
        </Stack>
      </Container>
    </Box>
  )
}

export function SiteFooter() {
  return (
    <Box component="footer" sx={{ bgcolor: '#0B2B20', color: 'rgba(255,255,255,.75)', py: 4 }}>
      <Container maxWidth="lg">
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}
          sx={{ justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' } }}>
          <Box>
            <Typography sx={{ color: '#fff', fontWeight: 800, letterSpacing: '.15em' }}>LUBA</Typography>
            <Typography variant="body2">Connecting agriculture to opportunity.</Typography>
          </Box>
          <Stack direction="row" spacing={2.5} sx={{ flexWrap: 'wrap' }}>
            <Typography component={RouterLink} to="/about" sx={{ color: 'inherit', textDecoration: 'none' }}>About</Typography>
            <Typography component={RouterLink} to="/how-it-works" sx={{ color: 'inherit', textDecoration: 'none' }}>How it works</Typography>
            <Typography component={RouterLink} to="/contact" sx={{ color: 'inherit', textDecoration: 'none' }}>Contact</Typography>
            <Typography component={RouterLink} to="/sign-in" sx={{ color: 'inherit', textDecoration: 'none' }}>Login</Typography>
          </Stack>
        </Stack>
        <Divider sx={{ borderColor: 'rgba(255,255,255,.16)', my: 2.5 }} />
        <Typography variant="caption">© {new Date().getFullYear()} Luba Commodity Trading. All rights reserved.</Typography>
      </Container>
    </Box>
  )
}
