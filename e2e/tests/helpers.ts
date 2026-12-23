import { randomUUID } from 'node:crypto'

import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

export const PASSWORD = 'correct-horse-battery'
export const newEmail = () => `e2e-${randomUUID()}@example.com`
export const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })

/** The page itself, without the menu, which links to the same places. */
export const main = (page: Page) => page.getByRole('main')

export async function fill(page: Page, email: string, password: string, button: string) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: button }).click()
}

export async function signUp(page: Page, email: string) {
  await page.goto('/signup')
  await fill(page, email, PASSWORD, 'Create account')
  await expect(heading(page, 'Dashboard')).toBeVisible()
}

/** Check accessibility, and that nothing makes the page scroll sideways. */
export async function checkPage(page: Page, name: string) {
  await expect(heading(page, name)).toBeVisible()
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([])
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBe(0)
}

export async function addCourse(page: Page, code: string, name: string) {
  await main(page).getByRole('link', { name: 'Add a course' }).click()
  await expect(heading(page, 'Add a course')).toBeVisible()
  await page.getByLabel('Course code').fill(code)
  await page.getByLabel('Course name').fill(name)
  await page.keyboard.press('Enter')
}
