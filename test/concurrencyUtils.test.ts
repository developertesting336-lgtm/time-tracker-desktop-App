import { describe, it, expect } from 'vitest'
import { runWithConcurrency } from '../src/renderer/src/pages/dashboard/concurrencyUtils'

describe('runWithConcurrency', () => {
  it('caps in-flight workers at 6, completes all items, and continues when one item fails', async () => {
    const items = Array.from({ length: 20 }, (_, i) => `shot-${i}`)
    const completed: string[] = []
    let inFlight = 0
    let maxInFlight = 0

    await runWithConcurrency(items, 6, async (item) => {
      inFlight += 1
      if (inFlight > maxInFlight) maxInFlight = inFlight
      await new Promise((resolve) => setTimeout(resolve, 2))
      inFlight -= 1
      if (item === 'shot-7') {
        throw new Error('Simulated URL fetch failure')
      }
      completed.push(item)
    })

    expect(maxInFlight).toBeLessThanOrEqual(6)
    expect(maxInFlight).toBeGreaterThan(1)
    expect(completed).toHaveLength(19)
    expect(completed).not.toContain('shot-7')
    expect(completed).toContain('shot-0')
    expect(completed).toContain('shot-19')
  })
})
