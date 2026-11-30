import type { SupabaseClient, User } from '@supabase/supabase-js'

import { contactIsTechnical } from '../classify'
import { ELENCO_DEPTH, cleanCompanyName } from '../elenco'
import { COOL_WINDOW_MS } from '../listOrder'
import { normalizeLinkedInUrl } from '../linkedin'
import { teamBoards, type TeamClick } from '../leaderboard'
import { ownCounts, ownOpenings, type UsageClick } from '../usage'
import type { Contact, TeamMember, UsageView } from '../types'

const PAGE = 1000

type PageError = { message?: string } | null

async function pageAll<T>(
  load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: PageError }>,
): Promise<{ rows: T[]; error: PageError }> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await load(from, from + PAGE - 1)
    if (error) return { rows, error }
    const batch = data ?? []
    rows.push(...batch)
    if (batch.length < PAGE) return { rows, error: null }
  }
}

function tidy(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

type ContactRow = {
  id: string | null
  company: string | null
  full_name: string | null
  role: string | null
  contact_group: string | null
  linkedin_url: string | null
}

function mapContact(row: ContactRow, technicalPattern: string): Contact | null {
  const linkedinUrl = normalizeLinkedInUrl(row.linkedin_url ?? '')
  const name = tidy(row.full_name)
  if (!linkedinUrl || !name || !row.id) return null
  const group = tidy(row.contact_group)
  return {
    id: row.id,
    name,
    role: tidy(row.role),
    company: cleanCompanyName(row.company ?? ''),
    group,
    linkedinUrl,
    technical: contactIsTechnical(group, '', technicalPattern),
  }
}

export type TeamRow = {
  id: string
  name: string
  email: string | null
  auth_user_id: string | null
  active: boolean | null
}

export async function emailIsOnTeam(supabase: SupabaseClient, email: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_team_email', { candidate: email })
  if (!error && typeof data === 'boolean') return data

  const { data: rows, error: selectError } = await supabase
    .from('team_members')
    .select('id')
    .ilike('email', email)
    .eq('active', true)
    .limit(1)
  if (selectError) return false
  return (rows?.length ?? 0) > 0
}

export async function loadActiveTeam(supabase: SupabaseClient): Promise<TeamRow[]> {
  const { data, error } = await supabase.from('team_members').select('id, name, email, auth_user_id, active').eq('active', true)
  if (error) throw new Error('Could not read the team.')
  return (data ?? []) as TeamRow[]
}

export async function loadRoster(supabase: SupabaseClient, technicalPattern: string) {
  const [contactsResult, teamResult, clicksResult] = await Promise.all([
    pageAll<ContactRow>((from, to) =>
      supabase
        .from('contacts')
        .select('id, company, full_name, role, contact_group, linkedin_url')
        .eq('active', true)
        .not('linkedin_url', 'is', null)
        .order('id')
        .range(from, to),
    ),
    supabase.from('team_members').select('id, name, email, auth_user_id, active').eq('active', true),
    pageAll<{ team_member_id: string | null; contact_id: string | null; clicked_at: string | null }>((from, to) =>
      supabase.from('clicks').select('team_member_id, contact_id, clicked_at').order('id').range(from, to),
    ),
  ])

  if (contactsResult.error) throw new Error('Could not read the contacts.')
  if (teamResult.error) throw new Error('Could not read the team.')

  const contacts: Contact[] = []
  for (const row of contactsResult.rows) {
    const contact = mapContact(row, technicalPattern)
    if (contact) contacts.push(contact)
  }

  const team: TeamMember[] = (teamResult.data ?? [])
    .filter((row) => row.id && row.name)
    .map((row) => ({ id: row.id, name: row.name.trim(), technical: false }))

  const clicks = clicksResult.error
    ? []
    : clicksResult.rows.flatMap((row) =>
        row.team_member_id && row.contact_id
          ? [{ memberId: row.team_member_id, contactId: row.contact_id, clickedAt: row.clicked_at ?? '' }]
          : [],
      )

  return { contacts, team, clicks, teamRows: (teamResult.data ?? []) as TeamRow[] }
}

export type ElencoCompanyStat = {
  company: string
  profiles: number
  clicks: number
}

export async function loadElencoCompanyStats(supabase: SupabaseClient): Promise<ElencoCompanyStat[]> {
  const { rows, error } = await pageAll<{
    company: string | null
    profiles: number | null
    clicks: number | null
  }>((from, to) => supabase.from('elenco_company_stats').select('company, profiles, clicks').order('company').range(from, to))
  if (error) throw new Error('Could not read the companies.')
  const merged = new Map<string, ElencoCompanyStat>()
  for (const row of rows) {
    const company = cleanCompanyName(row.company ?? '')
    if (!company) continue
    const current = merged.get(company) ?? { company, profiles: 0, clicks: 0 }
    current.profiles += asCount(row.profiles)
    current.clicks += asCount(row.clicks)
    merged.set(company, current)
  }
  return [...merged.values()]
}

export async function loadElencoContacts(
  supabase: SupabaseClient,
  technicalPattern: string,
  companies: string[],
): Promise<Contact[]> {
  const names = uniqueCompanyFilter(companies)
  const { rows, error } = await pageAll<ContactRow>((from, to) => {
    const query = supabase.from('elenco_contacts').select('id, company, full_name, role, contact_group, linkedin_url, company_rank')
    const filtered = names.length > 0 ? query.in('company', names) : query.lte('company_rank', ELENCO_DEPTH)
    return filtered.order('company').order('company_rank').range(from, to)
  })
  if (error) throw new Error('Could not read the list.')
  const contacts: Contact[] = []
  for (const row of rows) {
    const contact = mapContact(row, technicalPattern)
    if (contact) contacts.push(contact)
  }
  return contacts
}

export async function loadElencoClicks(supabase: SupabaseClient, memberId: string, now: Date) {
  const since = new Date(now.getTime() - COOL_WINDOW_MS).toISOString()
  const [mine, recent] = await Promise.all([
    pageAll<ClickRow>((from, to) =>
      supabase
        .from('clicks')
        .select('id, team_member_id, contact_id, clicked_at')
        .eq('team_member_id', memberId)
        .order('id')
        .range(from, to),
    ),
    pageAll<ClickRow>((from, to) =>
      supabase.from('clicks').select('id, team_member_id, contact_id, clicked_at').gte('clicked_at', since).order('id').range(from, to),
    ),
  ])
  if (mine.error || recent.error) throw new Error('Could not read the clicks.')
  const byId = new Map<string, { memberId: string; contactId: string; clickedAt: string }>()
  for (const row of [...mine.rows, ...recent.rows]) {
    if (row.id == null || !row.team_member_id || !row.contact_id) continue
    byId.set(String(row.id), { memberId: row.team_member_id, contactId: row.contact_id, clickedAt: row.clicked_at ?? '' })
  }
  return [...byId.values()]
}

function uniqueCompanyFilter(companies: string[]): string[] {
  return [...new Set(companies.map((company) => cleanCompanyName(company)).filter(Boolean))]
}

function asCount(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : 0
}

type ClickRow = {
  id: number | string | null
  team_member_id: string | null
  contact_id: string | null
  clicked_at: string | null
}

export async function loadHotWeeks(supabase: SupabaseClient): Promise<{ weekStart: string; company: string }[]> {
  const { data, error } = await supabase.from('hot_weeks').select('week_start, company')
  if (error || !data) return []
  return data.flatMap((row) => {
    const weekStart = typeof row.week_start === 'string' ? row.week_start.slice(0, 10) : ''
    const company = (row.company ?? '').trim()
    return weekStart && company ? [{ weekStart, company }] : []
  })
}

export function memberForUser(rows: TeamRow[], user: User): TeamRow | null {
  const email = user.email?.toLowerCase() ?? ''
  return (
    rows.find((row) => row.auth_user_id === user.id) ??
    rows.find((row) => row.email?.toLowerCase() === email && email.length > 0) ??
    null
  )
}

export async function loadUsage(supabase: SupabaseClient, memberId: string, timeZone: string): Promise<UsageView> {
  const { data, error } = await supabase
    .from('clicks')
    .select('clicked_at, contact_id, contacts!clicks_contact_id_fkey(full_name, role, company, linkedin_url)')
    .eq('team_member_id', memberId)
    .order('clicked_at', { ascending: false })

  if (error) return { unavailable: true, counts: { today: 0, week: 0, month: 0, total: 0 }, recent: [], team: null }

  const clicks: UsageClick[] = []
  for (const row of data ?? []) {
    const contact = one(row.contacts)
    if (!row.contact_id || !row.clicked_at) continue
    clicks.push({
      memberId,
      contactId: row.contact_id,
      contactName: (contact?.full_name ?? '').replace(/\s+/g, ' ').trim(),
      role: (contact?.role ?? '').replace(/\s+/g, ' ').trim(),
      company: (contact?.company ?? '').replace(/\s+/g, ' ').trim(),
      linkedinUrl: normalizeLinkedInUrl(contact?.linkedin_url ?? '') ?? '',
      clickedAt: row.clicked_at,
    })
  }
  return {
    unavailable: false,
    counts: ownCounts(clicks, memberId, timeZone),
    recent: ownOpenings(clicks, memberId, timeZone),
    team: await loadTeamBoards(supabase, timeZone),
  }
}

async function loadTeamBoards(supabase: SupabaseClient, timeZone: string) {
  const { data, error } = await supabase
    .from('clicks')
    .select('clicked_at, contact_id, contacts!clicks_contact_id_fkey(full_name, company)')

  if (error) return null
  const clicks: TeamClick[] = []
  for (const row of data ?? []) {
    const contact = one(row.contacts)
    if (!row.contact_id || !row.clicked_at) continue
    clicks.push({
      contactId: row.contact_id,
      contactName: (contact?.full_name ?? '').replace(/\s+/g, ' ').trim(),
      company: (contact?.company ?? '').replace(/\s+/g, ' ').trim(),
      clickedAt: row.clicked_at,
    })
  }
  return teamBoards(clicks, timeZone)
}

function one<T>(value: T | T[] | null): T | null {
  if (!value) return null
  return Array.isArray(value) ? (value[0] ?? null) : value
}

export async function linkMember(supabase: SupabaseClient, member: TeamRow, user: User) {
  if (member.auth_user_id === user.id) return
  await supabase.from('team_members').update({ auth_user_id: user.id }).eq('id', member.id).is('auth_user_id', null)
}
