export const FEEDBACK_RATINGS = ['naa', 'buono', 'figata'] as const

export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number]

export function parseFeedbackRating(value: unknown): FeedbackRating | null {
  if (typeof value !== 'string') return null
  return (FEEDBACK_RATINGS as readonly string[]).includes(value) ? (value as FeedbackRating) : null
}

export function parseFeedbackNote(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const note = value.trim()
  return note.length > 0 ? note : null
}

export function parseClickId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
    const parsed = Number(value)
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed
  }
  return null
}
