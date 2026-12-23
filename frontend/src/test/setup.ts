import '@testing-library/jest-dom/vitest'

import { cleanup } from '@testing-library/react'
import { afterEach, expect, vi } from 'vitest'

import { unexpectedRequests } from './app'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.cookie = 'csrftoken=; max-age=0'
  document.cookie = 'notcsrftoken=; max-age=0'
  expect(unexpectedRequests.splice(0), 'requests with no reply set').toEqual([])
})
