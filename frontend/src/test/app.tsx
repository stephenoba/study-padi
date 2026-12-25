import { QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, type InitialEntry, RouterProvider } from 'react-router'
import { vi } from 'vitest'

import { createQueryClient } from '../queryClient'
import { routes } from '../routes'

type Answer = [status: number, body?: unknown, headers?: Record<string, string>] | 'offline'
type Reply = Answer | Promise<Answer>

/** What pages load on the side. Used when a test sets no reply of its own. */
const QUIET: [RegExp, Answer][] = [
  [/^(POST|GET) \/courses\/\d+\/lessons\/(\d+\/)?estimate$/, [200, { model: 'gemma4:e4b', cost: null }]],
  [/^GET \/courses\/\d+\/lessons$/, [200, []]],
  [
    /^GET \/ai-settings$/,
    [
      200,
      { provider: 'ollama', openai_model: 'gpt-6-luna', ollama_model: 'gemma4:e4b', has_openai_key: false },
    ],
  ],
  [
    /^GET \/ai-settings\/local-models$/,
    [200, ['gemma4:e4b', 'gemma4:e2b'].map((model) => ({ model, status: 'ready', progress: 100, error: '' }))],
  ],
]

export const unexpectedRequests: string[] = []

/**
 * Stand in for the API. Each key is "METHOD /path", without /api or /api/auth. A list is played in
 * order and its last reply repeats. A promise holds the reply back until it resolves.
 * Signing in or out changes the last reply of GET /me, as it would for real, unless that's held back.
 * A request without a reply fails the test, through the check in setup.ts.
 */
export function fakeApi(replies: Record<string, Reply | Reply[]>) {
  const calls: { key: string; body: unknown; csrf: string | null; user: string | null }[] = []
  const queues = new Map(
    Object.entries(replies).map(([key, value]) => [
      key,
      (Array.isArray(value) && typeof value[0] !== 'number' ? [...value] : [value]) as Reply[],
    ]),
  )
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${url.replace(/^\/api(\/auth)?/, '')}`
    const body: unknown =
      init.body instanceof FormData
        ? Object.fromEntries(init.body)
        : init.body
          ? JSON.parse(init.body as string)
          : undefined
    const headers = new Headers(init.headers)
    calls.push({ key, body, csrf: headers.get('X-CSRFToken'), user: headers.get('X-User-Id') })
    if (key === 'GET /csrf') {
      document.cookie = 'csrftoken=test-token'
      return Response.json({ csrf_token: 'test-token' })
    }
    const queue = queues.get(key)
    const reply = queue
      ? queue.length > 1
        ? queue.shift()
        : queue[0]
      : QUIET.find(([pattern]) => pattern.test(key))?.[1]
    if (!reply) unexpectedRequests.push(key)
    const answer = (await reply) ?? 'offline'
    if (answer === 'offline') throw new TypeError('Failed to fetch')
    const [status, data, replyHeaders] = answer
    const session = queues.get('GET /me')
    if (status < 300 && session?.length === 1 && !(session[0] instanceof Promise)) {
      if (['POST /login', 'POST /signup'].includes(key)) session[0] = [200, data]
      if (key === 'POST /logout') session[0] = [401, { detail: 'Unauthorized' }]
    }
    return new Response(data === undefined ? null : JSON.stringify(data), { status, headers: replyHeaders })
  })
  return calls
}

const mediaListeners = new Set<() => void>()

/** Make the window wide enough for the side menu, or not. The menu button is there if not. */
export function setWindow(size: 'wide' | 'narrow') {
  vi.stubGlobal('matchMedia', () => ({
    matches: size === 'wide',
    addEventListener: (_: string, listener: () => void) => mediaListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => mediaListeners.delete(listener),
  }))
  mediaListeners.forEach((listener) => listener())
}

export function renderApp(entry: InitialEntry, appRoutes = routes) {
  const client = createQueryClient()
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retryDelay: 1 } })
  const router = createMemoryRouter(appRoutes, { initialEntries: [entry] })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { client, router, user: userEvent.setup() }
}
