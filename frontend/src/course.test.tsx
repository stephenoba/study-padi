import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { setUser } from './session'
import { fakeApi, renderApp } from './test/app'

const signedIn = {
  'GET /me': [200, { id: 1, email: 'ada@example.com' }] as [number, unknown],
  'GET /courses': [200, []] as [number, unknown],
  'GET /courses/7': [200, { id: 7, code: 'CSC 201', name: 'Data Structures' }] as [number, unknown],
}
const listed = {
  id: 7,
  code: 'CSC 201',
  name: 'Data Structures',
  files_ready: 0,
  files_processing: 0,
  files_failed: 0,
}
const note = (id: number, status = 'ready', error = '') => ({ id, name: `week${id}.pdf`, status, error, progress: 40 })
const file = (name: string) => new File(['%PDF-'], name)
const picker = () => screen.findByLabelText('Add notes')

test('the course list links to the course', async () => {
  fakeApi({
    ...signedIn,
    'GET /courses': [200, [listed]],
    'GET /courses/7/notes': [200, []],
  })
  const app = renderApp('/')
  await app.user.click(await screen.findByRole('link', { name: 'CSC 201' }))
  await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'CSC 201' })).toHaveFocus())
  expect(screen.getByText('Data Structures')).toBeInTheDocument()
  expect(await screen.findByText(/Nothing here yet/)).toBeInTheDocument()
  expect(screen.queryByRole('search')).not.toBeInTheDocument()
})

test('an upload is read in the background and becomes searchable', async () => {
  const calls = fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [[200, []], [200, [note(1, 'processing')]], [200, [note(1)]]],
    'POST /courses/7/notes': [201, note(1, 'processing')],
  })
  const app = renderApp('/courses/7')
  await app.user.upload(await picker(), file('week1.pdf'))
  await screen.findByText('Reading 1 file. This can take a few minutes.')
  expect(screen.getByText('Reading… 40%')).toBeInTheDocument()
  expect(screen.queryByRole('search')).not.toBeInTheDocument()
  await screen.findByRole('search', {}, { timeout: 4000 }) // without reloading
  expect(screen.getByText('1 file ready to search.')).toBeInTheDocument()
  const sent = calls.find((call) => call.key === 'POST /courses/7/notes')
  expect(sent?.csrf).toBe('test-token')
  expect((sent?.body as { file: File }).file.name).toBe('week1.pdf')
})

const posts = (calls: ReturnType<typeof fakeApi>) =>
  calls
    .filter((call) => call.key.startsWith('POST'))
    .map((call) => (call.body as { file: File }).file.name)
const problems = async () =>
  within(await screen.findByRole('alert'))
    .getAllByRole('listitem')
    .map((item) => item.textContent)

test('one bad file does not stop the others, and files added meanwhile wait their turn', async () => {
  const slow = Promise.withResolvers<[number, unknown]>()
  const calls = fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [200, [note(3)]],
    'POST /courses/7/notes': [slow.promise, [201, note(3)]],
  })
  const app = renderApp('/courses/7')
  const large = file('large.pdf')
  Object.defineProperty(large, 'size', { value: 50 * 1024 * 1024 + 1 })
  await app.user.upload(await picker(), [file('old.pdf'), large, file('week3.pdf')])
  await screen.findByText('Uploading old.pdf (2 more to go)…')
  // Dropped next to the input, not on it.
  const wouldOpenFile = fireEvent.drop(screen.getByText(/You can also drop files here/), {
    dataTransfer: { files: [file('dropped.pdf')] },
  })
  expect(wouldOpenFile).toBe(false)
  await screen.findByText('Uploading old.pdf (3 more to go)…')
  slow.resolve([409, { detail: 'This file is already in the course.' }])
  await waitFor(() => expect(posts(calls)).toEqual(['old.pdf', 'week3.pdf', 'dropped.pdf']))
  await waitFor(() => expect(screen.queryByText(/^Uploading/)).not.toBeInTheDocument())
  expect(await problems()).toEqual([
    'old.pdf: This file is already in the course.',
    'large.pdf: This file is too large. The limit is 50 MB.',
  ])
  // The same file can be chosen again, and old problems make way.
  expect(await picker()).toHaveProperty('files.length', 0)
  await app.user.upload(await picker(), file('old.pdf'))
  await waitFor(() => expect(posts(calls)).toHaveLength(4))
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
})

test('uploads carry on while the student is on another page, and still report problems', async () => {
  const slow = Promise.withResolvers<[number, unknown]>()
  const calls = fakeApi({
    ...signedIn,
    'GET /courses': [200, [listed]],
    'GET /courses/7/notes': [200, []],
    'POST /courses/7/notes': [slow.promise, [400, { detail: 'Upload a PDF.' }]],
  })
  const app = renderApp('/courses/7')
  await app.user.upload(await picker(), [file('a.pdf'), file('b.pdf')])
  await app.user.click(screen.getByRole('link', { name: 'All courses' }))
  const link = await screen.findByRole('link', { name: 'CSC 201' })
  const closing = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(closing)
  expect(closing.defaultPrevented).toBe(true)
  await app.user.click(link)
  await screen.findByText('Uploading a.pdf (1 more to go)…')
  const [first] = app.client.getMutationCache().findAll({ mutationKey: ['upload'] })
  expect(first?.options.gcTime).toBe(Infinity) // or problems would vanish after five minutes
  await app.user.click(screen.getByRole('link', { name: 'All courses' }))
  slow.resolve([400, { detail: 'Upload a PDF.' }])
  await waitFor(() => expect(posts(calls)).toEqual(['a.pdf', 'b.pdf']))
  await app.user.click(await screen.findByRole('link', { name: 'CSC 201' }))
  expect(await problems()).toEqual(['a.pdf, b.pdf: Upload a PDF.'])
  const later = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(later)
  expect(later.defaultPrevented).toBe(false)
})

test('files added during an upload keep earlier problems, and other courses wait', async () => {
  const slow = Promise.withResolvers<[number, unknown]>()
  fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [200, []],
    'GET /courses/8': [200, { id: 8, code: 'BIO 101', name: 'Cells' }],
    'GET /courses/8/notes': [200, []],
    'POST /courses/7/notes': [[400, { detail: 'Upload a PDF.' }], slow.promise],
    'POST /courses/8/notes': [201, note(1)],
  })
  const app = renderApp('/courses/7')
  await app.user.upload(await picker(), [file('a.pdf'), file('b.pdf')])
  await screen.findByText('Uploading b.pdf…')
  await app.user.upload(await picker(), file('c.pdf'))
  await screen.findByText('Uploading b.pdf (1 more to go)…')
  expect(await problems()).toEqual(['a.pdf: Upload a PDF.'])
  await act(() => app.router.navigate('/courses/8'))
  await screen.findByRole('heading', { name: 'BIO 101' })
  await app.user.upload(await picker(), file('small.pdf'))
  await screen.findByText('Waiting to upload small.pdf…')
  slow.resolve([201, note(1)])
  await waitFor(() => expect(screen.queryByText(/small\.pdf/)).not.toBeInTheDocument())
})

test('a file that works on the second try loses its old problem at once', async () => {
  const slow = Promise.withResolvers<[number, unknown]>()
  fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [200, []],
    'POST /courses/7/notes': [[500], slow.promise, [201, note(1)]],
  })
  const app = renderApp('/courses/7')
  await app.user.upload(await picker(), [file('a.pdf'), file('b.pdf')])
  await screen.findByRole('alert')
  await app.user.upload(await picker(), file('a.pdf'))
  await screen.findByText('Uploading b.pdf (1 more to go)…')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  slow.resolve([201, note(2)])
  await waitFor(() => expect(screen.queryByText(/^Uploading/)).not.toBeInTheDocument())
})

test('a folder is explained', async () => {
  const calls = fakeApi({ ...signedIn, 'GET /courses/7/notes': [200, []] })
  renderApp('/courses/7')
  const folder = file('week 1')
  folder.slice = () => ({ arrayBuffer: () => Promise.reject(new Error('NotFoundError')) }) as Blob
  fireEvent.drop(await picker(), { dataTransfer: { files: [folder] } })
  expect(await problems()).toEqual([
    "week 1: This can't be opened. If it's a folder, add the files inside it.",
  ])
  expect(posts(calls)).toEqual([])
})

test('a rate limit stops the rest and says how long to wait', async () => {
  const calls = fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [200, []],
    'POST /courses/7/notes': [429, { detail: 'Too many requests.' }, { 'Retry-After': '2400' }],
  })
  const app = renderApp('/courses/7')
  await app.user.upload(await picker(), [file('a.pdf'), file('b.pdf')])
  expect(await problems()).toEqual([
    'a.pdf, b.pdf: Too many attempts. Wait 40 minutes and try again.',
  ])
  expect(posts(calls)).toEqual(['a.pdf'])
})

test.each([
  ['the same student', 1, true],
  ['someone else', 2, false],
])('after a session ends mid-upload, %s signing in', async (_, id, sees) => {
  const next = { id, email: `user${id}@example.com` }
  const calls = fakeApi({
    ...signedIn,
    'GET /me': [signedIn['GET /me'], [401]],
    'GET /courses': [200, []],
    'GET /courses/7/notes': [200, []],
    'POST /courses/7/notes': [401, { detail: 'Unauthorized' }],
    'POST /login': [200, next],
  })
  const app = renderApp('/courses/7')
  await app.user.upload(await picker(), [file('a.pdf'), file('b.pdf')])
  await screen.findByRole('heading', { name: 'Sign in' })
  expect(posts(calls)).toEqual(['a.pdf'])
  await app.user.type(screen.getByLabelText('Email'), next.email)
  await app.user.type(screen.getByLabelText('Password'), 'a long password')
  await app.user.click(screen.getByRole('button', { name: 'Sign in' }))
  await screen.findByText(next.email)
  if (sees) {
    expect(await problems()).toEqual(['a.pdf, b.pdf: You were signed out before this was uploaded.'])
  } else {
    await act(() => app.router.navigate('/courses/7'))
    await picker()
    expect(screen.queryByText(/a\.pdf/)).not.toBeInTheDocument()
    expect(app.client.getMutationCache().findAll({ mutationKey: ['upload'] })).toEqual([])
  }
})

test('a file uploaded before the list arrives is not missed', async () => {
  const slowList = Promise.withResolvers<[number, unknown]>()
  fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [slowList.promise, [200, [note(1)]]],
    'POST /courses/7/notes': [201, note(1)],
  })
  const app = renderApp('/courses/7')
  await app.user.upload(await picker(), file('week1.pdf'))
  await screen.findByText('1 file ready to search.')
  slowList.resolve([200, []])
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  expect(screen.getByText('1 file ready to search.')).toBeInTheDocument()
})

test('a failure while reading is announced', async () => {
  fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [
      [200, [note(1), note(2, 'processing')]],
      [200, [note(1), note(2, 'failed', 'No text was found.')]],
    ],
  })
  renderApp('/courses/7')
  await screen.findByText(/Reading 1 file\./)
  const status = await screen.findByText("1 file ready to search. 1 file couldn't be read.", {}, { timeout: 4000 })
  expect(status).toHaveAttribute('role', 'status')
})

test('losing the connection while files are read is mentioned', async () => {
  fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [[200, [note(1, 'processing')]], 'offline'],
  })
  renderApp('/courses/7')
  expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent('out of date')
  expect(screen.getByText('week1.pdf')).toBeInTheDocument()
})

test('deleting does not pull the focus away from what the student does next', async () => {
  const slow = Promise.withResolvers<[number]>()
  fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [[200, [note(1), note(2)]], [200, [note(2)]]],
    'DELETE /courses/7/notes/1': slow.promise,
  })
  vi.stubGlobal('confirm', () => true)
  const app = renderApp('/courses/7')
  await app.user.click(await screen.findByRole('button', { name: 'Delete week1.pdf' }))
  await app.user.type(screen.getByRole('searchbox'), 'what is')
  slow.resolve([204])
  await waitFor(() => expect(screen.queryByText('week1.pdf')).not.toBeInTheDocument())
  expect(screen.getByRole('searchbox')).toHaveFocus()
})

test('each course has its own search', async () => {
  fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [200, [note(1)]],
    'GET /courses/7/notes/search?q=x': [200, []],
    'GET /courses/8': [200, { id: 8, code: 'BIO 101', name: 'Cells' }],
    'GET /courses/8/notes': [200, [note(2)]],
  })
  const app = renderApp('/courses/7')
  await app.user.type(await screen.findByRole('searchbox'), 'x{Enter}')
  await screen.findByText('Nothing found.')
  // Already loaded, so no loading message comes between the two pages.
  app.client.setQueryData(['course', 8], { id: 8, code: 'BIO 101', name: 'Cells' })
  app.client.setQueryData(['course', 8, 'notes'], [note(2)])
  await act(() => app.router.navigate('/courses/8'))
  await screen.findByRole('heading', { name: 'BIO 101' })
  expect(await screen.findByRole('searchbox')).toHaveValue('')
})

test('a file that could not be read says why, and can be deleted', async () => {
  const calls = fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [[200, [note(1, 'failed', 'No text was found.')]], [200, []]],
    'DELETE /courses/7/notes/1': [404, { detail: 'Not Found' }], // already deleted in another tab
  })
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  const app = renderApp('/courses/7')
  const button = await screen.findByRole('button', { name: 'Delete week1.pdf' })
  expect(screen.getByText('No text was found.')).toBeInTheDocument()
  await app.user.click(button)
  expect(calls.some((call) => call.key.startsWith('DELETE'))).toBe(false)
  confirm.mockReturnValue(true)
  await app.user.click(button)
  await waitFor(() => expect(button).not.toBeInTheDocument())
  expect(screen.getByRole('heading', { name: 'Notes' })).toHaveFocus()
  expect(calls.find((call) => call.key.startsWith('DELETE'))?.user).toBe('1')
})

const found = { note_id: 1, note_name: 'week1.pdf', location: 'Page 3', text: 'Last in, first out.' }

test('search shows passages with where they came from', async () => {
  const key = 'GET /courses/7/notes/search?q=what+is+a+stack%3F'
  const calls = fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [200, [note(1)]],
    [key]: [[200, [found]], [200, []]],
  })
  const app = renderApp('/courses/7')
  await app.user.type(await screen.findByRole('searchbox'), ' what is a stack? {Enter}')
  await screen.findByText('Last in, first out.')
  expect(screen.getByRole('heading', { name: 'week1.pdf · Page 3' })).toBeInTheDocument()
  await app.user.click(screen.getByRole('button', { name: 'Search' }))
  await screen.findByText('Nothing found.')
  expect(calls.filter((call) => call.key === key)).toHaveLength(2)
})

test('search says when the model is away', async () => {
  const detail = "Search isn't available right now. Try again soon."
  fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [200, [note(1)]],
    'GET /courses/7/notes/search?q=x': [503, { detail }],
  })
  const app = renderApp('/courses/7')
  await app.user.type(await screen.findByRole('searchbox'), 'x{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent(detail)
})

test('passages of a deleted file leave the screen', async () => {
  fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [[200, [note(1), note(2)]], [200, [note(2)]]],
    'GET /courses/7/notes/search?q=x': [[200, [found]], [200, []]],
    'DELETE /courses/7/notes/1': [204],
  })
  vi.stubGlobal('confirm', () => true)
  const app = renderApp('/courses/7')
  await app.user.type(await screen.findByRole('searchbox'), 'x{Enter}')
  await screen.findByText('Last in, first out.')
  await app.user.click(screen.getByRole('button', { name: 'Delete week1.pdf' }))
  await screen.findByText('Nothing found.')
  expect(screen.queryByText('Last in, first out.')).not.toBeInTheDocument()
})

test.each(['/courses/8', '/courses/abc'])('%s is not found', async (path) => {
  fakeApi({ ...signedIn, 'GET /courses/8': [404, { detail: 'Not Found' }] })
  renderApp(path)
  await screen.findByRole('heading', { name: 'Page not found' })
})

test('files still waiting when someone else signs in are never sent', async () => {
  const slow = Promise.withResolvers<[number, unknown]>()
  const calls = fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [200, []],
    'POST /courses/7/notes': slow.promise,
  })
  const app = renderApp('/courses/7')
  await app.user.upload(await picker(), [file('a.pdf'), file('b.pdf')])
  await waitFor(() => expect(posts(calls)).toEqual(['a.pdf']))
  expect(calls.at(-1)?.user).toBe('1')
  act(() => void setUser(app.client, { id: 2, email: 'bob@example.com' }))
  slow.resolve([201, note(1)])
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
  expect(posts(calls)).toEqual(['a.pdf'])
})
