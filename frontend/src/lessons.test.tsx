import { act, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { cents } from './models'
import { setUser } from './session'
import { fakeApi, renderApp } from './test/app'

type Answer = [number, unknown?]

const signedIn: Record<string, Answer> = {
  'GET /me': [200, { id: 1, email: 'ada@example.com' }],
  'GET /courses': [200, []],
  'GET /courses/7': [200, { id: 7, code: 'CSC 201', name: 'Data Structures' }],
  'GET /courses/7/notes': [200, [{ id: 1, name: 'week1.pdf', status: 'ready', error: '', progress: 100 }]],
}
const settings = (provider: string) => ({
  provider,
  openai_model: 'gpt-6-luna',
  ollama_model: 'gemma4:e4b',
  has_openai_key: provider === 'openai',
})
const local = (status: string, progress = 0, error = ''): Answer => [
  200,
  [
    { model: 'gemma4:e4b', status, progress, error },
    { model: 'gemma4:e2b', status: 'ready', progress: 100, error: '' },
  ],
]
const summary = (status = 'ready', id = 3) => ({ id, topic: 'Stacks', status })
const unwritten = {
  kind: 'example',
  heading: 'Push and pop',
  model: '',
  written: false,
  paragraphs: [],
  sources: [],
  deleted_sources: false,
}
const written = {
  kind: 'explanation',
  heading: 'Last in, first out',
  model: 'gemma4:e4b',
  written: true,
  paragraphs: [{ text: 'The last item <b>leaves</b> first.', sources: [1, 2] }],
  sources: [
    { number: 1, note_name: 'week1.pdf', location: 'Page 2', text: 'A stack is LIFO.' },
    { number: 2, note_name: 'week1.pdf', location: 'Page 3', text: 'Pop removes.' },
  ],
  deleted_sources: false,
}
const lesson = (status: string, parts: object[] = [], error = '') => ({
  ...summary(status),
  error,
  model: 'gemma4:e4b',
  parts,
})
const page = '/courses/7/lessons/3'
const status = (text: string | RegExp) => screen.findByText(text, {}, { timeout: 4000 })

/** Asking the API every two seconds has stopped. */
async function staysAt(count: () => number) {
  const before = count()
  await new Promise((resolve) => setTimeout(resolve, 2300))
  expect(count()).toBe(before)
}

test('ask for a lesson, and read each part as soon as it is written', async () => {
  const calls = fakeApi({
    ...signedIn,
    'POST /courses/7/lessons': [201, summary('writing')],
    [`GET ${page}`]: [
      [200, lesson('writing')],
      [200, lesson('writing', [written, unwritten])],
      [200, lesson('ready', [written, { ...written, kind: 'example', heading: 'Push and pop' }])],
    ],
  })
  const app = renderApp('/courses/7')
  await app.user.type(await screen.findByLabelText('What do you want to learn?'), '  Stacks ')
  expect(await screen.findByText(/Gemma 4 E4B writes it/)).toBeInTheDocument()
  await app.user.click(screen.getByRole('button', { name: 'Write a lesson' }))
  await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Stacks' })).toHaveFocus())
  const sent = calls.find((call) => call.key === 'POST /courses/7/lessons')
  expect(sent).toMatchObject({ body: { topic: 'Stacks', agreed_model: 'gemma4:e4b' }, csrf: 'test-token', user: '1' })

  await status(/Gemma 4 E4B is reading your notes and planning/)
  await status('Gemma 4 E4B is writing part 2 of 2…')
  expect(screen.getByText('Not written yet.')).toBeInTheDocument()
  // Text from a model is never markup.
  expect(screen.getByText(/The last item <b>leaves<\/b> first/)).toHaveTextContent('[From 1, 2]')
  await waitFor(() => expect(screen.queryByText('Not written yet.')).not.toBeInTheDocument(), { timeout: 4000 })
  expect(screen.getByRole('heading', { name: 'Example Push and pop' })).toBeInTheDocument()
  expect(screen.getByText(/It can be wrong/)).toHaveTextContent('Written by Gemma 4 E4B from your notes.')
  expect(screen.getByRole('status')).toHaveTextContent('The lesson is ready.')
  await staysAt(() => calls.filter((call) => call.key === `GET ${page}`).length)
  expect(screen.getAllByText('[1] week1.pdf · Page 2')).toHaveLength(2)
}, 10_000)

test('the course lists its lessons and how they are doing', async () => {
  const calls = fakeApi({
    ...signedIn,
    'GET /courses/7/lessons': [
      [200, [summary('writing'), summary('not_covered', 4), summary('failed', 5)]],
      [200, [summary('ready'), summary('not_covered', 4), summary('failed', 5)]],
    ],
  })
  renderApp('/courses/7')
  expect(await screen.findByText('Being written…')).toBeInTheDocument()
  await waitFor(() => expect(screen.queryByText('Being written…')).not.toBeInTheDocument(), { timeout: 4000 })
  await staysAt(() => calls.filter((call) => call.key === 'GET /courses/7/lessons').length)
  expect(screen.getByText('Not in your notes')).toBeInTheDocument()
  expect(screen.getByText('Not finished')).toBeInTheDocument()
  expect(screen.getAllByRole('link', { name: 'Stacks' })[0]).toHaveAttribute('href', page)
})

test('without notes to use, no lesson can be asked for', async () => {
  fakeApi({ ...signedIn, 'GET /courses/7/notes': [200, []] })
  renderApp('/courses/7')
  await screen.findByText(/Nothing here yet/)
  expect(screen.queryByRole('heading', { name: 'Lessons' })).not.toBeInTheDocument()
})

test('a missing local model can be downloaded from the course', async () => {
  const calls = fakeApi({
    ...signedIn,
    'GET /ai-settings/local-models': [local('missing'), local('downloading', 40), local('ready', 100)],
    'POST /ai-settings/local-models/download': [202],
  })
  const app = renderApp('/courses/7')
  await app.user.click(await screen.findByRole('button', { name: 'Download Gemma 4 E4B (6.6 GB)' }))
  expect(await screen.findByRole('progressbar', { name: /Downloading Gemma 4 E4B/ })).toHaveValue(40)
  expect(calls.find((call) => call.key.endsWith('/download'))?.body).toEqual({ model: 'gemma4:e4b' })
  // The button is gone, and focus isn't.
  expect(screen.getByText(/^Downloading Gemma 4 E4B/)).toHaveFocus()
  await status('Gemma 4 E4B is downloaded.')
  await staysAt(() => calls.filter((call) => call.key.endsWith('/local-models')).length)
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
})

test('a download that failed says why, and can be started again', async () => {
  fakeApi({
    ...signedIn,
    'GET /ai-settings/local-models': local('failed', 40, "There isn't enough disk space."),
    'POST /ai-settings/local-models/download': [503, { detail: "The local model can't be reached." }],
  })
  const app = renderApp('/settings')
  expect(await screen.findByRole('alert')).toHaveTextContent("There isn't enough disk space.")
  await app.user.click(screen.getByRole('button', { name: 'Try the download again' }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("can't be reached"))
  // The other one is there already.
  await app.user.click(screen.getByRole('radio', { name: 'Gemma 4 E2B' }))
  expect(await screen.findByText('Gemma 4 E2B is downloaded.')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('GPT needs no download', async () => {
  const calls = fakeApi({ ...signedIn, 'GET /ai-settings': [200, settings('openai')] })
  renderApp('/courses/7')
  expect(await screen.findByText(/GPT-6 Luna writes it/)).toBeInTheDocument()
  expect(calls.some((call) => call.key.endsWith('/local-models'))).toBe(false)
})

const estimate = (model = 'gpt-6-luna', dollars = 0.0084): Answer => [
  200,
  { model, cost: { input_tokens: 24_010, output_tokens: 12_000, dollars, max_dollars: dollars * 2.4 } },
]
const posts = (calls: { key: string }[]) =>
  calls.filter((call) => call.key === 'POST /courses/7/lessons' || call.key.endsWith('/retry'))

test('GPT starts only after its cost was agreed to', async () => {
  const calls = fakeApi({
    ...signedIn,
    'GET /ai-settings': [200, settings('openai')],
    'POST /courses/7/lessons/estimate': estimate(),
    'POST /courses/7/lessons': [201, summary('writing')],
    [`GET ${page}`]: [200, lesson('ready', [written])],
  })
  const app = renderApp('/courses/7')
  await app.user.type(await screen.findByLabelText('What do you want to learn?'), ' Stacks {Enter}')
  const name = 'Write this lesson with GPT-6 Luna?'
  const dialog = await screen.findByRole('dialog', { name })
  expect(dialog).toHaveAccessibleDescription(/We estimate less than 1 US cent.*Nothing has been sent/)
  expect(within(dialog).getByText('Stacks')).toBeInTheDocument()
  expect(dialog).toHaveTextContent('Tokens to readAbout 24,100')
  expect(dialog).toHaveTextContent('Tokens to writeAbout 12,000')
  expect(dialog).toHaveTextContent('as long as it can be3 US cents')
  expect(calls.find((call) => call.key.endsWith('/estimate'))).toMatchObject({ body: { topic: 'Stacks' }, user: '1' })

  await app.user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog', { name })).not.toBeInTheDocument()
  expect(screen.getByLabelText('What do you want to learn?')).toHaveValue(' Stacks ')
  expect(posts(calls)).toEqual([])

  await app.user.click(screen.getByRole('button', { name: 'Write a lesson' }))
  await app.user.click(await screen.findByRole('button', { name: 'Agree and write this lesson' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Stacks' })).toBeInTheDocument()
  expect(posts(calls)).toHaveLength(1)
  expect(posts(calls)[0]).toMatchObject({ body: { topic: 'Stacks', agreed_model: 'gpt-6-luna' } })
})

test('a model changed in another tab is refused, and asked about the next time', async () => {
  const calls = fakeApi({
    ...signedIn,
    'POST /courses/7/lessons/estimate': [estimate(), estimate('gpt-6.1-terra', 0.084)],
    'POST /courses/7/lessons': [409, { detail: 'This model costs money.' }],
  })
  const app = renderApp('/courses/7')
  await app.user.type(await screen.findByLabelText('What do you want to learn?'), 'Stacks{Enter}')
  await app.user.click(await screen.findByRole('button', { name: /^Agree/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent('This model costs money.')
  await app.user.click(screen.getByRole('button', { name: 'Write a lesson' }))
  const dialog = await screen.findByRole('dialog', { name: 'Write this lesson with GPT-6.1 Terra?' })
  expect(dialog).toHaveTextContent('We estimate 9 US cents.')
  expect(posts(calls)).toHaveLength(1)
})

test('going on with a lesson asks about the cost of the rest', async () => {
  const calls = fakeApi({
    ...signedIn,
    [`GET ${page}`]: [
      [200, lesson('failed', [written, unwritten], 'It stopped.')],
      [200, lesson('writing', [written, unwritten])],
    ],
    [`GET ${page}/estimate`]: estimate(),
    [`POST ${page}/retry`]: [202],
  })
  const app = renderApp(page)
  await app.user.click(await screen.findByRole('button', { name: 'Try again' }))
  await screen.findByRole('dialog', { name: 'Finish this lesson with GPT-6 Luna?' })
  expect(posts(calls)).toEqual([])
  await app.user.click(screen.getByRole('button', { name: /^Agree/ }))
  expect(await status(/is writing part 2 of 2/)).toHaveFocus()
  expect(posts(calls)[0]).toMatchObject({ body: { agreed_model: 'gpt-6-luna' } })
})

test('an estimate that cannot be made says why, and starts nothing', async () => {
  const calls = fakeApi({
    ...signedIn,
    'POST /courses/7/lessons/estimate': [503, { detail: "Your notes can't be searched right now." }],
  })
  const app = renderApp('/courses/7')
  await app.user.type(await screen.findByLabelText('What do you want to learn?'), 'Stacks{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent("can't be searched")
  expect(posts(calls)).toEqual([])
})

test.each([
  [0.0084, 'less than 1 US cent'],
  [0.01, '1 US cent'],
  [0.0101, '2 US cents'],
  [0.07, '7 US cents'], // 7.000000000000001 cents
  [0.217, '22 US cents'],
])('%s dollars is %s', (dollars, words) => {
  expect(cents(dollars)).toBe(words)
})

test('a lesson that cannot be started says why', async () => {
  fakeApi({
    ...signedIn,
    'POST /courses/7/lessons': [409, { detail: 'Download the model first.' }],
  })
  const app = renderApp('/courses/7')
  await app.user.type(await screen.findByLabelText('What do you want to learn?'), 'Stacks{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent('Download the model first.')
  expect(screen.getByLabelText('What do you want to learn?')).toHaveValue('Stacks')
})

test('a lesson that failed keeps what is written and can go on', async () => {
  fakeApi({
    ...signedIn,
    [`GET ${page}`]: [
      [200, lesson('failed', [written, unwritten], 'Your OpenAI account has no credit left.')],
      [200, lesson('writing', [written, unwritten])],
    ],
    [`POST ${page}/retry`]: [202, summary('writing')],
  })
  const app = renderApp(page)
  expect(await screen.findByRole('alert')).toHaveTextContent('no credit left')
  expect(screen.getByText(/The last item/)).toBeInTheDocument()
  await app.user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await status('Gemma 4 E4B is writing part 2 of 2…')).toHaveFocus()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('what the notes do not cover is said, not made up', async () => {
  fakeApi({
    ...signedIn,
    [`GET ${page}`]: [[200, lesson('not_covered')], [200, lesson('writing')]],
    [`POST ${page}/retry`]: [202],
  })
  const app = renderApp(page)
  expect(await screen.findByText(/don't seem to cover this/)).toBeInTheDocument()
  // The model can be wrong about that.
  await app.user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText(/planning the lesson/)).toHaveFocus()
})

test('a part from a deleted file says so', async () => {
  const gone = { ...written, deleted_sources: true, sources: [], paragraphs: [{ text: 'Old', sources: [] }] }
  fakeApi({
    ...signedIn,
    [`GET ${page}`]: [200, lesson('ready', [gone])],
  })
  renderApp(page)
  expect(await screen.findByText(/came from a file that has been deleted/)).toBeInTheDocument()
  expect(screen.queryByText('Where this comes from')).not.toBeInTheDocument()
})

test('deleting a lesson asks first, and leads back to the course', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  const calls = fakeApi({
    ...signedIn,
    [`GET ${page}`]: [200, lesson('ready', [written])],
    [`DELETE ${page}`]: [404, { detail: 'Not found' }], // already deleted in another tab
    'GET /courses/7/lessons': [[200, [summary('ready')]], 'offline'],
  })
  const app = renderApp('/courses/7')
  await app.user.click(await screen.findByRole('link', { name: 'Stacks' }))
  const button = await screen.findByRole('button', { name: 'Delete lesson' })
  await app.user.click(button)
  expect(calls.some((call) => call.key.startsWith('DELETE'))).toBe(false)
  await app.user.click(button)
  await waitFor(() => expect(app.router.state.location.pathname).toBe('/courses/7'))
  expect(confirm).toHaveBeenCalledTimes(2)
  await screen.findByRole('heading', { name: 'Lessons' })
  expect(screen.queryByRole('link', { name: 'Stacks' })).not.toBeInTheDocument()
})

test('a lesson that is not there, or not a number, keeps the menu', async () => {
  fakeApi({ ...signedIn, [`GET ${page}`]: [404, { detail: 'Not found' }] })
  const app = renderApp(page)
  expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  await act(() => app.router.navigate('/courses/7/lessons/x'))
  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
})

test('losing the connection while it is written keeps the lesson on screen', async () => {
  fakeApi({ ...signedIn, [`GET ${page}`]: [[200, lesson('writing', [written, unwritten])], 'offline'] })
  renderApp(page)
  const part = within((await screen.findByRole('heading', { name: 'Last in, first out' })).closest('section')!)
  expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent('may be out of date')
  expect(part.getByText(/The last item/)).toBeInTheDocument()
})

test('if Ollama is away, the download can be checked again', async () => {
  const away: Answer = [503, { detail: "The local model can't be reached." }]
  const calls = fakeApi({
    ...signedIn,
    'GET /ai-settings/local-models': [away, away, away, away, local('missing')],
  })
  const app = renderApp('/settings')
  const again = await screen.findByRole('button', { name: 'Check again' })
  expect(screen.getByRole('alert')).toHaveTextContent("can't be reached")
  while (calls.filter((call) => call.key.endsWith('/local-models')).length < 4) await app.user.click(again)
  const now = await screen.findByText("Gemma 4 E4B isn't downloaded yet.")
  await waitFor(() => expect(now).toHaveFocus())
  expect(screen.queryByRole('button', { name: 'Check again' })).not.toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('if Ollama goes away later, that can be checked again too', async () => {
  const away: Answer = [503, { detail: "The local model can't be reached." }]
  fakeApi({ ...signedIn, 'GET /ai-settings/local-models': [local('ready', 100), away, away, away, local('ready', 100)] })
  const app = renderApp('/courses/7')
  await screen.findByText(/Gemma 4 E4B writes it/)
  await act(() => app.client.invalidateQueries({ queryKey: ['local-models'] }))
  await app.user.click(await screen.findByRole('button', { name: 'Check again' }))
  await waitFor(() => expect(screen.getByText('Gemma 4 E4B is downloaded.')).toHaveFocus())
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('trying to load a lesson again keeps the focus, even if it fails again', async () => {
  const calls = fakeApi({ ...signedIn, [`GET ${page}`]: [503, { detail: 'Try again soon.' }] })
  const app = renderApp(page)
  await screen.findByRole('alert')
  const asked = calls.filter((call) => call.key === `GET ${page}`).length
  const again = screen.getByRole('button', { name: 'Try again' })
  await app.user.click(again)
  await waitFor(() => expect(calls.filter((call) => call.key === `GET ${page}`).length).toBeGreaterThan(asked))
  await screen.findByRole('alert')
  expect(again).toHaveFocus()
})

test('an old refusal goes away once the model is there', async () => {
  fakeApi({
    ...signedIn,
    'GET /ai-settings/local-models': [local('missing'), local('ready', 100)],
    'POST /ai-settings/local-models/download': [503, { detail: "The local model can't be reached." }],
  })
  const app = renderApp('/settings')
  await app.user.click(await screen.findByRole('button', { name: /^Download Gemma 4 E4B/ }))
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  await act(() => app.client.invalidateQueries({ queryKey: ['local-models'] })) // arrived by another tab
  expect(await screen.findByText('Gemma 4 E4B is downloaded.')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('lessons that fail to load can be asked for again, even without notes', async () => {
  const down: Answer = [500]
  const calls = fakeApi({
    ...signedIn,
    'GET /courses/7/notes': [200, []],
    'GET /courses/7/lessons': [down, down, down, down, [200, [summary()]]],
  })
  const app = renderApp('/courses/7')
  const again = await screen.findByRole('button', { name: 'Try again' })
  while (calls.filter((call) => call.key === 'GET /courses/7/lessons').length < 4) await app.user.click(again)
  expect(await screen.findByRole('link', { name: 'Stacks' })).toBeInTheDocument()
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Lessons' })).toHaveFocus())
})

test('a retry that is refused says why', async () => {
  fakeApi({
    ...signedIn,
    [`GET ${page}`]: [200, lesson('failed', [written, unwritten], 'It stopped.')],
    [`POST ${page}/retry`]: [409, { detail: 'Download the model first.' }],
  })
  const app = renderApp(page)
  await app.user.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Download the model first.')).toBeInTheDocument()
  expect(screen.getByText('It stopped.')).toBeInTheDocument()
})

test('a lesson deleted in another tab is not asked for again', async () => {
  const calls = fakeApi({
    ...signedIn,
    [`GET ${page}`]: [[200, lesson('writing')], [404, { detail: 'Not found' }]],
  })
  renderApp(page)
  await screen.findByText(/planning the lesson/)
  await screen.findByRole('heading', { name: 'Page not found' }, { timeout: 4000 })
  await staysAt(() => calls.filter((call) => call.key === `GET ${page}`).length)
}, 10_000)

test('deleting a lesson does not pull back a student who has left', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const slow = Promise.withResolvers<Answer>()
  fakeApi({ ...signedIn, [`GET ${page}`]: [200, lesson('ready', [written])], [`DELETE ${page}`]: slow.promise })
  const app = renderApp(page)
  await app.user.click(await screen.findByRole('button', { name: 'Delete lesson' }))
  await act(() => app.router.navigate('/settings'))
  await act(() => Promise.resolve(slow.resolve([204])))
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(app.router.state.location.pathname).toBe('/settings')
})

test('what a lesson quoted from a deleted file does not come back', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const slow = Promise.withResolvers<Answer>()
  fakeApi({
    ...signedIn,
    [`GET ${page}`]: [[200, lesson('ready', [written])], slow.promise],
    'DELETE /courses/7/notes/1': [204],
  })
  const app = renderApp(page)
  await screen.findByText('A stack is LIFO.')
  await act(() => app.router.navigate('/courses/7'))
  await app.user.click(await screen.findByRole('button', { name: 'Delete week1.pdf' }))
  await waitFor(() => expect(app.client.getQueryData(['course', 7, 'lessons', 3])).toBeUndefined())
  await act(() => app.router.navigate(page))
  expect(screen.queryByText('A stack is LIFO.')).not.toBeInTheDocument()
  slow.resolve([200, lesson('ready', [{ ...written, sources: [], deleted_sources: true }])])
  expect(await screen.findByText(/a file that has been deleted/)).toBeInTheDocument()
})

test('a lesson leaves the screen when someone else signs in', async () => {
  fakeApi({ ...signedIn, [`GET ${page}`]: [[200, lesson('ready', [written])], [404, { detail: 'Not found' }]] })
  const app = renderApp(page)
  await screen.findByText(/The last item/)
  await act(() => setUser(app.client, { id: 2, email: 'bob@example.com' }))
  expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  expect(screen.queryByText(/The last item/)).not.toBeInTheDocument()
})
