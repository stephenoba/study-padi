import { expect, type Page, test } from '@playwright/test'

import { addCourse, checkPage, heading, main, newEmail, signUp } from './helpers.ts'
import { pdf } from './pdf.ts'
import { clearRateLimits } from '../rate-limits.ts'

test.beforeAll(clearRateLimits)

const NOTES = pdf(
  'A stack is last in, first out. The item added last is removed first, like a pile of plates.',
  'Push adds an item to the top of the stack. Pop removes the item at the top and returns it.',
  'Push 4, then push 9. Pop returns 9. The next pop returns 4, and the stack is empty.',
)

async function courseWithNotes(page: Page) {
  await signUp(page, newEmail())
  await addCourse(page, 'CSC 201', 'Data Structures')
  await main(page).getByRole('link', { name: 'CSC 201' }).click()
  await expect(heading(page, 'CSC 201')).toBeVisible()
  await page
    .getByLabel('Add notes')
    .setInputFiles([{ name: 'stacks.pdf', mimeType: 'application/pdf', buffer: NOTES }])
  await expect(page.getByLabel('What do you want to learn?')).toBeVisible({ timeout: 60_000 })
}

/** Answer as the API would, to show a state that takes a model minutes to reach. */
const answer = (page: Page, path: RegExp, body: () => unknown) =>
  page.route(path, (route) => route.fulfill({ json: body() }))

const LESSON = {
  id: 1,
  topic: 'How does a stack work?',
  status: 'failed',
  error: 'Your OpenAI account has no credit left, or reached its spending limit.',
  model: 'gpt-6-luna',
  parts: [
    {
      kind: 'explanation',
      heading: 'Last in, first out',
      model: 'gpt-6-luna',
      written: true,
      paragraphs: [
        { text: 'The item added last is removed first.', sources: [1, 2] },
        { text: `top = items[-1]\n${'W'.repeat(150)}`, sources: [1] },
      ],
      sources: [
        { number: 1, note_name: `${'W'.repeat(120)}.pdf`, location: 'Page 1', text: 'A stack is LIFO.' },
        { number: 2, note_name: 'week 2.pdf', location: 'Page 9', text: 'W'.repeat(300) },
      ],
      deleted_sources: true,
    },
    {
      kind: 'example',
      heading: `java.util.concurrent.${'W'.repeat(80)}`,
      model: '',
      written: false,
      paragraphs: [],
      sources: [],
      deleted_sources: false,
    },
  ],
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`a lesson and a download are accessible and fit the screen in ${colorScheme} mode`, async ({
    page,
  }) => {
    test.slow()
    await page.emulateMedia({ colorScheme })
    let status = 'missing'
    await answer(page, /\/local-models$/, () =>
      ['gemma4:e4b', 'gemma4:e2b'].map((model) => ({ model, status, progress: 40, error: '' })),
    )
    await courseWithNotes(page)
    const download = page.getByRole('button', { name: 'Download Gemma 4 E4B (6.6 GB)' })
    await expect(download).toBeVisible()
    await checkPage(page, 'CSC 201')
    status = 'downloading'
    await page.reload()
    await expect(page.getByRole('progressbar', { name: /Downloading Gemma 4 E4B/ })).toBeVisible()
    await checkPage(page, 'CSC 201')
    await page.screenshot({
      path: `test-results/download-${colorScheme}-${test.info().project.name}.png`,
      fullPage: true,
    })

    await answer(page, /\/api\/.*\/lessons\/1$/, () => LESSON)
    await page.goto(`${new URL(page.url()).pathname}/lessons/1`)
    await page.getByText('Where this comes from').click()
    await expect(page.getByText('A stack is LIFO.')).toBeVisible()
    await checkPage(page, LESSON.topic)
    await page.screenshot({
      path: `test-results/lesson-${colorScheme}-${test.info().project.name}.png`,
      fullPage: true,
    })
  })
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the cost of GPT is agreed to first in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    // As if there was a key, which would have to be a real one.
    const cost = { input_tokens: 24_010, output_tokens: 12_000, dollars: 0.084, max_dollars: 0.21 }
    await answer(page, /\/lessons\/estimate$/, () => ({ model: 'gpt-6.1-terra', cost }))
    await courseWithNotes(page)
    const started: unknown[] = []
    await page.route(/\/lessons$/, (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      started.push(route.request().postDataJSON())
      return route.fulfill({ status: 409, json: { detail: 'This model costs money.' } })
    })
    const topic = page.getByLabel('What do you want to learn?')
    await topic.fill(`How does a stack work? ${'W'.repeat(150)}`)
    await topic.press('Enter')
    const question = 'Write this lesson with GPT-6.1 Terra?'
    const dialog = page.getByRole('dialog', { name: question })
    await expect(dialog).toContainText('We estimate 9 US cents.')
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await checkPage(page, question)
    expect(await dialog.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0)
    const ends = await dialog.locator('dd').evaluateAll((all) => all.map((dd) => dd.getBoundingClientRect().right))
    expect(Math.max(...ends) - Math.min(...ends)).toBeLessThan(1) // in one line, inside the box
    await page.screenshot({
      path: `test-results/cost-${colorScheme}-${test.info().project.name}.png`,
    })
    await page.keyboard.press('Enter') // a second Enter spends nothing
    await expect(dialog).toBeHidden()
    await expect(topic).toBeFocused()
    await topic.press('Enter')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    expect(started).toEqual([])

    await topic.press('Enter')
    await dialog.getByRole('button', { name: 'Agree and write this lesson' }).click()
    await expect(page.getByRole('alert')).toHaveText('This model costs money.')
    expect(started).toEqual([{ topic: `How does a stack work? ${'W'.repeat(150)}`, agreed_model: 'gpt-6.1-terra' }])
  })
}

test('a real model writes a lesson from the notes', async ({ page, browser }) => {
  test.skip(test.info().project.name !== 'desktop', 'Once is enough for something this slow.')
  test.setTimeout(10 * 60_000)
  await courseWithNotes(page)
  const models = (await (await page.request.get('/api/ai-settings/local-models')).json()) as {
    model: string
    status: string
  }[]
  const ready = models.some(({ model, status }) => model === 'gemma4:e2b' && status === 'ready')
  test.skip(!ready, 'Download Gemma 4 E2B in Settings to run this.')

  const course = page.url()
  await page.goto('/settings')
  await page.getByRole('radio', { name: 'Gemma 4 E2B' }).check()
  await page.getByRole('button', { name: 'Save choice' }).click()
  await expect(page.getByText('Choice saved.')).toBeVisible()
  await page.goto(course)
  await page.getByLabel('What do you want to learn?').fill('How does a stack work?')
  await page.keyboard.press('Enter')
  await expect(heading(page, 'How does a stack work?')).toBeVisible()
  await expect(page.getByText(/is writing part/)).toBeVisible({ timeout: 3 * 60_000 })
  await expect(page.getByText('Not written yet.')).toHaveCount(0, { timeout: 6 * 60_000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByText('Where this comes from').first().click()
  await expect(page.getByText(/^\[1\] stacks\.pdf · Page/).first()).toBeVisible()

  const other = await (await browser.newContext()).newPage()
  await signUp(other, newEmail())
  await other.goto(new URL(page.url()).pathname)
  await expect(heading(other, 'Page not found')).toBeVisible()

  page.on('dialog', (dialog) => void dialog.accept())
  await page.getByRole('button', { name: 'Delete lesson' }).click()
  await expect(heading(page, 'CSC 201')).toBeVisible()
  await expect(page.getByRole('link', { name: 'How does a stack work?' })).toHaveCount(0)
})
