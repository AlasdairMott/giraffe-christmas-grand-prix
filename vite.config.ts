import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
// @ts-expect-error node's types aren't installed; only execSync is used
import { execSync } from 'node:child_process'

declare const process: { env: Record<string, string | undefined> }

// The commit being built, for the build stamp in the pause menu. Hosts that
// build from GitHub set it in an environment variable (Vercel, Netlify,
// Cloudflare Pages, GitHub Actions); otherwise ask git.
function commit(): string {
  const env = process.env
  const fromHost =
    env.VERCEL_GIT_COMMIT_SHA ?? env.COMMIT_REF ?? env.CF_PAGES_COMMIT_SHA ?? env.GITHUB_SHA
  if (fromHost) return fromHost.slice(0, 7)
  try {
    return String(execSync('git rev-parse --short HEAD')).trim()
  } catch {
    return 'unknown'
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    __BUILD_COMMIT__: JSON.stringify(commit()),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
})
