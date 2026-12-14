import { Component, Suspense, type ReactNode } from 'react'
import { Alert, Button, LinearProgress } from '@mui/material'
import { useLocation } from 'react-router-dom'

/** A screen's code can fail to download: weak signal, or a new release replaced the file. */
class LoadBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <Alert severity="error" action={<Button color="inherit" onClick={() => window.location.reload()}>Reload</Button>}>
        This screen could not be loaded. Check your connection and reload.
      </Alert>
    )
  }
}

export function LazyPage({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <LoadBoundary key={pathname}>
      <Suspense fallback={<LinearProgress />}>{children}</Suspense>
    </LoadBoundary>
  )
}
