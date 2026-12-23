import { expect, type Page, test } from '@playwright/test'

import { addCourse, checkPage, heading, main, newEmail, signUp } from './helpers.ts'
import { clearRateLimits } from '../rate-limits.ts'

test.beforeAll(clearRateLimits)

/** A minimal PDF with one line of text on each page. */
function pdf(...pages: string[]): Buffer {
  const kids = pages.map((_, n) => `${4 + 2 * n} 0 R`).join(' ')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pages.flatMap((text, n) => {
      const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + 2 * n} 0 R ` +
          '/Resources << /Font << /F1 3 0 R >> >> >>',
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      ]
    }),
  ]
  let body = '%PDF-1.4\n'
  let table = '0000000000 65535 f \n'
  for (const [n, content] of objects.entries()) {
    table += `${String(body.length).padStart(10, '0')} 00000 n \n`
    body += `${n + 1} 0 obj\n${content}\nendobj\n`
  }
  const size = objects.length + 1
  return Buffer.from(
    `${body}xref\n0 ${size}\n${table}trailer\n<< /Size ${size} /Root 1 0 R >>\n` +
      `startxref\n${body.length}\n%%EOF`,
  )
}

/** For steps that use the real model, which is slow on a busy computer. */
const MODEL = { timeout: 60_000 }

const file = (name: string, buffer: Buffer) => ({ name, mimeType: 'application/pdf', buffer })
const NOTES = pdf(
  'The cell wall of a plant keeps its shape.',
  'A stack is last in, first out. Push adds an item and pop removes it.',
  'The treaty was signed in the spring.',
)

async function openCourse(page: Page) {
  await signUp(page, newEmail())
  await addCourse(page, 'CSC 201', 'Data Structures')
  await main(page).getByRole('link', { name: 'CSC 201' }).click()
  await expect(heading(page, 'CSC 201')).toBeVisible()
}

test('upload notes, search them, and delete them', async ({ page, browser }) => {
  test.slow() // reading and embedding happen for real
  await openCourse(page)
  await page
    .getByLabel('Add notes')
    .setInputFiles([
      file('week 1.pdf', NOTES),
      file('essay.txt', Buffer.from('plain text')),
      file('blank.pdf', pdf('')),
    ])
  await expect(page.getByRole('alert')).toHaveText('essay.txt: Upload a PDF, DOCX or PPTX file.')
  await expect(page.getByText('1 file ready to search.')).toBeVisible(MODEL)
  await expect(page.getByText(/^No text was found/)).toBeVisible(MODEL)

  const search = page.getByLabel('What are you looking for?')
  await search.fill('What does popping a stack do?')
  await search.press('Enter')
  const best = page.getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3 }) })
  await expect(best.first()).toContainText('week 1.pdf · Page 2', MODEL)
  await expect(best.first()).toContainText('last in, first out')

  // Another student who guesses the address sees nothing.
  const other = await (await browser.newContext()).newPage()
  await signUp(other, newEmail())
  await other.goto(new URL(page.url()).pathname)
  await expect(heading(other, 'Page not found')).toBeVisible()

  page.on('dialog', (dialog) => void dialog.accept())
  await page.getByRole('button', { name: 'Delete week 1.pdf' }).click()
  await expect(page.getByText('week 1.pdf')).toHaveCount(0)
  await expect(page.getByRole('search')).toHaveCount(0)
  await page.reload()
  await expect(page.getByText('blank.pdf')).toBeVisible()
  await expect(page.getByText('week 1.pdf')).toHaveCount(0)
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the course page is accessible and fits the screen in ${colorScheme} mode`, async ({
    page,
  }) => {
    test.slow()
    await page.emulateMedia({ colorScheme })
    await openCourse(page)
    await expect(page.getByText(/Nothing here yet/)).toBeVisible()
    await checkPage(page, 'CSC 201')
    const long = `${'W'.repeat(120)}.pdf`
    await page.getByLabel('Add notes').setInputFiles([
      file(long, NOTES),
      file('bad.pdf', Buffer.from('nope')),
      file('blank.pdf', pdf('')),
    ])
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByText(/^No text was found/)).toBeVisible(MODEL)
    await expect(page.getByRole('search')).toBeVisible(MODEL)
    await page.getByLabel('What are you looking for?').fill('stack')
    await page.getByRole('button', { name: 'Search' }).click()
    await expect(page.getByRole('heading', { level: 3 })).toHaveCount(3, MODEL)
    await checkPage(page, 'CSC 201')
    await page.screenshot({
      path: `test-results/course-${colorScheme}-${test.info().project.name}.png`,
      fullPage: true,
    })
  })
}
