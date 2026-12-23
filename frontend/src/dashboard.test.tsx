import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'

import { fakeApi, renderApp, setWindow } from './test/app'

const ada = { id: 1, email: 'ada@example.com' }
const course = (id: number, code: string, ready = 0, processing = 0, failed = 0) => ({
  id,
  code,
  name: `All about ${code}`,
  files_ready: ready,
  files_processing: processing,
  files_failed: failed,
})
const signedIn = {
  'GET /me': [200, ada] as [number, unknown],
  'GET /courses': [200, [course(7, 'CSC 201', 3, 1, 1), course(8, 'MTH 101', 1), course(9, 'PHY 1')]] as [
    number,
    unknown,
  ],
  'GET /courses/7': [200, { id: 7, code: 'CSC 201', name: 'Data Structures' }] as [number, unknown],
  'GET /courses/7/notes': [200, []] as [number, unknown],
}
const title = (name: string) => screen.findByRole('heading', { level: 1, name })
const menu = () => screen.getByRole('navigation', { name: 'Main' })
const links = () => within(menu()).getAllByRole('link').map((link) => link.textContent)
const current = () =>
  within(menu())
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent)
const stat = (label: string) => screen.getByText(label).parentElement!.querySelector('dd')
const card = (code: string) => screen.getByRole('heading', { level: 3, name: code }).closest('li')

// The dashboard

test('the dashboard adds up the files and shows the state of each course', async () => {
  fakeApi(signedIn)
  renderApp('/')
  await screen.findByRole('heading', { name: 'CSC 201' })
  expect(stat('Courses')).toHaveTextContent(/^3$/)
  expect(stat('Files ready')).toHaveTextContent(/^4$/)
  expect(stat('Files being read')).toHaveTextContent(/^1$/)
  expect(stat('Files failed')).toHaveTextContent(/^1$/)
  expect(card('CSC 201')).toHaveTextContent("3 files readyReading 1 file1 file couldn't be read")
  expect(card('MTH 101')).toHaveTextContent(/All about MTH 1011 file ready$/)
  expect(card('PHY 1')).toHaveTextContent('No notes yet')
})

test('the numbers follow files while they are read, then stop asking', async () => {
  const calls = fakeApi({
    ...signedIn,
    'GET /courses': [[200, [course(7, 'CSC 201', 0, 1)]], [200, [course(7, 'CSC 201', 1)]]],
  })
  renderApp('/')
  await screen.findByText('Reading 1 file')
  await screen.findByText('1 file ready', {}, { timeout: 4000 })
  await act(() => new Promise((resolve) => setTimeout(resolve, 2300)))
  expect(calls.filter((call) => call.key === 'GET /courses')).toHaveLength(2)
}, 10_000)

test('an upload that ends while the dashboard is open is counted', async () => {
  const slow = Promise.withResolvers<[number, unknown]>()
  fakeApi({
    ...signedIn,
    'GET /courses': [[200, [course(7, 'CSC 201')]], [200, [course(7, 'CSC 201')]], [200, [course(7, 'CSC 201', 1)]]],
    'POST /courses/7/notes': slow.promise,
  })
  const app = renderApp('/courses/7')
  await app.user.upload(await screen.findByLabelText('Add notes'), new File(['%PDF-'], 'a.pdf'))
  await app.user.click(screen.getByRole('link', { name: 'All courses' }))
  await screen.findByText('No notes yet')
  slow.resolve([201, {}])
  await screen.findByText('1 file ready')
})

test('numbers that can no longer be updated say so', async () => {
  fakeApi({ ...signedIn, 'GET /courses': [[200, [course(7, 'CSC 201', 0, 1)]], 'offline'] })
  renderApp('/')
  expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent('out of date')
  expect(card('CSC 201')).toBeInTheDocument()
})

test('a list that belongs to someone who signed in elsewhere is never shown as mine', async () => {
  const bob = { id: 2, email: 'bob@example.com' }
  const bobs = Promise.withResolvers<[number, unknown]>()
  fakeApi({
    ...signedIn,
    // Drawn for Ada. The check after the update meets Bob, and only then does the page learn it.
    'GET /me': [[200, ada], [200, ada], [200, bob], bobs.promise],
    'GET /courses': [[200, [course(7, 'CSC 201', 0, 1)]], [200, [course(9, 'BOB 1')]]],
  })
  const app = renderApp('/')
  await screen.findByText('Reading 1 file')
  await waitFor(() => expect(app.client.isFetching({ queryKey: ['user'] })).toBe(1), { timeout: 4000 })
  expect(screen.getByText(ada.email)).toBeInTheDocument()
  expect(screen.queryByText('BOB 1')).not.toBeInTheDocument()
  bobs.resolve([200, bob])
  await screen.findByRole('heading', { name: 'BOB 1' })
  expect(screen.getByText(bob.email)).toBeInTheDocument()
  expect(screen.queryByText('CSC 201')).not.toBeInTheDocument()
})

test('adding a course after someone else signed in elsewhere shows no mix of the two', async () => {
  const bob = { id: 2, email: 'bob@example.com' }
  const bobs = Promise.withResolvers<[number, unknown]>()
  const calls = fakeApi({
    ...signedIn,
    'GET /me': [[200, ada], [200, ada], [200, bob], bobs.promise],
    'GET /courses': [[200, []], [200, [course(9, 'BOB 1')]]],
    'POST /courses': [201, course(10, 'ADA 2')],
  })
  const app = renderApp('/courses/new')
  await waitFor(() => expect(calls.filter((call) => call.key === 'GET /me')).toHaveLength(2))
  await app.user.type(await screen.findByLabelText('Course code'), 'ADA 2')
  await app.user.type(screen.getByLabelText('Course name'), 'x')
  await app.user.click(screen.getByRole('button', { name: 'Add course' }))
  await waitFor(() => expect(calls.filter((call) => call.key === 'GET /me').length).toBeGreaterThan(3))
  expect(screen.queryByText('BOB 1')).not.toBeInTheDocument()
  bobs.resolve([200, bob])
  await screen.findByRole('heading', { name: 'BOB 1' })
  expect(screen.getByText(bob.email)).toBeInTheDocument()
})

test('changing pages asks again who is signed in, unless that was moments ago', async () => {
  const calls = fakeApi(signedIn)
  const app = renderApp('/courses/7')
  await screen.findByText(/Nothing here yet/)
  await waitFor(() => expect(app.client.isFetching()).toBe(0))
  const checks = () => calls.filter((call) => call.key === 'GET /me').length
  const before = checks()
  // This page loads nothing itself, so only the frame can ask.
  await act(() => app.router.navigate('/courses/new'))
  await title('Add a course')
  expect(checks()).toBe(before)
  await act(() => app.client.invalidateQueries({ queryKey: ['user'], refetchType: 'none' }))
  await act(() => app.router.navigate('/courses/new?again'))
  await waitFor(() => expect(checks()).toBe(before + 1))
})

// The menu

test('a wide window shows the menu, which marks the current page', async () => {
  setWindow('wide')
  fakeApi(signedIn)
  const app = renderApp('/')
  await waitFor(() =>
    expect(links()).toEqual(['Dashboard', 'Add a course', 'CSC 201', 'MTH 101', 'PHY 1']),
  )
  expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument()
  expect(current()).toEqual(['Dashboard'])
  await app.user.click(within(menu()).getByRole('link', { name: 'CSC 201' }))
  await waitFor(async () => expect(await title('CSC 201')).toHaveFocus())
  expect(current()).toEqual(['CSC 201'])
  await app.user.click(within(menu()).getByRole('link', { name: 'Add a course' }))
  expect(await title('Add a course')).toHaveFocus()
  expect(current()).toEqual(['Add a course'])
})

test('the menu stays in place while pages change', async () => {
  setWindow('wide')
  fakeApi(signedIn)
  const app = renderApp('/')
  await title('Dashboard')
  const before = menu()
  await app.user.click(within(before).getByRole('link', { name: 'Add a course' }))
  await title('Add a course')
  expect(menu()).toBe(before) // so it keeps its scroll position
})

test('a narrow window opens the menu from a button, and following a link closes it', async () => {
  fakeApi(signedIn)
  const app = renderApp('/')
  const button = await screen.findByRole('button', { name: 'Menu' })
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  expect(button).toHaveAttribute('aria-expanded', 'false')
  await app.user.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('button', { name: 'Close menu' })).toHaveFocus()
  const dialog = screen.getByRole('dialog', { name: 'Menu' })
  await app.user.click(await within(dialog).findByRole('link', { name: 'CSC 201' }))
  expect(button).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await waitFor(async () => expect(await title('CSC 201')).toHaveFocus())
})

test('making the window wide replaces an open menu with the side menu', async () => {
  fakeApi(signedIn)
  const app = renderApp('/')
  await app.user.click(await screen.findByRole('button', { name: 'Menu' }))
  act(() => setWindow('wide'))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(menu()).toBeInTheDocument()
})

test('Escape slides the menu out instead of making it vanish', async () => {
  fakeApi(signedIn)
  const app = renderApp('/')
  await app.user.click(await screen.findByRole('button', { name: 'Menu' }))
  const dialog = screen.getByRole('dialog')
  expect(fireEvent(dialog, new Event('cancel', { cancelable: true }))).toBe(false)
  // Browsers insist when Escape is pressed again.
  expect(fireEvent(dialog, new Event('cancel', { cancelable: false }))).toBe(true)
})

test('without courses, or if they fail to load, the rest of the menu still works', async () => {
  setWindow('wide')
  fakeApi({ ...signedIn, 'GET /courses': [[200, []], 'offline'] })
  const app = renderApp('/')
  await screen.findByText('Add your first course')
  expect(links()).toEqual(['Dashboard', 'Add a course'])
  expect(within(menu()).queryByText('Your courses')).not.toBeInTheDocument()
  void app.client.resetQueries({ queryKey: ['courses'] })
  await within(menu()).findByText("Your courses can't be listed right now.")
  expect(links()).toEqual(['Dashboard', 'Add a course'])
})

test('a course that does not exist keeps the menu', async () => {
  setWindow('wide')
  fakeApi({ ...signedIn, 'GET /courses/5': [404, { detail: 'Not Found' }] })
  const app = renderApp('/courses/5')
  await title('Page not found')
  expect(current()).toEqual([])
  expect(screen.getAllByRole('main')).toHaveLength(1)
  await app.user.click(screen.getByRole('link', { name: 'Go to your courses' }))
  await title('Dashboard')
})

// The navbar

test('a failed sign out is not repeated on the next page', async () => {
  fakeApi({ ...signedIn, 'POST /logout': 'offline' })
  const app = renderApp('/')
  await app.user.click(await screen.findByRole('button', { name: 'Sign out' }))
  await screen.findByRole('alert')
  await app.user.click(await screen.findByRole('link', { name: 'Add a course' }))
  await title('Add a course')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('a sign out that fails after moving on is still reported', async () => {
  const slow = Promise.withResolvers<'offline'>()
  fakeApi({ ...signedIn, 'POST /logout': slow.promise })
  const app = renderApp('/')
  await app.user.click(await screen.findByRole('button', { name: 'Sign out' }))
  await app.user.click(await screen.findByRole('link', { name: 'Add a course' }))
  await title('Add a course')
  slow.resolve('offline')
  expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach study_padi.")
})
