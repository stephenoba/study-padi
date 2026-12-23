import { act, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import {
  chooseProvider,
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
const settings = (provider: string, hasKey: boolean): Reply => [
  200,
  { provider, has_openai_key: hasKey },
]
const signedIn: Record<string, Reply> = { 'GET /me': [200, ada], 'GET /courses': [200, []] }
const builtIn = () => screen.findByRole('radio', { name: 'The built-in model' })
const gpt = () => screen.findByRole('radio', { name: 'GPT' })
const SECRET = 'sk-abcdefghijklmnopqrstuv'

test('the menu leads to the settings, where GPT waits for a key', async () => {
  fakeApi({ ...signedIn, 'GET /ai-settings': settings('ollama', false) })
  const app = renderApp('/')
  await app.user.click(await screen.findByRole('button', { name: 'Menu' }))
  await app.user.click(screen.getByRole('link', { name: 'Settings' }))
  await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toHaveFocus())
  expect(await builtIn()).toBeChecked()
  expect(await gpt()).toBeDisabled()
  expect(await gpt()).toHaveAccessibleDescription(/Add your OpenAI API key/)
  expect(screen.queryByRole('button', { name: 'Remove key' })).not.toBeInTheDocument()
  expect(screen.getByText(/Lessons aren't ready yet/)).toBeInTheDocument()
  const link = screen.getByRole('link', { name: 'Manage your keys at OpenAI (opens a new tab)' })
  expect(link).toHaveAttribute('target', '_blank')
})

test('add a key, then choose GPT', async () => {
  const calls = fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', false),
    'PUT /ai-settings/openai-key': settings('ollama', true),
    'PUT /ai-settings/provider': settings('openai', true),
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
  expect(calls.some((call) => call.key.endsWith('/provider'))).toBe(false) // only when saved
  await app.user.click(screen.getByRole('button', { name: 'Save choice' }))
  await screen.findByText('Choice saved.')
  expect(await gpt()).toBeChecked()
  expect(calls.at(-1)).toMatchObject({ body: { provider: 'openai' }, user: '1' })
  await app.user.click(await builtIn())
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

test('removing the key asks first, and goes back to the built-in model', async () => {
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
  expect(await builtIn()).toBeChecked()
  expect(await gpt()).toBeDisabled()
  expect(screen.getByRole('heading', { name: 'OpenAI API key' })).toHaveFocus()
})

test('a choice that could not be saved says why', async () => {
  fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', true),
    'PUT /ai-settings/provider': [409, { detail: 'Add your OpenAI API key first.' }],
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
  expect(await builtIn()).toBeChecked()
})

test.each<[string, () => Promise<unknown>]>([
  ['GET /courses', () => getCourses(5)],
  ['POST /courses', () => createCourse(5, { code: 'A', name: 'B' })],
  ['POST /courses/7/notes', () => uploadNote(5, 7, new File(['%PDF-'], 'a.pdf'))],
  ['DELETE /courses/7/notes/3', () => deleteNote(5, 7, 3)],
  ['GET /ai-settings', () => getAISettings(5)],
  ['PUT /ai-settings/provider', () => chooseProvider(5, 'openai')],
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
  expect(await builtIn()).toBeChecked()
})

test('choices are saved one at a time, and a pick made meanwhile is kept', async () => {
  const slow = Promise.withResolvers<Reply>()
  const calls = fakeApi({
    ...signedIn,
    'GET /ai-settings': settings('ollama', true),
    'PUT /ai-settings/provider': [slow.promise, settings('ollama', true)] as never,
  })
  const saves = () =>
    calls.filter((call) => call.key.endsWith('/provider')).map((call) => call.body)
  const app = renderApp('/settings')
  await app.user.click(await gpt())
  await app.user.click(screen.getByRole('button', { name: 'Save choice' }))
  await app.user.click(await builtIn())
  await app.user.click(screen.getByRole('button', { name: 'One moment…' }))
  expect(saves()).toEqual([{ provider: 'openai' }])
  slow.resolve(settings('openai', true))
  const button = await screen.findByRole('button', { name: 'Save choice' })
  expect(await builtIn()).toBeChecked()
  expect(screen.queryByText('Choice saved.')).not.toBeInTheDocument() // GPT was, not this
  await app.user.click(button)
  await screen.findByText('Choice saved.')
  expect(saves()).toEqual([{ provider: 'openai' }, { provider: 'ollama' }])
  expect(await builtIn()).toBeChecked()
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
