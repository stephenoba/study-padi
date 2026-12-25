import { useQuery } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'

import { ApiError } from './api'
import { RequireUser } from './guards'
import { createQueryClient } from './queryClient'
import { routes } from './routes'
import { setUser, useSession } from './session'

import { fakeApi, renderApp } from './test/app'

const ada = { id: 1, email: 'ada@example.com' }
const bob = { id: 2, email: 'bob@example.com' }
const visitor: [number, unknown] = [401, { detail: 'Unauthorized' }]
const heading = (name: string) => screen.findByRole('heading', { level: 1, name })

const noCourses: Record<string, [number, unknown]> = { 'GET /courses': [200, []] }

type App = ReturnType<typeof renderApp>

async function fill(app: App, button: string, email = ada.email, password = 'a long password') {
  await app.user.type(await screen.findByLabelText('Email'), email)
  await app.user.type(screen.getByLabelText('Password'), password)
  await app.user.click(screen.getByRole('button', { name: button }))
}

// Signing in

test('a visitor is sent to sign in, then back to the page they wanted', async () => {
  const calls = fakeApi({ ...noCourses, 'GET /me': visitor, 'POST /login': [200, ada] })
  const app = renderApp('/?view=due')
  await heading('Sign in')
  await fill(app, 'Sign in')
  await heading('Dashboard')
  expect(app.router.state.location.search).toBe('?view=due')
  expect(calls.find((call) => call.key === 'POST /login')).toEqual({
    key: 'POST /login',
    body: { email: ada.email, password: 'a long password' },
    csrf: 'test-token',
    user: null,
  })
})

test('the page they wanted survives a trip through every signed-out page', async () => {
  fakeApi({ ...noCourses, 'GET /me': visitor, 'POST /password-reset': [202, {}], 'POST /signup': [201, ada] })
  const app = renderApp('/?view=due')
  const follow = async (link: string, title: string) => {
    await app.user.click(await screen.findByRole('link', { name: link }))
    await heading(title)
  }
  await follow('Create an account', 'Create your account')
  await follow('Sign in', 'Sign in')
  await follow('Forgot your password?', 'Reset your password')
  await follow('Back to sign in', 'Sign in')
  await follow('Forgot your password?', 'Reset your password')
  await app.user.type(screen.getByLabelText('Email'), ada.email)
  await app.user.click(screen.getByRole('button', { name: 'Send link' }))
  await follow('Back to sign in', 'Sign in')
  await follow('Create an account', 'Create your account')
  await fill(app, 'Create account')
  await heading('Dashboard')
  expect(app.router.state.location.search).toBe('?view=due')
})

test.each([
  ['the same person', ada, '?course=1'],
  ['someone else', bob, ''],
])('after signing out, %s signing in lands on "%s"', async (_, next, search) => {
  fakeApi({ ...noCourses, 'GET /me': [200, ada], 'POST /logout': [204], 'POST /login': [200, next] })
  const app = renderApp('/?course=1')
  await app.user.click(await screen.findByRole('button', { name: 'Sign out' }))
  await fill(app, 'Sign in', next.email)
  await screen.findByText(next.email)
  expect(app.router.state.location.search).toBe(search)
})

test('someone signed in skips the sign-in page', async () => {
  fakeApi({ ...noCourses, 'GET /me': [200, ada] })
  renderApp('/login')
  await heading('Dashboard')
  expect(screen.getByText(ada.email)).toBeInTheDocument()
})

test('the CSRF token is read again for each request', async () => {
  document.cookie = 'notcsrftoken=wrong' // comes first, and must not be mistaken for it
  const calls = fakeApi({ ...noCourses,
    'GET /me': visitor,
    'POST /login': [200, ada],
    'POST /logout': [204],
  })
  const app = renderApp('/login')
  await fill(app, 'Sign in')
  document.cookie = 'csrftoken=rotated-by-sign-in'
  await app.user.click(await screen.findByRole('button', { name: 'Sign out' }))
  await heading('Sign in')
  expect(calls.find((call) => call.key === 'POST /logout')?.csrf).toBe('rotated-by-sign-in')
})

test('a late answer from before signing in or out is ignored', async () => {
  const beforeSignIn = Promise.withResolvers<[number, unknown]>()
  const beforeSignOut = Promise.withResolvers<[number, unknown]>()
  fakeApi({ ...noCourses,
    'GET /me': [visitor, beforeSignIn.promise, beforeSignOut.promise],
    'POST /login': [200, ada],
    'POST /logout': [204],
  })
  const app = renderApp('/login')
  await heading('Sign in')
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))

  void app.client.refetchQueries({ queryKey: ['user'] })
  await fill(app, 'Sign in')
  await heading('Dashboard')
  beforeSignIn.resolve(visitor)
  await settle()
  expect(screen.getByText(ada.email)).toBeInTheDocument()

  void app.client.refetchQueries({ queryKey: ['user'] })
  await app.user.click(screen.getByRole('button', { name: 'Sign out' }))
  await heading('Sign in')
  beforeSignOut.resolve([200, ada])
  await settle()
  expect(screen.queryByText(ada.email)).not.toBeInTheDocument()
})

test.each([
  ['in', visitor, ada],
  ['out', [200, ada] as [number, unknown], null],
])('signing %s is not undone by a check already on its way', async (_, before, after) => {
  const late = Promise.withResolvers<[number, unknown]>()
  fakeApi({ ...noCourses, 'GET /me': [before, late.promise] })
  // One component that stays on screen, unlike the real pages, so only setUser can help.
  const Who = () => <p>{useSession().data?.email ?? 'nobody'}</p>
  const app = renderApp('/', [{ path: '/', element: <Who /> }])
  await waitFor(() => expect(app.client.isFetching()).toBe(0))

  void app.client.refetchQueries({ queryKey: ['user'] })
  await act(() => setUser(app.client, after))
  late.resolve(before)
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  expect(screen.getByText(after?.email ?? 'nobody')).toBeInTheDocument()
})

// Failures

test.each<[string, [number, unknown] | 'offline', string]>([
  ['wrong password', [401, { detail: 'Wrong email or password.' }], 'Wrong email or password.'],
  ['rate limit', [429, { detail: 'Too many requests.' }], 'Too many attempts.'],
  ['bad CSRF token', [403, { detail: 'CSRF check Failed' }], 'Reload the page'],
  ['server error', [500, { detail: 'secret stack trace' }], 'Something went wrong on our side.'],
  ['server down', 'offline', "Can't reach study_padi."],
])('sign in explains: %s', async (_, reply, message) => {
  fakeApi({ ...noCourses, 'GET /me': visitor, 'POST /login': reply })
  const app = renderApp('/login')
  await fill(app, 'Sign in')
  expect(await screen.findByRole('alert')).toHaveTextContent(message)
  expect(screen.getByLabelText('Email')).toHaveValue(ada.email)
})

test('a wrong password does not trigger another session check', async () => {
  const calls = fakeApi({ 'GET /me': visitor, 'POST /login': visitor })
  const app = renderApp('/login')
  await fill(app, 'Sign in')
  await screen.findByRole('alert')
  expect(calls.filter((call) => call.key === 'GET /me')).toHaveLength(1)
})

test('signing up with a taken email says so', async () => {
  const detail = 'An account with this email already exists.'
  fakeApi({ ...noCourses, 'GET /me': visitor, 'POST /signup': [409, { detail }] })
  const app = renderApp('/signup')
  await fill(app, 'Create account')
  expect(await screen.findByRole('alert')).toHaveTextContent(detail)
})

test('an error on a field that is not shown stays general', async () => {
  const detail = [{ type: 'extra', loc: ['body', 'data', 'other'], msg: 'Not allowed' }]
  fakeApi({ ...noCourses, 'GET /me': visitor, 'POST /login': [422, { detail }] })
  const app = renderApp('/login')
  await fill(app, 'Sign in')
  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Try again.')
})

test('a crash in a page shows a message instead of a blank page', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const Broken = () => {
    throw new Error('boom')
  }
  renderApp('/', [{ ...routes[0]!, children: [{ path: '/', element: <Broken /> }] } as never])
  await heading('Something broke')
  vi.restoreAllMocks()
})

test('only failures that may pass are tried again', () => {
  const retry = createQueryClient().getDefaultOptions().queries?.retry as (
    failures: number,
    error: Error,
  ) => boolean
  expect(retry(0, new ApiError(404, ''))).toBe(false)
  expect(retry(0, new ApiError(503, ''))).toBe(true)
  expect(retry(0, new ApiError(0, ''))).toBe(true)
  expect(retry(2, new ApiError(503, ''))).toBe(false)
})

test('a field error is shown on its field, which gets focus', async () => {
  const detail = [
    { type: 'value_error', loc: ['body', 'data', 'email'], msg: 'Value error, Use plain letters.' },
  ]
  fakeApi({ ...noCourses, 'GET /me': visitor, 'POST /signup': [422, { detail }] })
  const app = renderApp('/signup')
  await fill(app, 'Create account')
  const email = await screen.findByLabelText('Email')
  await waitFor(() => expect(email).toBeInvalid())
  expect(email).toHaveAccessibleDescription('Use plain letters.')
  expect(email).toHaveFocus()
})

test('a second click while waiting sends nothing more', async () => {
  const slow = Promise.withResolvers<[number]>()
  const calls = fakeApi({ ...noCourses,
    'GET /me': visitor,
    'POST /login': [200, ada],
    'POST /logout': slow.promise,
  })
  const app = renderApp('/login')
  await fill(app, 'Sign in')
  const button = await screen.findByRole('button', { name: 'Sign out' })
  await app.user.click(button)
  await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'))
  await app.user.click(button)
  slow.resolve([204])
  await heading('Sign in')
  expect(calls.filter((call) => call.key === 'POST /logout')).toHaveLength(1)
})

test('a form is sent once however often it is submitted', async () => {
  const slow = Promise.withResolvers<[number, unknown]>()
  const calls = fakeApi({ ...noCourses, 'GET /me': visitor, 'POST /login': slow.promise })
  const app = renderApp('/login')
  await fill(app, 'Sign in')
  const waiting = await screen.findByRole('button', { name: 'One moment…' })
  expect(waiting).toHaveAttribute('aria-disabled', 'true')
  await app.user.click(waiting)
  slow.resolve(visitor)
  await screen.findByRole('alert')
  expect(calls.filter((call) => call.key === 'POST /login')).toHaveLength(1)
})

test.each(['/', '/login'])('%s offers a retry when the server is down', async (path) => {
  fakeApi({ ...noCourses, 'GET /me': ['offline', 'offline', 'offline', [200, ada]] })
  const app = renderApp(path)
  await heading("Can't load study_padi")
  await app.user.click(screen.getByRole('button', { name: 'Try again' }))
  await heading('Dashboard')
})

test('an unknown address says so', async () => {
  fakeApi({})
  renderApp('/nope')
  await heading('Page not found')
})

// Signing out

test("signing out removes the last person's data", async () => {
  const calls = fakeApi({ ...noCourses, 'GET /me': [200, ada], 'POST /logout': [204] })
  const app = renderApp('/')
  await screen.findByText('Add your first course')
  await app.user.click(screen.getByRole('button', { name: 'Sign out' }))
  await heading('Sign in')
  expect(calls.filter((call) => call.key === 'GET /courses')).toHaveLength(1) // not asked again
  expect(app.client.getQueryData(['courses'])).toBeUndefined()
})

test('a page on screen shows nothing of the last user after a switch in another tab', async () => {
  fakeApi({ ...noCourses, 'GET /me': [[200, ada], [200, bob]] })
  let owner = 'ada'
  const Courses = () => {
    const [openedBy] = useState(owner)
    const { data } = useQuery({
      queryKey: ['courses'],
      queryFn: () => Promise.resolve(`courses of ${owner}`),
      staleTime: Infinity,
    })
    return (
      <p>
        {data}, opened by {openedBy}
      </p>
    )
  }
  const app = renderApp('/', [
    { element: <RequireUser />, children: [{ path: '/', element: <Courses /> }] },
  ])
  await screen.findByText('courses of ada, opened by ada')
  owner = 'bob'
  await app.client.refetchQueries({ queryKey: ['user'] })
  await screen.findByText('courses of bob, opened by bob')
  expect(screen.queryByText(/ada/)).not.toBeInTheDocument()
})

test('signing out works if the session already ended', async () => {
  fakeApi({ ...noCourses, 'GET /me': [200, ada], 'POST /logout': visitor })
  const app = renderApp('/')
  await app.user.click(await screen.findByRole('button', { name: 'Sign out' }))
  await heading('Sign in')
})

test('a failed sign out says so and stays signed in', async () => {
  fakeApi({ ...noCourses, 'GET /me': [200, ada], 'POST /logout': 'offline' })
  const app = renderApp('/')
  await app.user.click(await screen.findByRole('button', { name: 'Sign out' }))
  expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach study_padi.")
  expect(screen.getByText(ada.email)).toBeInTheDocument()
})

// Password reset

test('asking for a reset link never says whether the account exists', async () => {
  const calls = fakeApi({ 'POST /password-reset': [202, { detail: 'ok' }] })
  const app = renderApp('/forgot-password')
  await app.user.type(screen.getByLabelText('Email'), ada.email)
  await app.user.click(screen.getByRole('button', { name: 'Send link' }))
  await heading('Check your email')
  expect(screen.getByText(/If/)).toHaveTextContent(`If ${ada.email} has an account`)
  expect(calls.at(-1)?.body).toEqual({ email: ada.email })
})

test('the reset link leaves the address bar and still works', async () => {
  // This browser is signed in, and changing the password ends that session.
  const calls = fakeApi({ ...noCourses,
    'GET /me': [[200, ada], visitor],
    'POST /password-reset/confirm': [204],
  })
  const app = renderApp('/')
  await heading('Dashboard')
  await act(() => app.router.navigate('/reset-password#uid=MQ&token=abc-123'))
  await waitFor(() => expect(app.router.state.location.hash).toBe(''))
  await app.user.type(screen.getByLabelText('New password'), 'a brand new one')
  await app.user.click(screen.getByRole('button', { name: 'Save password' }))
  await heading('Password changed')
  expect(calls.find((call) => call.key.includes('confirm'))?.body).toEqual({
    uid: 'MQ',
    token: 'abc-123',
    password: 'a brand new one',
  })
  await app.user.click(screen.getByRole('link', { name: 'Go to sign in' }))
  await heading('Sign in')
})

test('changing the password drops what was loaded, and a check that was on its way', async () => {
  const late = Promise.withResolvers<[number, unknown]>()
  fakeApi({
    'GET /courses': [200, [{ id: 7, code: 'CSC 201', name: 'Data', files_ready: 0, files_processing: 0, files_failed: 0 }]],
    'GET /me': [[200, ada], late.promise, visitor] as never,
    'POST /password-reset/confirm': [204],
  })
  const app = renderApp('/')
  await waitFor(() => expect(app.client.getQueryData(['courses'])).toBeDefined())
  await act(() => app.router.navigate('/reset-password#uid=MQ&token=abc-123'))
  await app.user.type(await screen.findByLabelText('New password'), 'a brand new one')
  act(() => void app.client.refetchQueries({ queryKey: ['user'] }))
  await app.user.click(screen.getByRole('button', { name: 'Save password' }))
  await heading('Password changed')
  late.resolve([200, ada])
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
  expect(app.client.getQueryCache().getAll()).toEqual([])
  await app.user.click(screen.getByRole('link', { name: 'Go to sign in' }))
  await heading('Sign in')
})

test('a second reset link in the same tab starts afresh', async () => {
  const calls = fakeApi({ 'POST /password-reset/confirm': [204] })
  const app = renderApp('/reset-password#uid=MQ&token=first')
  for (const token of ['first', 'second']) {
    await act(() => app.router.navigate(`/reset-password#uid=MQ&token=${token}`))
    await app.user.type(await screen.findByLabelText('New password'), 'a brand new one')
    await app.user.click(screen.getByRole('button', { name: 'Save password' }))
    await heading('Password changed')
    expect(calls.at(-1)?.body).toMatchObject({ token })
  }
})

test('a damaged reset link is explained', async () => {
  const detail = [{ type: 'too_long', loc: ['body', 'data', 'token'], msg: 'Too long' }]
  fakeApi({ 'POST /password-reset/confirm': [422, { detail }] })
  const app = renderApp('/reset-password#uid=MQ&token=abc-123')
  await app.user.type(await screen.findByLabelText('New password'), 'a brand new one')
  await app.user.click(screen.getByRole('button', { name: 'Save password' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('invalid or has expired')
})

test('a rejected reset shows why and keeps the link', async () => {
  const message = 'This password is too common.'
  fakeApi({ 'POST /password-reset/confirm': [400, { detail: message }] })
  const app = renderApp('/reset-password#uid=MQ&token=abc-123')
  await app.user.type(await screen.findByLabelText('New password'), 'password123')
  await app.user.click(screen.getByRole('button', { name: 'Save password' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(message)
  expect(screen.getByLabelText('New password')).toBeInTheDocument()
})

test('an incomplete reset link offers a new one', async () => {
  fakeApi({})
  renderApp('/reset-password#uid=MQ')
  await heading('This link is incomplete')
  expect(screen.getByRole('link', { name: 'Send a new link' })).toBeInTheDocument()
})

// Accessibility

test('the password can be shown and hidden', async () => {
  fakeApi({ ...noCourses, 'GET /me': visitor })
  const app = renderApp('/login')
  const password = await screen.findByLabelText('Password')
  const toggle = screen.getByRole('button', { name: 'Show password' })
  await app.user.click(toggle)
  expect(password).toHaveAttribute('type', 'text')
  await app.user.click(toggle)
  expect(password).toHaveAttribute('type', 'password')
})

test('every page change puts focus on the new heading', async () => {
  fakeApi({ ...noCourses,
    'GET /me': ['offline', 'offline', 'offline', 'offline', 'offline', 'offline', visitor],
    'POST /password-reset': [202, {}],
    'POST /login': [200, ada],
  })
  const app = renderApp('/login')
  expect(await heading("Can't load study_padi")).toHaveFocus()
  await app.user.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(async () => expect(await heading("Can't load study_padi")).toHaveFocus())
  await app.user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await heading('Sign in')).toHaveFocus()
  await app.user.click(screen.getByRole('link', { name: 'Forgot your password?' }))
  expect(await heading('Reset your password')).toHaveFocus()
  await app.user.type(screen.getByLabelText('Email'), ada.email)
  await app.user.click(screen.getByRole('button', { name: 'Send link' }))
  expect(await heading('Check your email')).toHaveFocus()
  await app.user.click(screen.getByRole('link', { name: 'Back to sign in' }))
  await heading('Sign in')
  await fill(app, 'Sign in')
  expect(await heading('Dashboard')).toHaveFocus()
})

test('password managers are told what each field is for', async () => {
  fakeApi({ ...noCourses, 'GET /me': visitor })
  const app = renderApp('/login')
  expect(await screen.findByLabelText('Email')).toHaveAttribute('autocomplete', 'username')
  expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password')
  await app.user.click(screen.getByRole('link', { name: 'Create an account' }))
  await heading('Create your account')
  expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'new-password')
})
