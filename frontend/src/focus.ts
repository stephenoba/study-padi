import type { RefObject } from 'react'

/**
 * Move focus to `target` if it was in `leaving`, which is gone or about to be. Keyboard users would
 * otherwise start again from the top. Leaves it alone if the student has moved on already.
 */
export function focusIfLost(target: RefObject<HTMLElement | null>, leaving: RefObject<HTMLElement | null>) {
  const { activeElement, body } = document
  if (activeElement === body || leaving.current?.contains(activeElement)) {
    target.current?.focus()
  }
}
