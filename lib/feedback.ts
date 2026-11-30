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

export type FeedbackNoteRow = {
  note: unknown
  createdAt: unknown
}

export function topFeedbackNotes(rows: FeedbackNoteRow[], limit = 3): string[] {
  const groups = new Map<string, { count: number; latest: number; text: string }>()
  for (const row of rows) {
    if (typeof row.note !== 'string') continue
    const text = row.note.trim()
    if (!text) continue
    const key = text.toLocaleLowerCase('it')
    const parsed = typeof row.createdAt === 'string' || typeof row.createdAt === 'number' ? Date.parse(String(row.createdAt)) : Number.NaN
    const latest = Number.isNaN(parsed) ? 0 : parsed
    const current = groups.get(key)
    if (!current) {
      groups.set(key, { count: 1, latest, text })
      continue
    }
    current.count += 1
    if (latest >= current.latest) {
      current.latest = latest
      current.text = text
    }
  }
  return [...groups.values()]
    .sort((left, right) => right.count - left.count || right.latest - left.latest || left.text.localeCompare(right.text, 'it'))
    .slice(0, Math.max(0, limit))
    .map((group) => group.text)
}

export function applyQuickNote(current: string, chip: string): string {
  const addition = chip.trim()
  if (!addition) return current
  if (current.trim().length === 0) return addition
  return `${current.trimEnd()}, ${addition}`
}

export function parseClickId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
    const parsed = Number(value)
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed
  }
  return null
}
