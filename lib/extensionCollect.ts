import { createHash } from 'node:crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import { cleanText, clipText, contactName } from './collector'
import { clampGooglePages, companyGoogleQuery, DEFAULT_GOOGLE_PAGES, googleSearchWindowHrefs, nextPendingAfter } from './collectQueue'
import { linkedInProfileFromHref } from './googlePaste'
import { readBearer, secretMatches } from './secret'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/
const KEY_HASH = /^[0-9a-f]{64}$/
const FORMER = /\bex[-–—]|\bformer\b|\bpreviously\b/i

export const EXTENSION_PROFILE_LIMIT = 100

export type ExtensionProfile = {
  url: string
  name: string
  title: string
}

export type ExtensionSave =
  | { ok: true; added: number; duplicates: number }
  | { ok: false; error: string; status: number }

export type PendingCompany = { id: string; name: string }

export type PendingCompanies =
  | { ok: true; companies: PendingCompany[] }
  | { ok: false; error: string; status: number }

export type ExtensionNext = { id: string; name: string; urls: string[] }

export type ExtensionDone =
  | { ok: true; next: ExtensionNext | null }
  | { ok: false; error: string; status: number }

type AuthResult = { ok: true } | { ok: false; status: 401 | 500 | 503; error: string }

type CompanyRow = {
  id: string
  name: string
  status: 'pending' | 'done'
  createdAt: string
}

export function extensionKeyHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function extensionOriginDecision(origin: string | null): { allow: true; origin: string | null } | { allow: false } {
  if (!origin) return { allow: true, origin: null }
  if (EXTENSION_ORIGIN.test(origin)) return { allow: true, origin }
  return { allow: false }
}

export function extensionCorsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

/** Title or headline still says the person left. The snippet check lives in the extension. */
export function extensionProfileIsFormer(name: string, title: string): boolean {
  return FORMER.test(cleanText(`${name}\n${title}`))
}

export function companySearchPages(name: string, pages: number): string[] {
  return googleSearchWindowHrefs(companyGoogleQuery(name), pages)
}

export function parseExtensionPost(
  body: unknown,
):
  | { ok: true; kind: 'save'; company: string; profiles: ExtensionProfile[] }
  | { ok: true; kind: 'done'; company: string; companyId: string; pages: number }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Expected a JSON object.' }
  const record = body as Record<string, unknown>
  if (record.action !== undefined && record.action !== 'done') return { ok: false, error: 'action must be done.' }
  if (record.action === 'done') return parseDone(record)
  return parseSave(record)
}

function parseSave(record: Record<string, unknown>): ReturnType<typeof parseExtensionPost> {
  if (typeof record.company !== 'string' || !cleanText(record.company)) {
    return { ok: false, error: 'company must be a non-empty string.' }
  }
  const company = cleanText(record.company)
  if (company.length > 200) return { ok: false, error: 'Company name is too long.' }
  if (!Array.isArray(record.profiles)) return { ok: false, error: 'profiles must be an array.' }
  if (record.profiles.length > EXTENSION_PROFILE_LIMIT) {
    return { ok: false, error: `At most ${EXTENSION_PROFILE_LIMIT} profiles.` }
  }
  const profiles: ExtensionProfile[] = []
  for (const item of record.profiles) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { ok: false, error: 'Each profile must be an object.' }
    const profile = item as Record<string, unknown>
    if (typeof profile.url !== 'string' || !profile.url.trim()) return { ok: false, error: 'Each profile needs a url.' }
    if (profile.url.length > 2_000) return { ok: false, error: 'Profile url is too long.' }
    if (profile.name !== undefined && typeof profile.name !== 'string') return { ok: false, error: 'Profile name must be a string.' }
    if (profile.title !== undefined && typeof profile.title !== 'string') return { ok: false, error: 'Profile title must be a string.' }
    if (profile.snippet !== undefined && typeof profile.snippet !== 'string') return { ok: false, error: 'Profile snippet must be a string.' }
    const name = typeof profile.name === 'string' ? profile.name : ''
    const title = typeof profile.title === 'string' ? profile.title : ''
    const snippet = typeof profile.snippet === 'string' ? profile.snippet : ''
    if (name.length > 300 || title.length > 500 || snippet.length > 2_000) return { ok: false, error: 'Profile text is too long.' }
    profiles.push({ url: profile.url, name, title })
  }
  return { ok: true, kind: 'save', company, profiles }
}

function parseDone(record: Record<string, unknown>): ReturnType<typeof parseExtensionPost> {
  const company = typeof record.company === 'string' ? cleanText(record.company) : ''
  const companyId = typeof record.companyId === 'string' && UUID.test(record.companyId) ? record.companyId : ''
  if (!company && !companyId) return { ok: false, error: 'company or companyId is required.' }
  if (company.length > 200) return { ok: false, error: 'Company name is too long.' }
  const pages = record.pages === undefined ? DEFAULT_GOOGLE_PAGES : clampGooglePages(record.pages)
  return { ok: true, kind: 'done', company, companyId, pages }
}

export async function authorizeExtension(request: Request, supabase: SupabaseClient): Promise<AuthResult> {
  const token = readBearer(request.headers.get('authorization'))
  if (!token || token.length > 500) return { ok: false, status: 401, error: 'Unauthorized.' }

  const envKey = process.env.EXTENSION_API_KEY?.trim() ?? ''
  if (envKey && secretMatches(token, envKey)) return { ok: true }

  const loaded = await loadExtensionKeyHashes(supabase)
  if (!loaded.ok) {
    if (loaded.missing) {
      if (!envKey) return { ok: false, status: 503, error: 'EXTENSION_API_KEY is not configured.' }
      return { ok: false, status: 401, error: 'Unauthorized.' }
    }
    return { ok: false, status: 500, error: loaded.error }
  }

  const digest = extensionKeyHash(token)
  for (const hash of loaded.hashes) {
    if (secretMatches(digest, hash)) return { ok: true }
  }
  if (!envKey && loaded.hashes.length === 0) return { ok: false, status: 503, error: 'EXTENSION_API_KEY is not configured.' }
  return { ok: false, status: 401, error: 'Unauthorized.' }
}

async function loadExtensionKeyHashes(
  supabase: SupabaseClient,
): Promise<{ ok: true; hashes: string[] } | { ok: false; missing: boolean; error: string }> {
  const { data, error } = await supabase.from('team_members').select('extension_key_hash').eq('active', true)
  if (error) {
    if (missingKeyColumn(error)) return { ok: false, missing: true, error: '' }
    return { ok: false, missing: false, error: 'Could not check the API key.' }
  }
  const hashes: string[] = []
  for (const row of data ?? []) {
    const hash = typeof row.extension_key_hash === 'string' ? row.extension_key_hash.trim().toLowerCase() : ''
    if (KEY_HASH.test(hash)) hashes.push(hash)
  }
  return { ok: true, hashes }
}

function missingKeyColumn(error: { message?: string; code?: string }): boolean {
  if (error.code === '42703' || error.code === 'PGRST204') return true
  return /extension_key_hash/i.test(error.message ?? '')
}

type ContactInsert = {
  company: string
  full_name: string
  role: string | null
  linkedin_url: string
  active: true
}

export async function saveExtensionProfiles(
  supabase: SupabaseClient,
  company: string,
  profiles: ExtensionProfile[],
): Promise<ExtensionSave> {
  const companyName = cleanText(company)
  if (!companyName) return { ok: false, error: 'company must be a non-empty string.', status: 400 }
  if (companyName.length > 200) return { ok: false, error: 'Company name is too long.', status: 400 }

  const drafts: ContactInsert[] = []
  const seen = new Set<string>()
  let duplicates = 0
  for (const profile of profiles) {
    const url = linkedInProfileFromHref(profile.url)
    if (!url || extensionProfileIsFormer(profile.name, profile.title)) continue
    if (seen.has(url)) {
      duplicates += 1
      continue
    }
    seen.add(url)
    drafts.push({
      company: companyName,
      full_name: clipText(profile.name, 200) ?? contactName(null, url),
      role: roleText(profile.title),
      linkedin_url: url,
      active: true,
    })
  }

  if (drafts.length === 0) return { ok: true, added: 0, duplicates }

  const { data, error } = await supabase
    .from('contacts')
    .upsert(drafts, { onConflict: 'linkedin_url', ignoreDuplicates: true })
    .select('id')
  if (error) return { ok: false, error: 'Could not save the contacts.', status: 500 }
  if (!Array.isArray(data)) return { ok: false, error: 'Could not save the contacts.', status: 500 }

  const repaired = await repairPlaceholderRoles(supabase, companyName, drafts)
  if (!repaired.ok) return repaired
  return { ok: true, added: data.length, duplicates: duplicates + drafts.length - data.length }
}

async function repairPlaceholderRoles(
  supabase: SupabaseClient,
  companyName: string,
  drafts: ContactInsert[],
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const byUrl = new Map(drafts.map((draft) => [draft.linkedin_url, draft]))
  const listed = await supabase.from('contacts').select('id, linkedin_url, role, company').in('linkedin_url', [...byUrl.keys()])
  if (listed.error) return { ok: false, error: 'Could not save the contacts.', status: 500 }
  const rows = Array.isArray(listed.data) ? listed.data : []
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || typeof row.linkedin_url !== 'string') continue
    const draft = byUrl.get(row.linkedin_url)
    if (!draft?.role) continue
    const current = typeof row.role === 'string' ? row.role : ''
    const storedCompany = typeof row.company === 'string' ? row.company : ''
    if (!roleIsPlaceholder(current, storedCompany, companyName)) continue
    if (roleIsPlaceholder(draft.role, storedCompany, companyName)) continue
    if (sameText(draft.role, current)) continue
    const updated = await supabase.from('contacts').update({ role: draft.role }).eq('id', row.id)
    if (updated.error) return { ok: false, error: 'Could not save the contacts.', status: 500 }
  }
  return { ok: true }
}

function roleText(value: string): string | null {
  const text = cleanText(value)
  if (!text) return null
  return text.length <= 120 ? text : text.slice(0, 120).trim()
}

function roleIsPlaceholder(role: string, contactCompany: string, savedCompany: string): boolean {
  const value = cleanText(role)
  if (!value) return true
  return sameText(value, contactCompany) || sameText(value, savedCompany)
}

function sameText(left: string, right: string): boolean {
  const a = cleanText(left).toLocaleLowerCase('en')
  const b = cleanText(right).toLocaleLowerCase('en')
  return Boolean(a) && a === b
}

export async function listPendingCompanies(supabase: SupabaseClient): Promise<PendingCompanies> {
  try {
    const rows = await loadCompanies(supabase)
    return { ok: true, companies: pendingSorted(rows).map((row) => ({ id: row.id, name: row.name })) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not read the queue.', status: 500 }
  }
}

export async function completeCompanyAndNext(
  supabase: SupabaseClient,
  company: string,
  companyId: string,
  pages: number,
): Promise<ExtensionDone> {
  try {
    const rows = await loadCompanies(supabase)
    const current = findCompany(rows, company, companyId)
    if (!current) return { ok: false, error: 'Company not found.', status: 404 }

    const pending = pendingSorted(rows)
    const nextId = nextPendingAfter(
      pending.map((row) => ({ id: row.id, status: 'pending' as const })),
      current.id,
    )
    const next = nextId ? pending.find((row) => row.id === nextId) ?? null : null

    if (current.status === 'pending') {
      const { error } = await supabase
        .from('collector_companies')
        .update({ status: 'done', completed_at: new Date().toISOString() })
        .eq('id', current.id)
        .eq('status', 'pending')
      if (error) return { ok: false, error: 'Could not update the company.', status: 500 }
    }

    if (!next) return { ok: true, next: null }
    return { ok: true, next: { id: next.id, name: next.name, urls: companySearchPages(next.name, pages) } }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not update the company.', status: 500 }
  }
}

function findCompany(rows: CompanyRow[], company: string, companyId: string): CompanyRow | null {
  if (companyId) return rows.find((row) => row.id === companyId) ?? null
  const key = cleanText(company).toLocaleLowerCase('en')
  if (!key) return null
  return rows.find((row) => row.name.toLocaleLowerCase('en') === key) ?? null
}

function pendingSorted(rows: CompanyRow[]): CompanyRow[] {
  return rows
    .filter((row) => row.status === 'pending')
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.name.localeCompare(right.name, 'en'))
}

async function loadCompanies(supabase: SupabaseClient): Promise<CompanyRow[]> {
  const rows: CompanyRow[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('collector_companies')
      .select('id, name, status, created_at')
      .order('created_at', { ascending: true })
      .range(from, from + 999)
    if (error) throw new Error('Could not read the queue.')
    for (const row of data ?? []) {
      const name = cleanText(typeof row.name === 'string' ? row.name : '')
      const status = row.status === 'pending' || row.status === 'done' ? row.status : null
      if (!row.id || typeof row.id !== 'string' || !name || !status) continue
      rows.push({ id: row.id, name, status, createdAt: typeof row.created_at === 'string' ? row.created_at : '' })
    }
    if ((data ?? []).length < 1000) return rows
  }
}
