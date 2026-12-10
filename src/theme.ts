import { createTheme } from '@mui/material/styles'
import '@fontsource/figtree/400.css'
import '@fontsource/figtree/600.css'
import '@fontsource/playfair-display/600.css'
import '@fontsource/playfair-display/700.css'

// Brand tokens. Green follows the "Luba Trading" marketing; change here once
// the client confirms the final brand.
export const brand = {
  leaf: '#2E9E6E',     // primary actions
  field: '#14513A',    // headings, text on light
  maize: '#E3A72F',    // single warm accent: prices
  soil: '#6B5843',     // secondary text
  paper: '#FBFBF8',    // page background
  line: '#E4E2DA',
}

const display = '"Playfair Display", Georgia, serif'
const body = 'Figtree, "Segoe UI", Roboto, sans-serif'

export const theme = createTheme({
  palette: {
    primary: { main: brand.leaf, contrastText: '#fff' },
    secondary: { main: brand.maize },
    text: { primary: '#1D2A23', secondary: brand.soil },
    background: { default: brand.paper, paper: '#FFFFFF' },
    divider: brand.line,
  },
  shape: { borderRadius: 10 },
  typography: {
    fontFamily: body,
    h1: { fontFamily: display, fontWeight: 700, fontSize: '2rem', color: brand.field },
    h2: { fontFamily: display, fontWeight: 700, fontSize: '1.6rem', color: brand.field },
    h3: { fontFamily: display, fontWeight: 600, fontSize: '1.3rem', color: brand.field },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  components: {
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiPaper: { defaultProps: { elevation: 0 }, styleOverrides: { root: { border: `1px solid ${brand.line}` } } },
    MuiAppBar: { styleOverrides: { root: { border: 'none' } } },
  },
})
