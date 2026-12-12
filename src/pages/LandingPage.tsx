import { useEffect, useState } from 'react'
import { Link as RouterLink, useLocation } from 'react-router-dom'
import AgricultureOutlined from '@mui/icons-material/AgricultureOutlined'
import ArrowForward from '@mui/icons-material/ArrowForward'
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutlineOutlined'
import MenuIcon from '@mui/icons-material/Menu'
import ShowChartOutlined from '@mui/icons-material/ShowChartOutlined'
import StorefrontOutlined from '@mui/icons-material/StorefrontOutlined'
import {
  Box, Button, Container, Divider, Drawer, Grid, IconButton, Paper, Stack,
  Typography, useMediaQuery,
} from '@mui/material'
import { useTheme } from '@mui/material/styles'
import PriceBoard from './PriceBoard'
import { commodityImage, useSiteContent, websiteImageUrl } from '../lib/siteContent'

const green = '#123D2D'
const greenMid = '#246447'
const cream = '#F7F6EF'
const gold = '#D8A43B'

const audiences = [
  {
    title: 'Farmers & suppliers',
    description: 'Access a structured route to market for your agricultural produce, with options designed around how you want to sell.',
    detail: 'Explore produce sourcing',
    href: '#how-it-works',
    icon: <AgricultureOutlined sx={{ fontSize: 30 }} />,
    image: '/images/farmer-harvest.jpg',
    imageAlt: 'A smiling farmer holding a harvest of beans in a maize field',
    imagePosition: 'center 30%',
  },
  {
    title: 'Investors',
    description: 'Explore opportunities to own physical agricultural commodities, follow market prices and manage your holdings.',
    detail: 'Explore the marketplace',
    href: '/register',
    icon: <ShowChartOutlined sx={{ fontSize: 30 }} />,
    image: '/images/investor-phone.jpg',
    imageAlt: 'A smiling farmer among ripe maize',
    imagePosition: 'center',
  },
  {
    title: 'Bulk buyers',
    description: 'Connect with agricultural supply and discover produce for wholesale and business requirements.',
    detail: 'Make an enquiry',
    href: '/contact',
    icon: <StorefrontOutlined sx={{ fontSize: 30 }} />,
    image: '/images/bulk-beans.jpg',
    imageAlt: 'A scoop of beans over open sacks of produce',
    imagePosition: 'center',
  },
]

function Header() {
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
        Get started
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

function AudienceCard({ item }: { item: typeof audiences[number] }) {
  const action = item.href.startsWith('#')
    ? <Button component="a" href={item.href} endIcon={<ArrowForward />} sx={{ alignSelf: 'flex-start', px: 0 }}>{item.detail}</Button>
    : <Button component={RouterLink} to={item.href} endIcon={<ArrowForward />} sx={{ alignSelf: 'flex-start', px: 0 }}>{item.detail}</Button>
  return (
    <Paper sx={{ height: '100%', overflow: 'hidden', border: '1px solid #E8E8DF', borderRadius: 3, display: 'flex', flexDirection: 'column' }}>
      <Box component="img" src={item.image} alt={item.imageAlt} loading="lazy"
        sx={{ width: '100%', height: 230, objectFit: 'cover', objectPosition: item.imagePosition, display: 'block' }} />
      <Box sx={{ p: 3, display: 'flex', flexDirection: 'column', flex: 1 }}>
        <Box sx={{ color: greenMid, mb: 1 }}>{item.icon}</Box>
        <Typography variant="h5" sx={{ color: green, fontWeight: 700, mb: 1 }}>{item.title}</Typography>
        <Typography color="text.secondary" sx={{ lineHeight: 1.75, mb: 2, flex: 1 }}>{item.description}</Typography>
        {action}
      </Box>
    </Paper>
  )
}

export default function LandingPage() {
  const { pathname } = useLocation()
  const { text, commodities } = useSiteContent()
  const phone = text('contact_phone')
  const email = text('contact_email')
  const whatsapp = text('contact_whatsapp').replace(/\D/g, '')
  const address = text('contact_address')
  const announcement = text('announcement')
  const heroImage = text('hero_image_path') ? websiteImageUrl(text('hero_image_path'))
    : 'https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=2200&q=90'
  useEffect(() => {
    const sectionByPath: Record<string, string> = {
      '/about': 'about',
      '/how-it-works': 'how-it-works',
      '/commodities': 'commodities',
      '/contact': 'contact',
    }
    const section = sectionByPath[pathname]
    if (section) document.getElementById(section)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [pathname])

  return (
    <Box sx={{ bgcolor: '#fff', color: '#203128', overflow: 'hidden' }}>
      <Header />
      {announcement && (
        <Box role="status" sx={{ bgcolor: gold, color: green, textAlign: 'center', fontWeight: 700, py: 1.25, px: 2 }}>{announcement}</Box>
      )}

      <Box sx={{
        position: 'relative', minHeight: { xs: 590, md: 650 }, display: 'flex', alignItems: 'center',
        backgroundImage: `linear-gradient(90deg, rgba(9,35,25,.91) 0%, rgba(9,35,25,.76) 48%, rgba(9,35,25,.2) 100%), url("${heroImage}")`,
        backgroundSize: 'cover', backgroundPosition: 'center',
      }}>
        <Container maxWidth="lg" sx={{ position: 'relative', py: { xs: 9, md: 13 } }}>
          <Box sx={{ maxWidth: 720 }}>
            <Typography sx={{ color: '#E8C77D', fontWeight: 700, letterSpacing: '.18em', textTransform: 'uppercase', fontSize: 12, mb: 2 }}>
              {text('hero_eyebrow')}
            </Typography>
            <Typography component="h1" sx={{ color: '#fff', fontFamily: '"Playfair Display", Georgia, serif', fontWeight: 700, fontSize: { xs: '2.8rem', sm: '3.8rem', md: '4.6rem' }, lineHeight: 1.08, letterSpacing: '-.035em', mb: 2.5 }}>
              {text('hero_title')}
            </Typography>
            <Typography sx={{ color: 'rgba(255,255,255,.86)', fontSize: { xs: '1rem', md: '1.15rem' }, lineHeight: 1.85, maxWidth: 600, mb: 4 }}>
              {text('hero_text')}
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <Button component={RouterLink} to="/register" variant="contained" size="large" endIcon={<ArrowForward />}
                sx={{ px: 3, py: 1.5, bgcolor: gold, color: green, fontWeight: 800, '&:hover': { bgcolor: '#E8B950' } }}>
                Get started with Luba
              </Button>
              <Button component="a" href="#how-it-works" variant="outlined" size="large"
                sx={{ px: 3, py: 1.5, borderColor: 'rgba(255,255,255,.65)', color: '#fff', '&:hover': { borderColor: '#fff', bgcolor: 'rgba(255,255,255,.08)' } }}>
                Discover how it works
              </Button>
            </Stack>
          </Box>
        </Container>
        <Box sx={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 7, bgcolor: gold }} />
      </Box>

      <PriceBoard names={commodities.map((c) => c.name)} />

      <Box sx={{ bgcolor: cream, py: { xs: 7, md: 10 } }}>
        <Container maxWidth="lg" id="about">
          <Box sx={{ maxWidth: 720, mb: 5 }}>
            <Typography sx={{ color: greenMid, fontWeight: 800, letterSpacing: '.14em', textTransform: 'uppercase', fontSize: 11, mb: 1.5 }}>One marketplace. Three communities.</Typography>
            <Typography component="h2" sx={{ color: green, fontFamily: '"Playfair Display", Georgia, serif', fontSize: { xs: '2rem', md: '2.8rem' }, fontWeight: 700, lineHeight: 1.2, mb: 1.5 }}>
              {text('about_title')}
            </Typography>
            <Typography color="text.secondary" sx={{ lineHeight: 1.8 }}>
              {text('about_text')}
            </Typography>
          </Box>
          <Grid container spacing={3}>
            {audiences.map((item) => <Grid key={item.title} size={{ xs: 12, md: 4 }}><AudienceCard item={item} /></Grid>)}
          </Grid>
        </Container>
      </Box>

      <Container maxWidth="lg" sx={{ py: { xs: 7, md: 10 } }} id="how-it-works">
        <Grid container spacing={{ xs: 4, md: 8 }} sx={{ alignItems: 'center' }}>
          <Grid size={{ xs: 12, md: 6 }}>
            <Box component="img" src={text('how_image_path') ? websiteImageUrl(text('how_image_path')) : '/images/farmer-maize.jpg'}
              alt="A smiling farmer in a straw hat beside fresh maize" loading="lazy"
              sx={{ width: '100%', maxWidth: 440, mx: 'auto', display: 'block', aspectRatio: '4 / 5', objectFit: 'cover', objectPosition: 'center top', borderRadius: 4 }} />
          </Grid>
          <Grid size={{ xs: 12, md: 6 }}>
            <Typography sx={{ color: greenMid, fontWeight: 800, letterSpacing: '.14em', textTransform: 'uppercase', fontSize: 11, mb: 1.5 }}>How Luba works</Typography>
            <Typography component="h2" sx={{ color: green, fontFamily: '"Playfair Display", Georgia, serif', fontSize: { xs: '2rem', md: '2.7rem' }, fontWeight: 700, lineHeight: 1.2, mb: 2 }}>
              {text('how_title')}
            </Typography>
            <Typography color="text.secondary" sx={{ lineHeight: 1.8, mb: 3 }}>
              {text('how_text')}
            </Typography>
            {[
              'Source agricultural commodities from farmers and suppliers.',
              'Record and manage produce held through participating storage hubs.',
              'Make commodity information and market opportunities easier to access.',
              'Support buying, selling and eligible physical collection workflows.',
            ].map((line) => (
              <Stack key={line} direction="row" spacing={1.5} sx={{ mb: 1.5, alignItems: 'flex-start' }}>
                <CheckCircleOutline sx={{ color: greenMid, mt: '2px', fontSize: 20 }} />
                <Typography sx={{ lineHeight: 1.65 }}>{line}</Typography>
              </Stack>
            ))}
            <Button component={RouterLink} to="/about" endIcon={<ArrowForward />} sx={{ mt: 2, px: 0 }}>Learn more about Luba</Button>
          </Grid>
        </Grid>
      </Container>

      <Box id="commodities" sx={{ bgcolor: cream, py: { xs: 7, md: 9 } }}>
        <Container maxWidth="lg">
          <Typography component="h2" sx={{ color: green, fontFamily: '"Playfair Display", Georgia, serif', fontSize: { xs: '2rem', md: '2.7rem' }, fontWeight: 700, lineHeight: 1.2, mb: 4 }}>
            Commodities we focus on
          </Typography>
          <Grid container spacing={{ xs: 2, md: 3 }}>
            {commodities.map((c) => (
              <Grid key={c.name} size={{ xs: 6, md: 'grow' }}>
                <Paper sx={{ overflow: 'hidden', borderRadius: 3 }}>
                  <Box component="img" src={commodityImage(c)} alt="" loading="lazy"
                    sx={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover', display: 'block' }} />
                  <Typography component="h3" sx={{ color: green, fontWeight: 700, px: 2, py: 1.5 }}>{c.name}</Typography>
                </Paper>
              </Grid>
            ))}
          </Grid>
        </Container>
      </Box>

      <Box id="contact" sx={{ bgcolor: green, color: '#fff', py: { xs: 7, md: 9 }, scrollMarginTop: 24 }}>
        <Container maxWidth="lg">
          <Grid container spacing={4} sx={{ alignItems: 'center' }}>
            <Grid size={{ xs: 12, md: 8 }}>
              <Typography sx={{ color: '#E8C77D', fontWeight: 800, letterSpacing: '.14em', textTransform: 'uppercase', fontSize: 11, mb: 1.5 }}>Your next step starts here</Typography>
              <Typography component="h2" sx={{ fontFamily: '"Playfair Display", Georgia, serif', fontWeight: 700, fontSize: { xs: '2rem', md: '2.8rem' }, lineHeight: 1.2, mb: 1.5 }}>
                {text('cta_title')}
              </Typography>
              <Typography sx={{ color: 'rgba(255,255,255,.78)', lineHeight: 1.8 }}>
                {text('cta_text')}
              </Typography>
              {(phone || email || whatsapp || address) && (
                <Stack spacing={0.75} sx={{ mt: 3, '& a': { color: '#E8C77D' } }}>
                  {phone && <Typography>Phone: <a href={`tel:${phone.replace(/\s/g, '')}`}>{phone}</a></Typography>}
                  {whatsapp && <Typography>WhatsApp: <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer">{text('contact_whatsapp')}</a></Typography>}
                  {email && <Typography>Email: <a href={`mailto:${email}`}>{email}</a></Typography>}
                  {address && <Typography>{address}</Typography>}
                </Stack>
              )}
            </Grid>
            <Grid size={{ xs: 12, md: 4 }}>
              <Stack spacing={1.5}>
                <Button component={RouterLink} to="/register" variant="contained" size="large"
                  sx={{ bgcolor: gold, color: green, py: 1.5, '&:hover': { bgcolor: '#E8B950' } }}>Create an account</Button>
                <Button component={RouterLink} to="/contact" variant="outlined" size="large"
                  sx={{ borderColor: 'rgba(255,255,255,.55)', color: '#fff', py: 1.5 }}>Talk to Luba</Button>
              </Stack>
            </Grid>
          </Grid>
        </Container>
      </Box>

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
    </Box>
  )
}
