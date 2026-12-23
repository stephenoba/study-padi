import { execFileSync } from 'node:child_process'

/** Clear the rate limits, or a few runs in a row would use up the sign-ups for an hour. */
export default function globalSetup() {
  const code = 'from django.core.cache import cache; cache.clear()'
  execFileSync(
    'docker',
    ['compose', 'exec', '-T', 'api', 'python', 'manage.py', 'shell', '--no-imports', '-c', code],
    { cwd: '..', stdio: ['ignore', 'ignore', 'inherit'] },
  )
}
