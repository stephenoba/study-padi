import { execFileSync } from 'node:child_process'

/**
 * Clear the rate limits. Call it before each file, because one run of all of them signs up
 * more often than an hour allows.
 */
export function clearRateLimits() {
  const code = 'from django.core.cache import cache; cache.clear()'
  execFileSync(
    'docker',
    ['compose', 'exec', '-T', 'api', 'python', 'manage.py', 'shell', '--no-imports', '-c', code],
    { cwd: '..', stdio: ['ignore', 'ignore', 'inherit'] },
  )
}
