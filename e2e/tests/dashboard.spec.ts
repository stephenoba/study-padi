import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

import { addCourse, checkPage, heading, main, newEmail, signUp } from './helpers.ts'
import { clearRateLimits } from '../rate-limits.ts'

test.beforeAll(clearRateLimits)

const NARROW = { width: 390, height: 780 }
const WIDE = { width: 1280, height: 800 }

const menuButton = (page: Page) => page.getByRole('button', { name: 'Menu', exact: true })
const drawer = (page: Page) => page.getByRole('dialog', { name: 'Menu' })
const menu = (page: Page) => page.getByRole('navigation', { name: 'Main' })

async function twoCourses(page: Page) {
  await signUp(page, newEmail())
  await addCourse(page, 'CSC 201', 'Data Structures')
  await expect(heading(page, 'Dashboard')).toBeVisible()
  await addCourse(page, 'W'.repeat(20), 'W'.repeat(120))
  await expect(heading(page, 'Dashboard')).toBeVisible()
  await expect(main(page).getByRole('listitem')).toHaveCount(2)
}

/** The panel is fully out, and has stopped moving. */
const isOut = (page: Page) =>
  expect
    .poll(() => page.locator('.drawer-sheet').evaluate((sheet) => sheet.getBoundingClientRect().x))
    .toBe(0)

async function openMenu(page: Page) {
  await menuButton(page).click()
  await isOut(page)
}

test('the side menu goes anywhere from any page, and stays while scrolling', async ({ page }) => {
  await page.setViewportSize(WIDE)
  await twoCourses(page)
  await expect(menuButton(page)).toHaveCount(0)
  await menu(page).getByRole('link', { name: 'CSC 201' }).click()
  await expect(heading(page, 'CSC 201')).toBeFocused()
  await expect(menu(page).locator('[aria-current=page]')).toHaveText('CSC 201')
  await page.setViewportSize({ width: 1280, height: 300 })
  await page.mouse.move(800, 200)
  await page.mouse.wheel(0, 2000)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
  await expect(menu(page).getByRole('link', { name: 'Dashboard' })).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeInViewport()
  await menu(page).getByRole('link', { name: 'Dashboard' }).click()
  await expect(heading(page, 'Dashboard')).toBeFocused()
})

test('the menu slides in on a small screen, and closes every way it should', async ({ page }) => {
  await page.setViewportSize(NARROW)
  await twoCourses(page)
  await expect(menu(page)).toHaveCount(0)

  const ways: Record<string, () => Promise<void>> = {
    escape: () => page.keyboard.press('Escape'),
    outside: () => page.mouse.click(NARROW.width - 10, 400),
    button: () => page.getByRole('button', { name: 'Close menu' }).click(),
    swipe: () =>
      page.locator('.drawer-scroller').evaluate((scroller) => {
        scroller.scrollBy({ left: 220 }) // where a swipe would leave it
      }),
  }
  for (const [name, close] of Object.entries(ways)) {
    await test.step(name, async () => {
      await openMenu(page)
      await expect(page.getByRole('button', { name: 'Close menu' })).toBeFocused()
      for (let n = 0; n < 8; n++) {
        await page.keyboard.press('Tab')
        // Between rounds the focus is in the browser's own controls, which counts as the body.
        const inMenu = await page.evaluate(
          () => document.activeElement!.matches('body, .drawer, .drawer *'),
        )
        expect(inMenu).toBe(true)
      }
      await close()
      await expect(drawer(page)).toHaveCount(0)
      await expect(menuButton(page)).toBeFocused()
      await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false')
    })
  }

  await openMenu(page)
  await drawer(page).getByRole('link', { name: 'CSC 201' }).click()
  await expect(drawer(page)).toHaveCount(0)
  await expect(heading(page, 'CSC 201')).toBeFocused()
})

test('the menu really slides, also the second time', async ({ page }) => {
  await page.setViewportSize(NARROW)
  await signUp(page, newEmail())
  for (const _ of [1, 2]) {
    await page.evaluate(() => {
      const seen: number[] = []
      Object.assign(window, { seen })
      document.querySelector('.drawer-scroller')!.addEventListener('scroll', () => {
        seen.push(document.querySelector('.drawer-sheet')!.getBoundingClientRect().x)
      })
    })
    await openMenu(page)
    const between = await page.evaluate(
      () => (window as unknown as { seen: number[] }).seen.filter((x) => x < 0 && x > -300).length,
    )
    expect(between).toBeGreaterThan(2)
    // Following a link closes it at once, which must not leave it open for the next time.
    await drawer(page).getByRole('link', { name: 'Dashboard' }).click()
    await expect(drawer(page)).toHaveCount(0)
  }
})

test('with reduced motion the menu opens and closes without sliding', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize(NARROW)
  await signUp(page, newEmail())
  await openMenu(page)
  await page.keyboard.press('Escape')
  await expect(drawer(page)).toHaveCount(0)
})

test('widening the window with the menu open leaves a page that works', async ({ page }) => {
  await page.setViewportSize(NARROW)
  await signUp(page, newEmail())
  await openMenu(page)
  await page.setViewportSize(WIDE)
  await expect(drawer(page)).toHaveCount(0)
  await expect(heading(page, 'Dashboard')).toBeFocused()
  await menu(page).getByRole('link', { name: 'Add a course' }).click()
  await expect(heading(page, 'Add a course')).toBeFocused()

  await menu(page).getByRole('link', { name: 'Dashboard' }).focus()
  await page.setViewportSize(NARROW)
  await expect(heading(page, 'Add a course')).toBeFocused()
})

test('the menu ignores sideways arrows', async ({ page }) => {
  await page.setViewportSize(NARROW)
  await signUp(page, newEmail())
  await openMenu(page)
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(600) // longer than sliding out takes
  await expect(drawer(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer(page)).toHaveCount(0)

})

test('closing the menu while it is still opening never blocks the page', async ({ page }) => {
  await page.setViewportSize(NARROW)
  await signUp(page, newEmail())
  for (const close of [
    () => page.keyboard.press('Escape'),
    () => page.mouse.click(NARROW.width - 10, 400),
  ]) {
    for (const delay of [0, 10, 20, 30, 40, 60, 100]) {
      await menuButton(page).click()
      await page.waitForTimeout(delay)
      await close()
      await expect(page.locator('dialog[open]')).toHaveCount(0)
      await expect(menuButton(page)).toBeFocused()
    }
  }
})

test('a failed sign out is seen however far the page is scrolled', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 400 })
  await twoCourses(page)
  await page.route('**/api/auth/logout', (route) => route.abort())
  await page.getByRole('button', { name: 'Sign out' }).click()
  const alert = await page.getByRole('alert').boundingBox()
  const title = await heading(page, 'Dashboard').boundingBox()
  expect(title!.y).toBeGreaterThanOrEqual(alert!.y + alert!.height) // not covered
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 })
  await checkPage(page, 'Dashboard')

  // Beside the side menu, never over it.
  await page.setViewportSize({ width: 1000, height: 400 })
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 })
  await menu(page).getByRole('link', { name: 'Dashboard' }).click({ timeout: 3000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('large text fits on a small screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await twoCourses(page)
  await page.addStyleTag({ content: ':root { font-size: 200% }' })
  await checkPage(page, 'Dashboard')
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeInViewport({ ratio: 1 })
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the dashboard and menu are accessible and fit in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    await twoCourses(page)
    for (const width of [320, 390, 768, 960, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      await checkPage(page, 'Dashboard')
      const rows = await page
        .locator('.stats > div')
        .evaluateAll((tiles) => new Set(tiles.map((tile) => tile.getBoundingClientRect().y)).size)
      expect(rows).toBe(width < 600 ? 2 : 1)
      await page.screenshot({ path: `test-results/dashboard-${colorScheme}-${width}.png` })
    }
    await page.setViewportSize({ width: 320, height: 800 })
    await openMenu(page)
    await page.screenshot({ path: `test-results/menu-${colorScheme}.png` })
    // The page's heading is out of reach behind the menu, so check without it.
    const { violations } = await new AxeBuilder({ page }).include('.drawer').analyze()
    expect(violations.map(({ id }) => id)).toEqual([])
  })
}
