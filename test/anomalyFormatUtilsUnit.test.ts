import { describe, expect, it } from 'vitest'
import {
  ANOMALY_TYPE_META,
  formatAnomalyComparisonText,
  formatAnomalyDate,
  getAnomalySeverityMeta,
  getAnomalyTypeMeta
} from '../src/shared/anomalyFormatUtils'

describe('anomalyFormatUtils', () => {
  it('maps every anomaly_type to plain-language title and one-line meaning', () => {
    const types = [
      'hours_spike',
      'hours_drop',
      'after_hours_burst',
      'low_input_long_session',
      'unproductive_spike'
    ] as const
    for (const type of types) {
      const meta = getAnomalyTypeMeta(type)
      expect(ANOMALY_TYPE_META[type]).toEqual(meta)
      expect(meta.title.length).toBeGreaterThan(0)
      expect(meta.meaning.length).toBeGreaterThan(0)
    }
    expect(ANOMALY_TYPE_META.hours_spike.title).toBe('Worked much more than usual')
    expect(ANOMALY_TYPE_META.hours_drop.title).toBe('Worked much less than usual')
  })

  it('classifies severity thresholds correctly with statistical score tooltip', () => {
    const slight = getAnomalySeverityMeta(2.4)
    expect(slight.label).toBe('Slightly unusual')
    expect(slight.variant).toBe('info')
    expect(slight.tooltip).toBe('Statistical score: z = 2.4')

    const negSlight = getAnomalySeverityMeta(-2.9)
    expect(negSlight.label).toBe('Slightly unusual')

    const atThree = getAnomalySeverityMeta(3)
    expect(atThree.label).toBe('Unusual')
    expect(atThree.variant).toBe('warning')

    const atSix = getAnomalySeverityMeta(-6)
    expect(atSix.label).toBe('Unusual')
    expect(atSix.variant).toBe('warning')

    const aboveSix = getAnomalySeverityMeta(6.2)
    expect(aboveSix.label).toBe('Very unusual')
    expect(aboveSix.variant).toBe('danger')
  })

  it('formats duration comparison with Xh Ym, usual, and difference', () => {
    expect(
      formatAnomalyComparisonText({
        anomaly_type: 'hours_spike',
        observed_value: 700,
        baseline_value: 302,
        unit: 'minutes'
      })
    ).toBe('Tracked 11h 40m vs 5h 2m usual (+6h 38m more than usual)')

    expect(
      formatAnomalyComparisonText({
        anomaly_type: 'hours_drop',
        observed_value: 120,
        baseline_value: 480,
        unit: 'minutes'
      })
    ).toBe('Tracked 2h 0m vs 8h 0m usual (-6h 0m less than usual)')

    expect(
      formatAnomalyComparisonText({
        anomaly_type: 'low_input_long_session',
        observed_value: 0.4,
        baseline_value: 5.2,
        unit: 'events_per_min'
      })
    ).toBe('Activity rate: 0.4 events/min vs 5.2 events/min usual (4.8 fewer/min than usual)')
  })

  it('formats YYYY-MM-DD as Thu, 10 Dec 2026 in schedule timezone and falls back cleanly', () => {
    expect(formatAnomalyDate('2026-12-10', 'Asia/Kolkata')).toBe('Thu, 10 Dec 2026')
    expect(formatAnomalyDate('2026-12-10', 'Invalid/Zone')).toBe('Thu, 10 Dec 2026')
  })
})
