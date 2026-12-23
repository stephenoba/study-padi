import '@testing-library/jest-dom/vitest'

import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, expect, vi } from 'vitest'

import { setWindow, unexpectedRequests } from './app'

// jsdom has no layout, so it lacks these. The real ones are used by the end-to-end tests.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true
}
HTMLDialogElement.prototype.close = function () {
  if (!this.open) return
  this.open = false
  this.dispatchEvent(new Event('close'))
}
Element.prototype.scrollTo = () => {}

beforeEach(() => {
  setWindow('narrow')
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.cookie = 'csrftoken=; max-age=0'
  document.cookie = 'notcsrftoken=; max-age=0'
  expect(unexpectedRequests.splice(0), 'requests with no reply set').toEqual([])
})
