import { describe, expect, it } from 'vitest'

import { parseClickId, parseFeedbackNote, parseFeedbackRating } from '../lib/feedback'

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
