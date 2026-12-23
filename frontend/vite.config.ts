import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// The same port settings as docker-compose.yml. Inside Docker, API_URL is used instead.
const { API_URL, API_PORT = '8000', WEB_PORT = '5173' } = process.env

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(WEB_PORT),
    strictPort: true,
    // The browser only ever talks to this origin, so the API needs no CORS setup.
    // Host is passed on unchanged, which Django's CSRF check compares with Origin.
    proxy: { '/api': { target: API_URL ?? `http://localhost:${API_PORT}` } },
  },
  test: { environment: 'jsdom', setupFiles: './src/test/setup.ts' },
})
