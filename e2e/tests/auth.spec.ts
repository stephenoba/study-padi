import { execFileSync } from 'node:child_process'

import { expect, test } from '@playwright/test'

import { checkPage, fill, heading, newEmail, PASSWORD, signUp } from './helpers.ts'
import { clearRateLimits } from '../rate-limits.ts'

test.beforeAll(clearRateLimits)

/** Local emails are printed in the API's log. */
async function resetLink(email: string): Promise<string> {
  let link: string | undefined
  await expect(() => {
    const log = execFileSync('docker', ['compose', 'logs', 'api', '--no-log-prefix'], {
      cwd: '..',
      encoding: 'utf8',
    })
    link = /http\S+reset-password\S+/.exec(log.split(`To: ${email}`)[1] ?? '')?.[0]
    expect(link).toBeTruthy()
  }).toPass({ timeout: 10_000 })
  return link!
}

test('sign up, reload, sign out and sign in again', async ({ page }) => {
  const email = newEmail()
  await page.goto('/')
  await expect(heading(page, 'Sign in')).toBeVisible()
  await page.getByRole('link', { name: 'Create an account' }).click()
  await expect(heading(page, 'Create your account')).toBeVisible()
  await fill(page, email, PASSWORD, 'Create account')
  await expect(heading(page, 'Dashboard')).toBeVisible()

  await page.reload()
  await expect(page.getByText(email)).toBeVisible()

  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(heading(page, 'Sign in')).toBeVisible()
  await page.goBack()
  await expect(heading(page, 'Sign in')).toBeVisible()

  await fill(page, email, 'not the password', 'Sign in')
  await expect(page.getByRole('alert')).toHaveText('Wrong email or password.')
  await fill(page, email, PASSWORD, 'Sign in')
  await expect(heading(page, 'Dashboard')).toBeVisible()
})

test('reset a forgotten password with the emailed link', async ({ page, browser }) => {
  const email = newEmail()
  const otherDevice = await (await browser.newContext()).newPage()
  await signUp(otherDevice, email)

  await page.goto('/login')
  await page.getByRole('link', { name: 'Forgot your password?' }).click()
  await expect(heading(page, 'Reset your password')).toBeVisible()
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Send link' }).click()
  await expect(heading(page, 'Check your email')).toBeVisible()

  await page.goto(await resetLink(email))
  await expect(page).toHaveURL(/\/reset-password$/)
  await page.getByLabel('New password').fill('password123')
  await page.getByRole('button', { name: 'Save password' }).click()
  await expect(page.getByRole('alert')).toContainText('too common')
  await page.getByLabel('New password').fill('a-brand-new-secret')
  await page.getByRole('button', { name: 'Save password' }).click()

  await expect(heading(page, 'Password changed')).toBeVisible()
  await page.getByRole('link', { name: 'Go to sign in' }).click()
  await expect(heading(page, 'Sign in')).toBeVisible()
  await fill(page, email, 'a-brand-new-secret', 'Sign in')
  await expect(heading(page, 'Dashboard')).toBeVisible()

  await otherDevice.reload()
  await expect(heading(otherDevice, 'Sign in')).toBeVisible()
})

test('signing out in one tab signs out the other', async ({ page, context }) => {
  await signUp(page, newEmail())
  const second = await context.newPage()
  await second.goto('/')
  await second.getByRole('button', { name: 'Sign out' }).click()
  await expect(heading(second, 'Sign in')).toBeVisible()
  await page.bringToFront()
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
  await expect(heading(page, 'Sign in')).toBeVisible()
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`pages are accessible and fit the screen in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    const check = (name: string) => checkPage(page, name)
    await page.goto('/login')
    await check('Sign in')
    await fill(page, newEmail(), 'wrong', 'Sign in')
    await expect(page.getByRole('alert')).toBeVisible()
    await check('Sign in')
    await page.goto('/forgot-password')
    await check('Reset your password')
    await page.goto('/reset-password#uid=x&token=y')
    await check('Choose a new password')
    await signUp(page, newEmail())
    await check('Dashboard')
  })
}
