import { expect, type Page, test } from '@playwright/test'

import { addCourse, checkPage, heading, main, newEmail, signUp } from './helpers.ts'
import { clearRateLimits } from '../rate-limits.ts'

test.beforeAll(clearRateLimits)

const course = (page: Page, code: string) => page.getByRole('heading', { level: 3, name: code })

test('add courses, which stay after a reload and belong to one student', async ({
  page,
  browser,
}) => {
  await signUp(page, newEmail())
  await addCourse(page, 'mth 101', 'Calculus I')
  await expect(course(page, 'MTH 101')).toBeVisible()
  await addCourse(page, 'CSC 201', 'Data Structures')
  await expect(course(page, 'CSC 201')).toBeVisible()
  await page.reload()
  await expect(main(page).getByRole('listitem')).toHaveText([/CSC 201.*Data Structures/, /MTH 101/])

  await addCourse(page, 'csc-201', 'Again')
  await expect(page.getByText('You already have a course with this code.')).toBeVisible()
  await page.getByRole('link', { name: 'Cancel' }).click()
  await expect(main(page).getByRole('listitem')).toHaveCount(2)

  const other = await (await browser.newContext()).newPage()
  await signUp(other, newEmail())
  await expect(other.getByText('Add your first course')).toBeVisible()
  await addCourse(other, 'CSC 201', 'Data Structures')
  await expect(main(other).getByRole('listitem')).toHaveCount(1)
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`course pages are accessible and fit the screen in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    await signUp(page, newEmail())
    await expect(page.getByText('Add your first course')).toBeVisible()
    await checkPage(page, 'Dashboard')
    await addCourse(page, '---', 'x')
    await expect(page.getByText('at least one letter or digit')).toBeVisible()
    await checkPage(page, 'Add a course')
    await page.getByLabel('Course code').fill('W'.repeat(20))
    await page.getByLabel('Course name').fill('W'.repeat(120))
    await page.getByRole('button', { name: 'Add course' }).click()
    await expect(course(page, 'W'.repeat(20))).toBeVisible()
    await checkPage(page, 'Dashboard')
  })
}
