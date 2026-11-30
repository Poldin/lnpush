import { describe, expect, it } from 'vitest'

import { applyQuickNote, parseClickId, parseFeedbackNote, parseFeedbackRating, topFeedbackNotes } from '../lib/feedback'

describe('visit feedback', () => {
  it('accepts only the three ratings', () => {
    expect(parseFeedbackRating('naa')).toBe('naa')
    expect(parseFeedbackRating('buono')).toBe('buono')
    expect(parseFeedbackRating('figata')).toBe('figata')
    expect(parseFeedbackRating('Figata')).toBeNull()
    expect(parseFeedbackRating(' buono')).toBeNull()
    expect(parseFeedbackRating('')).toBeNull()
    expect(parseFeedbackRating(null)).toBeNull()
  })

  it('trims notes and stores nothing when the note is empty', () => {
    expect(parseFeedbackNote('  da richiamare  ')).toBe('da richiamare')
    expect(parseFeedbackNote('   ')).toBeNull()
    expect(parseFeedbackNote('')).toBeNull()
    expect(parseFeedbackNote(null)).toBeNull()
    expect(parseFeedbackNote(undefined)).toBeNull()
  })

  it('ranks notes by how often they appear, then by the latest use', () => {
    expect(
      topFeedbackNotes([
        { note: '  Ciao  ', createdAt: '2026-11-01T00:00:00Z' },
        { note: 'ciao', createdAt: '2026-11-02T00:00:00Z' },
        { note: 'Dopo', createdAt: '2026-11-03T00:00:00Z' },
        { note: 'dopo', createdAt: '2026-11-04T00:00:00Z' },
        { note: 'Dopo', createdAt: '2026-11-05T00:00:00Z' },
        { note: 'unica', createdAt: '2026-11-06T00:00:00Z' },
        { note: '   ', createdAt: '2026-11-07T00:00:00Z' },
        { note: null, createdAt: '2026-11-08T00:00:00Z' },
      ]),
    ).toEqual(['Dopo', 'ciao', 'unica'])
  })

  it('breaks a frequency tie with the most recent note and keeps at most three', () => {
    expect(
      topFeedbackNotes([
        { note: 'older', createdAt: '2026-11-01T00:00:00Z' },
        { note: 'newer', createdAt: '2026-11-02T00:00:00Z' },
      ]),
    ).toEqual(['newer', 'older'])
    expect(
      topFeedbackNotes([
        { note: 'a', createdAt: '2026-11-01T00:00:00Z' },
        { note: 'b', createdAt: '2026-11-02T00:00:00Z' },
        { note: 'c', createdAt: '2026-11-03T00:00:00Z' },
        { note: 'd', createdAt: '2026-11-04T00:00:00Z' },
      ]),
    ).toEqual(['d', 'c', 'b'])
  })

  it('replaces an empty note and appends a chip to an existing one', () => {
    expect(applyQuickNote('', 'Ciao')).toBe('Ciao')
    expect(applyQuickNote('   ', 'Ciao')).toBe('Ciao')
    expect(applyQuickNote('Ciao', 'dopo')).toBe('Ciao, dopo')
    expect(applyQuickNote('Ciao ', 'dopo')).toBe('Ciao, dopo')
    expect(applyQuickNote('Ciao', '   ')).toBe('Ciao')
  })

  it('reads a clicks id as a positive safe integer', () => {
    expect(parseClickId(12)).toBe(12)
    expect(parseClickId('34')).toBe(34)
    expect(parseClickId(0)).toBeNull()
    expect(parseClickId(-1)).toBeNull()
    expect(parseClickId(1.5)).toBeNull()
    expect(parseClickId('01')).toBeNull()
    expect(parseClickId('')).toBeNull()
    expect(parseClickId(null)).toBeNull()
    expect(parseClickId(Number.MAX_SAFE_INTEGER + 1)).toBeNull()
  })
})
