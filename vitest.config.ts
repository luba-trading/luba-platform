import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Kept apart from vite.config.ts so the build config stays exactly what ships.
// Every test mocks `src/lib/supabase`, so no test can reach a real project.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    // Form tests render MUI and run nine files in parallel; a slow laptop needs room.
    testTimeout: 20_000,
  },
})
