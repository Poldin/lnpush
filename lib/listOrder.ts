import { addDays, todayIso } from './dates'
import { assignmentRank } from './hash'

export const HOT_EPOCH = '2026-11-23'
export const COOL_WINDOW_MS = 48 * 60 * 60 * 1000
export const REFRESH_AFTER_MS = 10 * 24 * 60 * 60 * 1000

export type ListContact = {
  id: string
  name: string
  role: string
  company: string
  linkedinUrl: string
}

export type ListClick = {
  memberId: string
  contactId: string
  clickedAt: string
}

export type ForcedWeek = {
  weekStart: string
  company: string
}

export type CompanyScore = {
  name: string
  profiles: number
  clicks: number
}

export function weekStartFromIsoDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  const weekday = date.getUTCDay()
  const back = weekday === 0 ? 6 : weekday - 1
  date.setUTCDate(date.getUTCDate() - back)
  return date.toISOString().slice(0, 10)
}

export function weekStartIso(timeZone: string, now = new Date()): string {
  return weekStartFromIsoDate(todayIso(timeZone, now))
}

export function isCooled(clickTimes: string[], now: Date): boolean {
  const recent = clickTimes
    .map((value) => Date.parse(value))
    .filter((time) => !Number.isNaN(time) && now.getTime() - time >= 0 && now.getTime() - time < COOL_WINDOW_MS)
    .sort((left, right) => right - left)
  const second = recent[1]
  return second !== undefined && now.getTime() - second < COOL_WINDOW_MS
}

export function companyScores(contacts: ListContact[], clicks: ListClick[]): CompanyScore[] {
  const byCompany = new Map<string, CompanyScore>()
  const contactCompany = new Map<string, string>()
  for (const contact of contacts) {
    const name = contact.company.trim()
    if (!name || !contact.linkedinUrl.trim()) continue
    contactCompany.set(contact.id, name)
    const current = byCompany.get(name) ?? { name, profiles: 0, clicks: 0 }
    current.profiles += 1
    byCompany.set(name, current)
  }
  for (const click of clicks) {
    const name = contactCompany.get(click.contactId)
    const score = name ? byCompany.get(name) : undefined
    if (score) score.clicks += 1
  }
  return [...byCompany.values()]
}

export function resolveHotCompany(
  weekStart: string,
  companies: CompanyScore[],
  forced: ForcedWeek[],
  epoch = HOT_EPOCH,
): string | null {
  if (companies.length === 0) return null
  const forcedByWeek = new Map(forced.map((week) => [week.weekStart, week.company.trim()]))
  const lastHot = new Map<string, string>()
  const start = weekStart < epoch ? weekStart : epoch
  let chosen: string | null = null
  for (const week of eachMonday(start, weekStart)) {
    const forcedName = forcedByWeek.get(week)
    chosen = forcedName || pickAutomatic(companies, lastHot)
    if (chosen) lastHot.set(chosen, week)
  }
  return chosen
}

export function hiddenContactIds(clicks: ListClick[], memberId: string, now: Date): string[] {
  const lastByContact = new Map<string, number>()
  for (const click of clicks) {
    if (click.memberId !== memberId || !click.contactId) continue
    const time = Date.parse(click.clickedAt)
    if (Number.isNaN(time)) continue
    const previous = lastByContact.get(click.contactId)
    if (previous === undefined || time > previous) lastByContact.set(click.contactId, time)
  }
  return [...lastByContact.entries()].filter(([, time]) => now.getTime() - time < REFRESH_AFTER_MS).map(([id]) => id)
}

export function buildMemberList(
  contacts: ListContact[],
  clicks: ListClick[],
  memberId: string,
  date: string,
  now: Date,
  hotCompany: string | null,
): Array<ListContact & { hot: boolean; cooled: boolean; refresh: boolean; clickTimes: string[] }> {
  const times = new Map<string, string[]>()
  const myLast = new Map<string, number>()
  for (const click of clicks) {
    if (!click.contactId) continue
    const bucket = times.get(click.contactId) ?? []
    if (click.clickedAt) bucket.push(click.clickedAt)
    times.set(click.contactId, bucket)
    if (click.memberId !== memberId) continue
    const time = Date.parse(click.clickedAt)
    if (Number.isNaN(time)) continue
    const previous = myLast.get(click.contactId)
    if (previous === undefined || time > previous) myLast.set(click.contactId, time)
  }
  const cards = contacts
    .filter((contact) => contact.linkedinUrl.trim())
    .flatMap((contact) => {
      const last = myLast.get(contact.id)
      if (last !== undefined && now.getTime() - last < REFRESH_AFTER_MS) return []
      const clickTimes = times.get(contact.id) ?? []
      const hot = Boolean(hotCompany) && contact.company.trim() === hotCompany
      return [{ ...contact, hot, cooled: isCooled(clickTimes, now), refresh: last !== undefined, clickTimes }]
    })
  return sortListCards(cards, { memberId, date, now, hotCompany })
}

export function sortListCards<T extends { id: string; company: string; clickTimes?: string[]; hot?: boolean; refresh?: boolean }>(
  cards: T[],
  args: { memberId: string; date: string; now: Date; hotCompany: string | null },
): T[] {
  const bands = new Map<number, T[]>()
  for (const card of cards) {
    const band = bandOf(card, args)
    const group = bands.get(band)
    if (group) group.push(card)
    else bands.set(band, [card])
  }
  const ordered: T[] = []
  for (const band of [...bands.keys()].sort((left, right) => left - right)) {
    ordered.push(...interleaveBand(bands.get(band) ?? [], args))
  }
  return ordered
}

function bandOf(
  card: { clickTimes?: string[]; refresh?: boolean },
  args: { now: Date },
): number {
  const cooled = isCooled(card.clickTimes ?? [], args.now)
  const refresh = card.refresh === true
  return (cooled ? 2 : 0) + (refresh ? 1 : 0)
}

function interleaveBand<T extends { id: string; company: string }>(
  cards: T[],
  args: { memberId: string; date: string; hotCompany: string | null },
): T[] {
  const byCompany = new Map<string, T[]>()
  for (const card of cards) {
    const name = card.company.trim()
    const group = byCompany.get(name)
    if (group) group.push(card)
    else byCompany.set(name, [card])
  }
  const queues = [...byCompany.entries()].map(([name, group]) => {
    group.sort((left, right) => compareRank(args.date, args.memberId, left.id, right.id))
    return { name, group }
  })
  const hotName = args.hotCompany?.trim() ?? ''
  const ordered: T[] = []
  for (;;) {
    const active = queues.filter((queue) => queue.group.length > 0)
    if (active.length === 0) return ordered
    active.sort((left, right) => compareCompanies(args.date, args.memberId, hotName, left, right))
    for (const queue of active) {
      const next = queue.group.shift()
      if (next) ordered.push(next)
    }
  }
}

function compareRank(date: string, memberId: string, leftId: string, rightId: string): number {
  const byRank = assignmentRank(date, memberId, leftId) - assignmentRank(date, memberId, rightId)
  if (byRank !== 0) return byRank
  if (leftId < rightId) return -1
  if (leftId > rightId) return 1
  return 0
}

function compareCompanies(
  date: string,
  memberId: string,
  hotName: string,
  left: { name: string; group: { id: string }[] },
  right: { name: string; group: { id: string }[] },
): number {
  const leftHot = left.name === hotName
  const rightHot = right.name === hotName
  if (leftHot !== rightHot) return leftHot ? -1 : 1
  const leftHead = left.group[0]
  const rightHead = right.group[0]
  if (!leftHead || !rightHead) return left.name.localeCompare(right.name, 'it')
  const byRank = assignmentRank(date, memberId, leftHead.id) - assignmentRank(date, memberId, rightHead.id)
  if (byRank !== 0) return byRank
  return left.name.localeCompare(right.name, 'it')
}

function pickAutomatic(companies: CompanyScore[], lastHot: Map<string, string>): string | null {
  const ranked = [...companies].sort((left, right) => {
    const leftLast = lastHot.get(left.name) ?? ''
    const rightLast = lastHot.get(right.name) ?? ''
    if (leftLast !== rightLast) return leftLast < rightLast ? -1 : 1
    if (left.profiles !== right.profiles) return right.profiles - left.profiles
    if (left.clicks !== right.clicks) return left.clicks - right.clicks
    return left.name.localeCompare(right.name, 'it')
  })
  return ranked[0]?.name ?? null
}

function eachMonday(from: string, to: string): string[] {
  const weeks: string[] = []
  let cursor = weekStartFromIsoDate(from)
  const end = weekStartFromIsoDate(to)
  while (cursor <= end && weeks.length < 2000) {
    weeks.push(cursor)
    cursor = addDays(cursor, 7)
  }
  return weeks
}
