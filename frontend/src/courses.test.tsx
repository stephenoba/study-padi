import { act, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'

import { fakeApi, renderApp } from './test/app'

const ada = { id: 1, email: 'ada@example.com' }
const noFiles = { files_ready: 0, files_processing: 0, files_failed: 0 }
const csc = { id: 1, code: 'CSC 201', name: 'Data Structures', ...noFiles }
const heading = (name: string) => screen.findByRole('heading', { level: 1, name })

async function add(app: ReturnType<typeof renderApp>, code: string, name: string) {
  await app.user.type(await screen.findByLabelText('Course code'), code)
  await app.user.type(screen.getByLabelText('Course name'), name)
  await app.user.click(screen.getByRole('button', { name: 'Add course' }))
}

test('add a first course and see it listed', async () => {
  const slowList = Promise.withResolvers<[number, unknown]>()
  const calls = fakeApi({
    'GET /me': [200, ada],
    'GET /courses': [[200, []], slowList.promise],
    'POST /courses': [201, csc],
  })
  const app = renderApp('/')
  await screen.findByRole('heading', { name: 'Add your first course' })
  await app.user.click(screen.getByRole('link', { name: 'Add a course' }))
  expect(await heading('Add a course')).toHaveFocus()
  await add(app, 'csc 201', 'Data Structures')
  expect(await heading('Dashboard')).toHaveFocus()
  expect(screen.queryByText('Add your first course')).not.toBeInTheDocument()
  slowList.resolve([200, [csc]])
  const item = await screen.findByRole('listitem')
  expect(within(item).getByRole('heading', { name: 'CSC 201' })).toBeInTheDocument()
  expect(item).toHaveTextContent('Data Structures')
  expect(screen.queryByText('Add your first course')).not.toBeInTheDocument()
  expect(calls.find((call) => call.key === 'POST /courses')?.body).toEqual({
    code: 'csc 201',
    name: 'Data Structures',
  })
})

test('leaving while a course is saving still lists it, and moves nobody', async () => {
  const saving = Promise.withResolvers<[number, unknown]>()
  fakeApi({
    'GET /me': [200, ada],
    'GET /courses': [[200, []], [200, []], [200, [csc]]],
    'POST /courses': saving.promise,
  })
  const app = renderApp('/')
  await app.user.click(await screen.findByRole('link', { name: 'Add a course' }))
  await add(app, 'CSC 201', 'Data Structures')
  await app.user.click(screen.getByRole('link', { name: 'Cancel' }))
  await screen.findByText('Add your first course')
  saving.resolve([201, csc])
  await screen.findByRole('heading', { name: 'CSC 201' })
})

test('a course saved late does not close a newly opened form', async () => {
  const saving = Promise.withResolvers<[number, unknown]>()
  fakeApi({ 'GET /me': [200, ada], 'GET /courses': [200, []], 'POST /courses': saving.promise })
  const app = renderApp('/courses/new')
  await add(app, 'CSC 201', 'Data Structures')
  await app.user.click(screen.getByRole('link', { name: 'Cancel' }))
  await app.user.click(await screen.findByRole('link', { name: 'Add a course' }))
  const code = await screen.findByLabelText('Course code')
  await app.user.type(code, 'MTH')
  saving.resolve([201, csc])
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  expect(code).toBeInTheDocument()
  expect(code).toHaveValue('MTH')
  expect(code).toHaveAttribute('autocomplete', 'off')
})

test('a code that is already used is explained on that field, keeping what was typed', async () => {
  const detail = 'You already have a course with this code.'
  fakeApi({ 'GET /me': [200, ada], 'GET /courses': [200, []], 'POST /courses': [409, { detail }] })
  const app = renderApp('/courses/new')
  await add(app, 'CSC 201', 'Data Structures')
  await screen.findByRole('alert')
  const code = screen.getByLabelText('Course code')
  expect(code).toHaveAccessibleDescription(detail)
  expect(code).toHaveFocus()
  expect(code).toHaveValue('CSC 201')
  expect(screen.getByLabelText('Course name')).toHaveValue('Data Structures')
})

test('if the session ends, adding a course goes through sign in and back', async () => {
  fakeApi({
    'GET /me': [[200, ada], [200, ada], [401]],
    'GET /courses': [200, []],
    'POST /courses': [401, { detail: 'Unauthorized' }],
    'POST /login': [200, ada],
  })
  const app = renderApp('/courses/new')
  await add(app, 'CSC 201', 'Data Structures')
  await heading('Sign in')
  await app.user.type(screen.getByLabelText('Email'), ada.email)
  await app.user.type(screen.getByLabelText('Password'), 'a long password')
  await app.user.click(screen.getByRole('button', { name: 'Sign in' }))
  await heading('Add a course')
})

test('if the session ended, the list goes to sign in', async () => {
  fakeApi({ 'GET /me': [[200, ada], [401]], 'GET /courses': [401, { detail: 'Unauthorized' }] })
  renderApp('/')
  await heading('Sign in')
})

test('a list that fails to load says so and can be retried', async () => {
  fakeApi({
    'GET /me': [200, ada],
    'GET /courses': ['offline', 'offline', 'offline', [200, [csc]]],
  })
  const app = renderApp('/')
  expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach study_padi.")
  expect(screen.queryByText('Add your first course')).not.toBeInTheDocument()
  await app.user.click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByRole('heading', { name: 'CSC 201' })
})

test('visitors are sent to sign in from the add page', async () => {
  fakeApi({ 'GET /me': [401] })
  renderApp('/courses/new')
  await heading('Sign in')
})
