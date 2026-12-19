import { Link as RouterLink } from 'react-router-dom'
import { Box, Button, Container, Stack, Typography } from '@mui/material'
import { SiteFooter, SiteHeader, green, greenMid } from '../components/SiteChrome'

/** What a person sees at a web address that is not a screen. Says so, rather than quietly sending them home. */
export function NotFoundMessage({ signedIn }: { signedIn: boolean }) {
  return (
    <Stack spacing={2} sx={{ alignItems: 'flex-start', py: { xs: 3, md: 6 } }}>
      <Typography component="h1" variant="h2">We can’t find that page</Typography>
      <Typography color="text.secondary" sx={{ maxWidth: 520 }}>
        The address may be mistyped, or the page may have moved. Nothing has been changed on your account.
      </Typography>
      <Stack direction="row" spacing={1}>
        <Button variant="contained" component={RouterLink} to="/">
          {signedIn ? 'Go to Home' : 'Go to the home page'}
        </Button>
        {!signedIn && <Button component={RouterLink} to="/contact">Contact us</Button>}
      </Stack>
    </Stack>
  )
}

/** For a signed-out visitor: the public header and footer around the message. */
export default function NotFoundPublic() {
  return (
    <Box sx={{ bgcolor: '#fff', color: '#203128', minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <SiteHeader />
      <Container maxWidth="md" sx={{ flex: 1, color: green, '& a': { color: greenMid } }}>
        <NotFoundMessage signedIn={false} />
      </Container>
      <SiteFooter />
    </Box>
  )
}
