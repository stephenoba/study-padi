import { execFileSync } from 'node:child_process'

import { expect, type Page, test } from '@playwright/test'

import { checkPage, heading, newEmail, PASSWORD, signUp } from './helpers.ts'
import { clearRateLimits } from '../rate-limits.ts'

test.beforeAll(clearRateLimits)

const local = (page: Page) => page.getByRole('radio', { name: 'A local model' })
const gpt = (page: Page) => page.getByRole('radio', { name: 'GPT', exact: true })
const model = (page: Page, name: string) => page.getByRole('radio', { name })
const info = (page: Page, name: string) => page.getByRole('button', { name: `About ${name}` })
const tip = (page: Page) => page.getByRole('tooltip')

/** Save a key without asking OpenAI, which would refuse a made-up one. */
function saveKey(email: string) {
  const code = [
    'from ai.models import AISettings',
    'from ai.encryption import encrypt',
    'from accounts.models import User',
    `user = User.objects.get(email='${email}')`,
    "values = {'encrypted_openai_key': encrypt('sk-made-up-for-this-test')}",
    'AISettings.objects.update_or_create(owner=user, defaults=values)',
  ].join('; ')
  const shell = ['compose', 'exec', '-T', 'api', 'python', 'manage.py', 'shell', '-c', code]
  execFileSync('docker', shell, { stdio: ['ignore', 'ignore', 'inherit'] })
}

test('a mistyped key is explained, and GPT stays out of reach', async ({ page }) => {
  await signUp(page, newEmail())
  await page.goto('/settings')
  await expect(local(page)).toBeChecked()
  await expect(gpt(page)).toBeDisabled()
  await page.getByLabel('API key', { exact: true }).fill('not a key')
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('API key', { exact: true })).toBeFocused()
  await expect(page.getByLabel('API key', { exact: true })).toHaveAccessibleDescription(/start with sk-/)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await checkPage(page, 'Settings')
  }
})

test('choose GPT with the keyboard, keep the choice, then remove the key', async ({ page }) => {
  const email = newEmail()
  await signUp(page, email)
  saveKey(email)
  await page.goto('/settings')
  await local(page).focus()
  await page.keyboard.press('ArrowDown')
  await expect(gpt(page)).toBeChecked()
  await model(page, 'GPT-6 Luna').focus()
  await page.keyboard.press('ArrowDown')
  await expect(model(page, 'GPT-6.1 Terra')).toBeChecked()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Choice saved.')).toBeVisible()
  await page.reload()
  await expect(gpt(page)).toBeChecked()
  await expect(model(page, 'GPT-6.1 Terra')).toBeChecked()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await checkPage(page, 'Settings')
  }
  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByRole('button', { name: 'Remove key' }).click()
  await expect(page.getByText('Key removed.')).toBeVisible()
  await expect(local(page)).toBeChecked()
  await expect(gpt(page)).toBeDisabled()
})

test('a page left open never saves to the account that signed in after it', async ({ page }) => {
  const [ada, bob] = [newEmail(), newEmail()]
  await signUp(page, bob)
  saveKey(bob)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(heading(page, 'Sign in')).toBeVisible() // leaving sooner can stop the sign-out
  await signUp(page, ada)
  saveKey(ada)
  await page.goto('/settings')
  await gpt(page).check()

  const other = await page.context().newPage()
  await other.request.get('/api/auth/csrf')
  const cookies = await page.context().cookies()
  const token = cookies.find(({ name }) => name === 'csrftoken')!.value
  const login = await other.request.post('/api/auth/login', {
    data: { email: bob, password: PASSWORD },
    headers: { 'X-CSRFToken': token },
  })
  expect(login.status()).toBe(200)

  const saved = page.waitForResponse((response) => response.url().endsWith('/model'))
  await page.getByRole('button', { name: 'Save choice' }).click()
  expect((await saved).status()).toBe(401)
  await other.goto('/settings')
  await expect(heading(other, 'Settings')).toBeVisible()
  await expect(local(other)).toBeChecked()
})

test('what a model needs shows on hover, and stays while it is read', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Phones have no hover')
  await signUp(page, newEmail())
  await page.goto('/settings')
  await expect(tip(page)).toHaveCount(0)
  await info(page, 'Gemma 4 E2B').hover()
  await expect(tip(page)).toContainText('8 GB of memory')
  await expect(info(page, 'Gemma 4 E2B')).toHaveAttribute('aria-expanded', 'true')
  await checkPage(page, 'Settings')
  await tip(page).hover()
  await page.waitForTimeout(600) // longer than it takes to close
  await expect(tip(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tip(page)).toHaveCount(0)
  await info(page, 'Gemma 4 E4B').hover()
  await expect(tip(page)).toContainText('16 GB of memory')
  await heading(page, 'Settings').hover()
  await expect(tip(page)).toHaveCount(0)
  await expect(model(page, 'Gemma 4 E4B')).toBeChecked() // looking picks nothing
})

test('what a model needs opens with a tap or the keyboard, inside the window', async ({
  page,
  isMobile,
}) => {
  await signUp(page, newEmail())
  await page.goto('/settings')
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 })
  for (const name of ['Gemma 4 E4B', 'Gemma 4 E2B']) {
    if (isMobile) await info(page, name).tap()
    else await info(page, name).press('Enter')
    await expect(tip(page)).toBeInViewport({ ratio: 1 })
    await expect(tip(page)).toHaveCount(1)
  }
  await checkPage(page, 'Settings')
  if (isMobile) await heading(page, 'Settings').tap()
  else await heading(page, 'Settings').click()
  await expect(tip(page)).toHaveCount(0)
  await expect(model(page, 'Gemma 4 E4B')).toBeChecked()
})

test('the whole choice can be clicked, and focus alone opens what to know', async ({ page }) => {
  await signUp(page, newEmail())
  await page.goto('/settings')
  const choice = page.locator('.choice').filter({ hasText: 'Gemma 4 E2B' })
  const { width, height } = (await choice.boundingBox())!
  await choice.click({ position: { x: width - 12, y: height - 12 } })
  await expect(model(page, 'Gemma 4 E2B')).toBeChecked()
  await page.keyboard.press('Shift') // so the browser takes what follows for keyboard use
  await info(page, 'Gemma 4 E2B').focus()
  await expect(tip(page)).toContainText('4.6 GB')
})

for (const [width, height] of [
  [320, 640],
  [375, 600],
  [1280, 600],
  [640, 320],
]) {
  test(`what to know fits a window of ${width} by ${height}, wherever the button is`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await signUp(page, newEmail())
    await page.goto('/settings')
    const button = info(page, 'Gemma 4 E2B')
    for (const part of [0.3, 0.5, 0.7]) {
      await button.evaluate((node, top) => {
        window.scrollBy({ top: node.getBoundingClientRect().top - top, behavior: 'instant' })
      }, height * part)
      await button.click()
      await expect(tip(page)).toBeInViewport({ ratio: 1 })
      await page.waitForTimeout(300) // or the hover, which has a delay, would open it again
      await page.keyboard.press('Escape')
      await expect(tip(page)).toHaveCount(0)
    }
  })
}
