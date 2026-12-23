import { QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, type InitialEntry, RouterProvider } from 'react-router'
import { vi } from 'vitest'

import { createQueryClient } from '../queryClient'
import { routes } from '../routes'

type Answer = [status: number, body?: unknown, headers?: Record<string, string>] | 'offline'
type Reply = Answer | Promise<Answer>

export const unexpectedRequests: string[] = []

/**
 * Stand in for the API. Each key is "METHOD /path", without /api or /api/auth. A list is played in
 * order and its last reply repeats. A promise holds the reply back until it resolves.
 * A request without a reply fails the test, through the check in setup.ts.
 */
export function fakeApi(replies: Record<string, Reply | Reply[]>) {
  const calls: { key: string; body: unknown; csrf: string | null }[] = []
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
    calls.push({ key, body, csrf: new Headers(init.headers).get('X-CSRFToken') })
    if (key === 'GET /csrf') {
      document.cookie = 'csrftoken=test-token'
      return Response.json({ csrf_token: 'test-token' })
    }
    const queue = queues.get(key)
    const reply = queue && (queue.length > 1 ? queue.shift() : queue[0])
    if (!reply) unexpectedRequests.push(key)
    const answer = (await reply) ?? 'offline'
    if (answer === 'offline') throw new TypeError('Failed to fetch')
    const [status, data, headers] = answer
    return new Response(data === undefined ? null : JSON.stringify(data), { status, headers })
  })
  return calls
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
