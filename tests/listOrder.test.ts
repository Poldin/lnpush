import { describe, expect, it } from 'vitest'

import { assignmentRank } from '../lib/hash'
import {
  HOT_EPOCH,
  REFRESH_AFTER_MS,
  buildMemberList,
  companyScores,
  isCooled,
  resolveHotCompany,
  sortListCards,
  weekStartFromIsoDate,
  type CompanyScore,
  type ListContact,
} from '../lib/listOrder'

const now = new Date('2026-11-25T12:00:00Z')

function contact(id: string, company: string): ListContact {
  return { id, name: id, role: 'Role', company, linkedinUrl: `https://www.linkedin.com/in/${id}` }
}

describe('48 hour cooling', () => {
  it('cools a profile only while two team clicks sit inside the rolling window', () => {
    expect(isCooled(['2026-11-25T11:00:00Z'], now)).toBe(false)
    expect(isCooled(['2026-11-25T10:00:00Z', '2026-11-25T11:00:00Z'], now)).toBe(true)
    expect(isCooled(['2026-11-23T10:00:00Z', '2026-11-23T11:00:00Z'], now)).toBe(false)
    expect(isCooled(['2026-11-23T11:00:00Z', '2026-11-25T11:00:00Z', '2026-11-25T11:30:00Z'], now)).toBe(true)
  })

  it('hides only profiles this member opened and sinks cooled ones, hot first', () => {
    const contacts = [contact('hot-fresh', 'Hot'), contact('plain', 'Other'), contact('hot-cool', 'Hot'), contact('mine', 'Other'), contact('cool', 'Other')]
    const clicks = [
      { memberId: 'andrea', contactId: 'hot-cool', clickedAt: '2026-11-25T10:00:00Z' },
      { memberId: 'm3', contactId: 'hot-cool', clickedAt: '2026-11-25T11:00:00Z' },
      { memberId: 'andrea', contactId: 'cool', clickedAt: '2026-11-25T09:00:00Z' },
      { memberId: 'andrea', contactId: 'cool', clickedAt: '2026-11-25T09:30:00Z' },
      { memberId: 'paolo', contactId: 'mine', clickedAt: '2026-11-20T09:00:00Z' },
    ]
    const list = buildMemberList(contacts, clicks, 'paolo', '2026-11-25', now, 'Hot')
    expect(list.map((item) => item.id)).toEqual(['hot-fresh', 'plain', 'hot-cool', 'cool'])
    expect(list.find((item) => item.id === 'mine')).toBeUndefined()
    expect(list.find((item) => item.id === 'hot-cool')?.cooled).toBe(true)
    expect(buildMemberList(contacts, clicks, 'paolo', '2026-11-25', now, 'Hot').map((item) => item.id)).toEqual(list.map((item) => item.id))
  })

  it('shows my profile again 10 days after my last click, behind profiles I never opened', () => {
    expect(REFRESH_AFTER_MS).toBe(10 * 24 * 60 * 60 * 1000)
    const contacts = [
      contact('fresh', 'Other'),
      contact('hot-fresh', 'Hot'),
      contact('refresh', 'Other'),
      contact('hot-refresh', 'Hot'),
      contact('recent', 'Other'),
      contact('cool', 'Other'),
      contact('cool-refresh', 'Other'),
      contact('hot-cool', 'Hot'),
    ]
    const old = '2026-11-15T11:00:00Z'
    const clicks = [
      { memberId: 'paolo', contactId: 'refresh', clickedAt: old },
      { memberId: 'paolo', contactId: 'hot-refresh', clickedAt: old },
      { memberId: 'paolo', contactId: 'recent', clickedAt: '2026-11-20T12:00:00Z' },
      { memberId: 'paolo', contactId: 'cool-refresh', clickedAt: old },
      { memberId: 'andrea', contactId: 'cool', clickedAt: '2026-11-25T09:00:00Z' },
      { memberId: 'm3', contactId: 'cool', clickedAt: '2026-11-25T09:30:00Z' },
      { memberId: 'andrea', contactId: 'cool-refresh', clickedAt: '2026-11-25T10:00:00Z' },
      { memberId: 'm3', contactId: 'cool-refresh', clickedAt: '2026-11-25T10:30:00Z' },
      { memberId: 'andrea', contactId: 'hot-cool', clickedAt: '2026-11-25T08:00:00Z' },
      { memberId: 'm3', contactId: 'hot-cool', clickedAt: '2026-11-25T08:30:00Z' },
    ]
    const list = buildMemberList(contacts, clicks, 'paolo', '2026-11-25', now, 'Hot')
    expect(list.map((item) => item.id)).toEqual(['hot-fresh', 'fresh', 'hot-refresh', 'refresh', 'hot-cool', 'cool', 'cool-refresh'])
    expect(list.find((item) => item.id === 'recent')).toBeUndefined()
    expect(list.find((item) => item.id === 'refresh')?.refresh).toBe(true)
    const exactly = new Date(Date.parse(old) + REFRESH_AFTER_MS)
    expect(buildMemberList([contact('edge', 'Other')], [{ memberId: 'paolo', contactId: 'edge', clickedAt: old }], 'paolo', '2026-11-25', exactly, null)).toHaveLength(1)
    expect(buildMemberList([contact('edge', 'Other')], [{ memberId: 'paolo', contactId: 'edge', clickedAt: old }], 'paolo', '2026-11-25', new Date(exactly.getTime() - 1), null)).toHaveLength(0)
  })
})

describe('round robin inside a band', () => {
  const fresh = [
    contact('hot-1', 'Hot'),
    contact('hot-2', 'Hot'),
    contact('alfa-1', 'Alfa'),
    contact('alfa-2', 'Alfa'),
    contact('beta-1', 'Beta'),
    contact('beta-2', 'Beta'),
    contact('cis-1', 'Cis'),
    contact('cis-2', 'Cis'),
  ]

  it('interleaves several companies and lets the hot company lead each fresh round', () => {
    const list = buildMemberList(fresh, [], 'paolo', '2026-11-25', now, 'Hot')
    const ids = list.map((item) => item.id)
    expect(ids).toEqual(expectedInterleave(fresh, 'paolo', '2026-11-25', 'Hot'))
    expect(ids[0]).toMatch(/^hot-/)
    expect(companyAt(fresh, ids[1])).not.toBe('Hot')
    expect(ids[4]).toMatch(/^hot-/)
    const heads = ['Alfa', 'Beta', 'Cis'].map((company) => {
      const id = rankOrder(
        fresh.filter((item) => item.company === company).map((item) => item.id),
        'paolo',
        '2026-11-25',
      )[0]
      return { company, id: id ?? '' }
    })
    heads.sort(
      (left, right) =>
        assignmentRank('2026-11-25', 'paolo', left.id) - assignmentRank('2026-11-25', 'paolo', right.id) ||
        left.company.localeCompare(right.company, 'it'),
    )
    expect(ids.slice(1, 4)).toEqual(heads.map((item) => item.id))
    for (let index = 1; index < ids.length; index += 1) {
      expect(companyAt(fresh, ids[index])).not.toBe(companyAt(fresh, ids[index - 1]))
    }
    const args = { memberId: 'paolo', date: '2026-11-25', now, hotCompany: 'Hot' as string | null }
    expect(sortListCards([...list].reverse(), args).map((item) => item.id)).toEqual(ids)
  })

  it('keeps one company in assignment rank order', () => {
    const only = fresh.filter((item) => item.company === 'Alfa')
    const ids = buildMemberList(only, [], 'paolo', '2026-11-25', now, 'Hot').map((item) => item.id)
    expect(ids).toEqual(rankOrder(['alfa-1', 'alfa-2'], 'paolo', '2026-11-25'))
  })

  it('interleaves a filtered subset the same way as a list that only contains it', () => {
    const all = buildMemberList(fresh, [], 'paolo', '2026-11-25', now, 'Hot')
    const subset = buildMemberList(
      fresh.filter((item) => item.company !== 'Hot'),
      [],
      'paolo',
      '2026-11-25',
      now,
      'Hot',
    )
    expect(all.filter((item) => item.company !== 'Hot').map((item) => item.id)).toEqual(subset.map((item) => item.id))
  })

  it('keeps hide, refresh, and cooled behind the fresh round robin', () => {
    const contacts = [
      ...fresh.filter((item) => item.company === 'Hot' || item.company === 'Alfa'),
      contact('hot-r', 'Hot'),
      contact('alfa-r', 'Alfa'),
      contact('hot-c', 'Hot'),
      contact('alfa-c', 'Alfa'),
      contact('secret', 'Alfa'),
    ]
    const old = '2026-11-15T11:00:00Z'
    const clicks = [
      { memberId: 'paolo', contactId: 'hot-r', clickedAt: old },
      { memberId: 'paolo', contactId: 'alfa-r', clickedAt: old },
      { memberId: 'andrea', contactId: 'hot-c', clickedAt: '2026-11-25T08:00:00Z' },
      { memberId: 'm3', contactId: 'hot-c', clickedAt: '2026-11-25T08:30:00Z' },
      { memberId: 'andrea', contactId: 'alfa-c', clickedAt: '2026-11-25T09:00:00Z' },
      { memberId: 'm3', contactId: 'alfa-c', clickedAt: '2026-11-25T09:30:00Z' },
      { memberId: 'paolo', contactId: 'secret', clickedAt: '2026-11-20T12:00:00Z' },
    ]
    const ids = buildMemberList(contacts, clicks, 'paolo', '2026-11-25', now, 'Hot').map((item) => item.id)
    expect(new Set(ids.slice(0, 4))).toEqual(new Set(['hot-1', 'hot-2', 'alfa-1', 'alfa-2']))
    expect(ids[0]).toMatch(/^hot-/)
    expect(ids[2]).toMatch(/^hot-/)
    expect(ids.slice(4)).toEqual(['hot-r', 'alfa-r', 'hot-c', 'alfa-c'])
    expect(ids).not.toContain('secret')
  })
})

function companyAt(contacts: ListContact[], id: string | undefined): string {
  return contacts.find((item) => item.id === id)?.company ?? ''
}

function rankOrder(ids: string[], memberId: string, date: string): string[] {
  return [...ids].sort((left, right) => assignmentRank(date, memberId, left) - assignmentRank(date, memberId, right) || (left < right ? -1 : left > right ? 1 : 0))
}

function expectedInterleave(contacts: ListContact[], memberId: string, date: string, hot: string | null): string[] {
  const byCompany = new Map<string, string[]>()
  for (const item of contacts) {
    const name = item.company.trim()
    const ids = byCompany.get(name) ?? []
    ids.push(item.id)
    byCompany.set(name, ids)
  }
  const queues = [...byCompany.entries()].map(([name, ids]) => ({ name, ids: rankOrder(ids, memberId, date) }))
  const hotName = hot?.trim() ?? ''
  const ordered: string[] = []
  for (;;) {
    const active = queues.filter((queue) => queue.ids.length > 0)
    if (active.length === 0) return ordered
    active.sort((left, right) => {
      const leftHot = left.name === hotName
      const rightHot = right.name === hotName
      if (leftHot !== rightHot) return leftHot ? -1 : 1
      const byRank = assignmentRank(date, memberId, left.ids[0] ?? '') - assignmentRank(date, memberId, right.ids[0] ?? '')
      if (byRank !== 0) return byRank
      return left.name.localeCompare(right.name, 'it')
    })
    for (const queue of active) {
      const next = queue.ids.shift()
      if (next) ordered.push(next)
    }
  }
}

describe('hot company of the week', () => {
  const companies: CompanyScore[] = [
    { name: 'Alfa', profiles: 1, clicks: 0 },
    { name: 'Beta', profiles: 1, clicks: 0 },
    { name: 'Gamma', profiles: 1, clicks: 0 },
  ]

  it('uses Monday in the Rome calendar and the fixed epoch', () => {
    expect(weekStartFromIsoDate('2026-11-25')).toBe('2026-11-23')
    expect(HOT_EPOCH).toBe('2026-11-23')
  })

  it('rotates automatically, lets a forced week interrupt, then returns to automatic', () => {
    expect(resolveHotCompany('2026-11-23', companies, [])).toBe('Alfa')
    expect(resolveHotCompany('2026-11-30', companies, [])).toBe('Beta')
    expect(resolveHotCompany('2026-12-07', companies, [])).toBe('Gamma')
    expect(resolveHotCompany('2026-12-14', companies, [])).toBe('Alfa')

    const forced = [{ weekStart: '2026-11-30', company: 'Gamma' }]
    expect(resolveHotCompany('2026-11-30', companies, forced)).toBe('Gamma')
    expect(resolveHotCompany('2026-12-07', companies, forced)).toBe('Beta')
    expect(resolveHotCompany('2026-12-14', companies, forced)).toBe('Alfa')
  })

  it('breaks ties by more profiles, then fewer clicks, then name', () => {
    const tied: CompanyScore[] = [
      { name: 'Beta', profiles: 2, clicks: 5 },
      { name: 'Alfa', profiles: 2, clicks: 1 },
      { name: 'Gamma', profiles: 1, clicks: 0 },
    ]
    expect(resolveHotCompany('2026-11-23', tied, [])).toBe('Alfa')
    expect(companyScores([contact('a', 'Alfa'), contact('b', 'Alfa'), contact('c', 'Beta')], [{ memberId: 'p', contactId: 'a', clickedAt: '2026-11-01T00:00:00Z' }])).toEqual([
      { name: 'Alfa', profiles: 2, clicks: 1 },
      { name: 'Beta', profiles: 1, clicks: 0 },
    ])
  })
})
