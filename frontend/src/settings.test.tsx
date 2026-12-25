import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import {
  chooseModel,
  createCourse,
  deleteNote,
  deleteOpenAIKey,
  getAISettings,
  getCourses,
  saveOpenAIKey,
  uploadNote,
} from './api'
import { setUser } from './session'
import { fakeApi, renderApp } from './test/app'

const ada = { id: 1, email: 'ada@example.com' }
type Reply = [number, unknown]
const settings = (provider: string, hasKey: boolean, models = {}): Reply => [
  200,
  {
    provider,
    openai_model: 'gpt-6-luna',
    ollama_model: 'gemma4:e4b',
    has_openai_key: hasKey,
    ...models,
  },
]
const signedIn: Record<string, Reply> = { 'GET /me': [200, ada], 'GET /courses': [200, []] }
const local = () => screen.findByRole('radio', { name: 'A local model' })
const gpt = () => screen.findByRole('radio', { name: 'GPT' })
const model = (name: string) => screen.getByRole('radio', { name })
const SECRET = 'sk-abcdefghijklmnopqrstuv'

test('the menu leads to the settings, where GPT waits for a key', async () => {
  fakeApi({ ...signedIn, 'GET /ai-settings': settings('ollama', false) })
  const app = renderApp('/')
  await app.user.click(await screen.findByRole('button', { name: 'Menu' }))
  await app.user.click(screen.getByRole('link', { name: 'Settings' }))
  await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toHaveFocus())
  expect(await local()).toBeChecked()
  expect(await gpt()).toBeDisabled()
  expect(await gpt()).toHaveAccessibleDescription(/Add your OpenAI API key/)
  expect(screen.queryByRole('button', { name: 'Remove key' })).not.toBeInTheDocument()
  expect(screen.getByText(/New lessons use your choice/)).toBeInTheDocument()
  const link = screen.getByRole('link', { name: 'Manage your keys at OpenAI (opens a new tab)' })
  expect(link).toHaveAttribute('target', '_blank')
})

test('add a key, then choose GPT', async () => {
  const calls = fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', false),
    'PUT /ai-settings/openai-key': settings('ollama', true),
    'PUT /ai-settings/model': settings('openai', true),
  })
  const app = renderApp('/settings')
  const field = await screen.findByLabelText('API key')
  expect(field).toHaveAttribute('type', 'password')
  expect(screen.getByRole('button', { name: 'Show API key' })).toBeInTheDocument()
  expect(field).toHaveAttribute('autocomplete', 'off')
  await app.user.type(field, SECRET)
  await app.user.click(screen.getByRole('button', { name: 'Save key' }))
  await screen.findByText('Key saved. You can choose GPT now.')
  expect(screen.getByRole('heading', { name: 'OpenAI API key' })).toHaveFocus()
  expect(screen.getByLabelText('New API key')).toHaveValue('')
  expect(calls.at(-1)).toMatchObject({ body: { key: SECRET }, csrf: 'test-token', user: '1' })

  await app.user.click(await gpt())
  expect(calls.some((call) => call.key.endsWith('/model'))).toBe(false) // only when saved
  await app.user.click(screen.getByRole('button', { name: 'Save choice' }))
  await screen.findByText('Choice saved.')
  expect(await gpt()).toBeChecked()
  expect(calls.findLast((call) => call.key.endsWith('/model'))).toMatchObject({
    body: { model: 'gpt-6-luna' },
    user: '1',
  })
  await app.user.click(await local())
  expect(screen.queryByText('Choice saved.')).not.toBeInTheDocument()
})

test('the key is not kept anywhere after it is saved', async () => {
  fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', false),
    'PUT /ai-settings/openai-key': settings('ollama', true),
  })
  const app = renderApp('/settings')
  await app.user.type(await screen.findByLabelText('API key'), SECRET)
  await app.user.click(screen.getByRole('button', { name: 'Save key' }))
  await screen.findByText(/^Key saved/)
  await waitFor(() => {
    const mutations = app.client.getMutationCache().getAll()
    expect(JSON.stringify(mutations.map((mutation) => mutation.state))).not.toContain(SECRET)
  })
  expect(document.body.innerHTML).not.toContain(SECRET)
})

test('a key OpenAI refuses is explained on its field', async () => {
  const detail = "OpenAI doesn't accept this key."
  fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', false),
    'PUT /ai-settings/openai-key': [400, { detail }],
  })
  const app = renderApp('/settings')
  await app.user.type(await screen.findByLabelText('API key'), SECRET)
  await app.user.click(screen.getByRole('button', { name: 'Save key' }))
  const field = screen.getByLabelText('API key')
  await waitFor(() => expect(field).toHaveAccessibleDescription(detail))
  expect(field).toHaveFocus()
  expect(field).toHaveValue(SECRET)
})

test('if OpenAI is away, that is said without blaming the key', async () => {
  const detail = "OpenAI couldn't check the key, so it wasn't saved. Try again soon."
  fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', false),
    'PUT /ai-settings/openai-key': [503, { detail }],
  })
  const app = renderApp('/settings')
  await app.user.type(await screen.findByLabelText('API key'), SECRET)
  await app.user.click(screen.getByRole('button', { name: 'Save key' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(detail)
  expect(screen.getByLabelText('API key')).toBeValid()
})

test('removing the key asks first, and goes back to the local model', async () => {
  const calls = fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('openai', true),
    'DELETE /ai-settings/openai-key': settings('ollama', false),
  })
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  const app = renderApp('/settings')
  const button = await screen.findByRole('button', { name: 'Remove key' })
  expect(await gpt()).toBeChecked()
  await app.user.click(button)
  expect(calls.some((call) => call.key.startsWith('DELETE'))).toBe(false)
  confirm.mockReturnValue(true)
  await app.user.click(button)
  await screen.findByText('Key removed.')
  expect(await local()).toBeChecked()
  expect(await gpt()).toBeDisabled()
  expect(screen.getByRole('heading', { name: 'OpenAI API key' })).toHaveFocus()
})

test('a choice that could not be saved says why', async () => {
  fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', true),
    'PUT /ai-settings/model': [409, { detail: 'Add your OpenAI API key first.' }],
  })
  const app = renderApp('/settings')
  await app.user.click(await gpt())
  await app.user.click(screen.getByRole('button', { name: 'Save choice' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Add your OpenAI API key first.')
})

test('settings that fail to load can be retried', async () => {
  fakeApi({
    ...signedIn,
    'GET /ai-settings': [[500, {}], [500, {}], [500, {}], settings('ollama', false)] as never,
  })
  const app = renderApp('/settings')
  await app.user.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await local()).toBeChecked()
})

test.each<[string, () => Promise<unknown>]>([
  ['GET /courses', () => getCourses(5)],
  ['POST /courses', () => createCourse(5, { code: 'A', name: 'B' })],
  ['POST /courses/7/notes', () => uploadNote(5, 7, new File(['%PDF-'], 'a.pdf'))],
  ['DELETE /courses/7/notes/3', () => deleteNote(5, 7, 3)],
  ['GET /ai-settings', () => getAISettings(5)],
  ['PUT /ai-settings/model', () => chooseModel(5, 'gpt-6-luna')],
  ['PUT /ai-settings/openai-key', () => saveOpenAIKey(5, SECRET)],
  ['DELETE /ai-settings/openai-key', () => deleteOpenAIKey(5)],
])('%s says who the page was drawn for, and explains a refusal', async (key, call) => {
  const calls = fakeApi({ [key]: [401, { detail: 'Unauthorized' }] })
  await expect(call()).rejects.toThrow('Your session has changed.')
  expect(calls.at(-1)).toMatchObject({ key, user: '5' })
})

const bob = { id: 2, email: 'bob@example.com' }

async function saveSlowly(replies: Reply[] | Promise<Reply>[]) {
  const save = Promise.withResolvers<Reply>()
  const calls = fakeApi({
    ...signedIn,
    'GET /ai-settings': [settings('ollama', false), ...replies] as never,
    'PUT /ai-settings/openai-key': save.promise,
  })
  const app = renderApp('/settings')
  await app.user.type(await screen.findByLabelText('API key'), SECRET)
  await app.user.click(screen.getByRole('button', { name: 'Save key' }))
  await waitFor(() => expect(calls.at(-1)?.key).toBe('PUT /ai-settings/openai-key'))
  return { app, calls, finish: () => save.resolve(settings('ollama', true)) }
}
/** Long enough for a reply that was let through to reach the page. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
const loads = (calls: { key: string }[]) => calls.filter((call) => call.key === 'GET /ai-settings')

test.each(['loading', 'loaded'])(
  'a save that ends after someone else signed in leaves their %s page alone',
  async (state) => {
    const bobs = Promise.withResolvers<Reply>()
    const { app, calls, finish } = await saveSlowly([bobs.promise])
    act(() => void setUser(app.client, bob))
    await waitFor(() => expect(loads(calls)).toHaveLength(2))
    if (state === 'loaded') {
      bobs.resolve(settings('ollama', false))
      await gpt()
    }
    finish()
    await settle()
    bobs.resolve(settings('ollama', false))
    expect(await gpt()).toBeDisabled()
    expect(app.client.getQueryData(['ai-settings'])).toEqual(settings('ollama', false)[1])
  },
)

test('settings asked for before a save do not undo it', async () => {
  const old = Promise.withResolvers<Reply>()
  const { app, calls, finish } = await saveSlowly([old.promise])
  act(() => void app.client.invalidateQueries({ queryKey: ['ai-settings'] }))
  await waitFor(() => expect(loads(calls)).toHaveLength(2))
  finish()
  await screen.findByText(/^Key saved/)
  old.resolve(settings('ollama', false))
  await settle()
  expect(await gpt()).toBeEnabled()
})

test('answers that arrive in the wrong order do not hide a key that was saved', async () => {
  const slow = Promise.withResolvers<Reply>()
  const e2b = { ollama_model: 'gemma4:e2b' }
  fakeApi({
    ...signedIn,
    'GET /ai-settings': [settings('ollama', false), settings('ollama', true, e2b)] as never,
    'PUT /ai-settings/model': slow.promise,
    'PUT /ai-settings/openai-key': settings('ollama', true, e2b),
  })
  const app = renderApp('/settings')
  await local()
  await app.user.click(model('Gemma 4 E2B'))
  await app.user.click(screen.getByRole('button', { name: 'Save choice' }))
  await app.user.type(screen.getByLabelText('API key'), SECRET)
  await app.user.click(screen.getByRole('button', { name: 'Save key' }))
  await screen.findByText(/^Key saved/)
  slow.resolve(settings('ollama', false, e2b)) // made before the key was saved
  await screen.findByText('Choice saved.')
  expect(screen.getByRole('button', { name: 'Remove key' })).toBeInTheDocument()
  expect(await gpt()).toBeEnabled()
})

test('if the settings cannot be loaded again, the last answer is shown', async () => {
  const slow = Promise.withResolvers<Reply>()
  fakeApi({
    ...signedIn,
    'GET /ai-settings': [settings('ollama', false), [500, {}]] as never,
    'PUT /ai-settings/model': slow.promise,
    'PUT /ai-settings/openai-key': settings('ollama', true),
  })
  const app = renderApp('/settings')
  await local()
  await app.user.click(model('Gemma 4 E2B'))
  await app.user.click(screen.getByRole('button', { name: 'Save choice' }))
  await app.user.type(screen.getByLabelText('API key'), SECRET)
  await app.user.click(screen.getByRole('button', { name: 'Save key' }))
  await screen.findByText(/^Key saved/)
  expect(await gpt()).toBeEnabled()
  slow.resolve(settings('ollama', true, { ollama_model: 'gemma4:e2b' }))
  await screen.findByText('Choice saved.')
})

test('a key changed in another tab meanwhile is told, and the page catches up', async () => {
  const detail = "Another change to your key started meanwhile, so this one wasn't saved."
  fakeApi({
    ...signedIn,
    'GET /ai-settings': [settings('ollama', true), settings('ollama', false)] as never,
    'PUT /ai-settings/openai-key': [409, { detail }],
  })
  const app = renderApp('/settings')
  await app.user.type(await screen.findByLabelText('New API key'), SECRET)
  await app.user.click(screen.getByRole('button', { name: 'Replace key' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(detail)
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove key' })).not.toBeInTheDocument())
  expect(screen.getByRole('alert')).toHaveTextContent(detail)
})

test('a save that ends after signing out changes nothing', async () => {
  const { app, finish } = await saveSlowly([])
  await act(() => setUser(app.client, null))
  finish()
  await settle()
  expect(app.client.getQueryData(['ai-settings'])).toBeUndefined()
})

test('a pick that was never saved does not come back with a new key', async () => {
  fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', true),
    'DELETE /ai-settings/openai-key': settings('ollama', false),
    'PUT /ai-settings/openai-key': settings('ollama', true),
  })
  vi.stubGlobal('confirm', () => true)
  const app = renderApp('/settings')
  await app.user.click(await gpt())
  await app.user.click(screen.getByRole('button', { name: 'Remove key' }))
  await screen.findByText('Key removed.')
  await app.user.type(screen.getByLabelText('API key'), SECRET)
  await app.user.click(screen.getByRole('button', { name: 'Save key' }))
  await screen.findByText(/^Key saved/)
  expect(await local()).toBeChecked()
})

test('choices are saved one at a time, and a pick made meanwhile is kept', async () => {
  const slow = Promise.withResolvers<Reply>()
  const calls = fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', true),
    'PUT /ai-settings/model': [slow.promise, settings('ollama', true)] as never,
  })
  const saves = () =>
    calls.filter((call) => call.key.endsWith('/model')).map((call) => call.body)
  const app = renderApp('/settings')
  await app.user.click(await gpt())
  await app.user.click(screen.getByRole('button', { name: 'Save choice' }))
  await app.user.click(await local())
  await app.user.click(screen.getByRole('button', { name: 'One moment…' }))
  expect(saves()).toEqual([{ model: 'gpt-6-luna' }])
  slow.resolve(settings('openai', true))
  const button = await screen.findByRole('button', { name: 'Save choice' })
  expect(await local()).toBeChecked()
  expect(screen.queryByText('Choice saved.')).not.toBeInTheDocument() // GPT was, not this
  await app.user.click(button)
  await screen.findByText('Choice saved.')
  expect(saves()).toEqual([{ model: 'gpt-6-luna' }, { model: 'gemma4:e4b' }])
  expect(await local()).toBeChecked()
})

test('an old problem with removing a key goes away when a new key is saved', async () => {
  fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', true),
    'DELETE /ai-settings/openai-key': [500, {}],
    'PUT /ai-settings/openai-key': settings('ollama', true),
  })
  vi.stubGlobal('confirm', () => true)
  const app = renderApp('/settings')
  await app.user.click(await screen.findByRole('button', { name: 'Remove key' }))
  await screen.findByRole('alert')
  await app.user.type(screen.getByLabelText('New API key'), SECRET)
  await app.user.click(screen.getByRole('button', { name: 'Replace key' }))
  await screen.findByText('Key replaced.')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('each provider has its own models, with what to know about each', async () => {
  fakeApi({ ...signedIn, 'GET /ai-settings': settings('ollama', true) })
  const app = renderApp('/settings')
  await local()
  const names = () =>
    within(screen.getByRole('group', { name: /^Which/ }))
      .getAllByRole('radio')
      .map((radio) => (radio as HTMLInputElement).labels?.[0]?.textContent)
  expect(names()).toEqual(['Gemma 4 E4B', 'Gemma 4 E2B'])
  expect(model('Gemma 4 E4B')).toBeChecked()
  expect(model('Gemma 4 E4B')).toHaveAccessibleDescription(/16 GB of memory/)
  await app.user.click(await gpt())
  expect(names()).toEqual(['GPT-6 Luna', 'GPT-6.1 Terra'])
  expect(model('GPT-6 Luna')).toBeChecked()
  for (const name of names()) {
    const button = screen.getByRole('button', { name: `About ${name}` })
    const tip = document.getElementById(button.getAttribute('interestfor')!)!
    expect(button).toHaveAttribute('popovertarget', tip.id)
    expect(within(tip).getAllByRole('term', { hidden: true }).map((term) => term.textContent)).toEqual([
      'Needs',
      'Strengths',
      'Weaknesses',
    ])
  }
})

test('a model is saved, and the one picked for the other provider is kept', async () => {
  const terra = { openai_model: 'gpt-6.1-terra' }
  const calls = fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', true, terra),
    'PUT /ai-settings/model': settings('ollama', true, { ...terra, ollama_model: 'gemma4:e2b' }),
  })
  const app = renderApp('/settings')
  await local()
  await app.user.click(model('Gemma 4 E2B'))
  await app.user.click(screen.getByRole('button', { name: 'Save choice' }))
  await screen.findByText('Choice saved.')
  expect(calls.findLast((call) => call.key.endsWith('/model'))).toMatchObject({
    body: { model: 'gemma4:e2b' },
    user: '1',
  })
  expect(model('Gemma 4 E2B')).toBeChecked()
  await app.user.click(await gpt())
  expect(model('GPT-6.1 Terra')).toBeChecked()
  expect(screen.queryByText('Choice saved.')).not.toBeInTheDocument()
})

test('a model picked while another is being saved is not lost', async () => {
  const slow = Promise.withResolvers<Reply>()
  fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('openai', true),
    'PUT /ai-settings/model': slow.promise,
  })
  const app = renderApp('/settings')
  await gpt()
  await app.user.click(model('GPT-6.1 Terra'))
  await app.user.click(screen.getByRole('button', { name: 'Save choice' }))
  await app.user.click(model('GPT-6 Luna'))
  slow.resolve(settings('openai', true, { openai_model: 'gpt-6.1-terra' }))
  await screen.findByRole('button', { name: 'Save choice' })
  expect(model('GPT-6 Luna')).toBeChecked()
  expect(screen.queryByText('Choice saved.')).not.toBeInTheDocument()
})

test('adding a key keeps an unsaved local pick, and a save that fails meanwhile is still told', async () => {
  const slow = Promise.withResolvers<Reply>()
  fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', false),
    'PUT /ai-settings/model': slow.promise,
    'PUT /ai-settings/openai-key': settings('ollama', true),
  })
  const app = renderApp('/settings')
  await local()
  await app.user.click(model('Gemma 4 E2B'))
  await app.user.click(screen.getByRole('button', { name: 'Save choice' }))
  await app.user.type(screen.getByLabelText('API key'), SECRET)
  await app.user.click(screen.getByRole('button', { name: 'Save key' }))
  await screen.findByText(/^Key saved/)
  expect(model('Gemma 4 E2B')).toBeChecked()
  slow.resolve([500, {}])
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(model('Gemma 4 E2B')).toBeChecked()
})

test('removing the key after GPT was saved does not say the local model was', async () => {
  fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', true),
    'PUT /ai-settings/model': settings('openai', true),
    'DELETE /ai-settings/openai-key': settings('ollama', false),
  })
  vi.stubGlobal('confirm', () => true)
  const app = renderApp('/settings')
  await app.user.click(await gpt())
  await app.user.click(screen.getByRole('button', { name: 'Save choice' }))
  await screen.findByText('Choice saved.')
  await app.user.click(screen.getByRole('button', { name: 'Remove key' }))
  await screen.findByText('Key removed.')
  expect(await local()).toBeChecked()
  expect(screen.queryByText('Choice saved.')).not.toBeInTheDocument()
})

test('where hints are unknown, an explanation still closes with a click elsewhere', async () => {
  fakeApi({ ...signedIn, 'GET /ai-settings': settings('ollama', false) })
  renderApp('/settings')
  await local()
  const button = screen.getByRole('button', { name: 'About Gemma 4 E4B' })
  const tip = document.getElementById(button.getAttribute('popovertarget')!)!
  tip.popover = 'manual' // what these browsers make of "hint"
  fireEvent(tip, Object.assign(new Event('beforetoggle'), { newState: 'open' }))
  expect(tip.popover).toBe('auto')
})
