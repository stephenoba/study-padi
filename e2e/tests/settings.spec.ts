import { execFileSync } from 'node:child_process'

import { expect, type Page, test } from '@playwright/test'

import { checkPage, heading, newEmail, PASSWORD, signUp } from './helpers.ts'
import { clearRateLimits } from '../rate-limits.ts'

test.beforeAll(clearRateLimits)

const builtIn = (page: Page) => page.getByRole('radio', { name: 'The built-in model' })
const gpt = (page: Page) => page.getByRole('radio', { name: 'GPT' })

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
  await expect(builtIn(page)).toBeChecked()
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
  await builtIn(page).focus()
  await page.keyboard.press('ArrowDown')
  await expect(gpt(page)).toBeChecked()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Choice saved.')).toBeVisible()
  await page.reload()
  await expect(gpt(page)).toBeChecked()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await checkPage(page, 'Settings')
  }
  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByRole('button', { name: 'Remove key' }).click()
  await expect(page.getByText('Key removed.')).toBeVisible()
  await expect(builtIn(page)).toBeChecked()
  await expect(gpt(page)).toBeDisabled()
})

test('a page left open never saves to the account that signed in after it', async ({ page }) => {
  const [ada, bob] = [newEmail(), newEmail()]
  await signUp(page, bob)
  saveKey(bob)
  await page.getByRole('button', { name: 'Sign out' }).click()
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

  const saved = page.waitForResponse((response) => response.url().endsWith('/provider'))
  await page.getByRole('button', { name: 'Save choice' }).click()
  expect((await saved).status()).toBe(401)
  await other.goto('/settings')
  await expect(heading(other, 'Settings')).toBeVisible()
  await expect(builtIn(other)).toBeChecked()
})
