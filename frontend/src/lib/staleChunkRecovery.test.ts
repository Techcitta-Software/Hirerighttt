import { describe, expect, it } from 'vitest'
import { isStaleChunkError } from '../routeImports'

describe('white page after login: stale page code is recognised (then reloaded once)', () => {
  it('matches the errors browsers and Vite give for code that can no longer be fetched', () => {
    expect(isStaleChunkError(new TypeError('Failed to fetch dynamically imported module: http://localhost:5173/src/pages/ProfileWizard.tsx'))).toBe(true)
    expect(isStaleChunkError(new TypeError('error loading dynamically imported module'))).toBe(true) // Firefox
    expect(isStaleChunkError(new TypeError('Importing a module script failed.'))).toBe(true) // Safari
    expect(isStaleChunkError('504 Outdated Optimize Dep')).toBe(true)
  })
  it('does not reload for ordinary bugs', () => {
    expect(isStaleChunkError(new TypeError("Cannot read properties of undefined (reading 'map')"))).toBe(false)
    expect(isStaleChunkError(null)).toBe(false)
  })
})
