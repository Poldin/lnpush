import type { SupabaseClient } from '@supabase/supabase-js'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'

import { googleSearchWindowHrefs } from '../lib/collectQueue'
import {
  authorizeExtension,
  companySearchPages,
  completeCompanyAndNext,
  extensionCorsHeaders,
  extensionKeyHash,
  extensionOriginDecision,
  extensionProfileIsFormer,
  listPendingCompanies,
  parseExtensionPost,
  saveExtensionProfiles,
} from '../lib/extensionCollect'

const ACME = '11111111-1111-4111-8111-111111111111'
const BETA = '22222222-2222-4222-8222-222222222222'

type Call = { table: string; op: string; payload?: unknown; options?: unknown; eq?: Record<string, unknown> }

function extensionRequest(token?: string) {
  return new Request('https://lnpush.vercel.app/api/collect/extension', {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

function mockSupabase(options: {
  members?: { extension_key_hash: string | null }[]
  memberError?: { message: string; code?: string } | null
  companies?: { id: string; name: string; status: string; created_at: string }[]
  companyError?: { message: string; code?: string } | null
  updateError?: { message: string; code?: string } | null
  inserted?: { id: string }[]
  upsertError?: { message: string; code?: string } | null
  contacts?: { id: string; linkedin_url: string; role: string | null; company: string }[]
}) {
  const calls: Call[] = []
  const supabase = {
    from(table: string) {
      const state: { op: string; payload?: unknown; options?: unknown; eq?: Record<string, unknown> } = { op: 'select' }
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          state.eq = { ...state.eq, [column]: value }
          return chain
        },
        in: () => chain,
        order: () => chain,
        update: (payload: unknown) => {
          state.op = 'update'
          state.payload = payload
          return chain
        },
        upsert: (payload: unknown, upsertOptions: unknown) => {
          state.op = 'upsert'
          state.payload = payload
          state.options = upsertOptions
          return chain
        },
        range: () => {
          calls.push({ table, op: 'select' })
          if (table === 'collector_companies') {
            return Promise.resolve({ data: options.companyError ? null : (options.companies ?? []), error: options.companyError ?? null })
          }
          return Promise.resolve({ data: [], error: null })
        },
        then: (
          onFulfilled: (value: { data: unknown; error: { message: string; code?: string } | null }) => unknown,
          onRejected?: (reason: unknown) => unknown,
        ) => {
          calls.push({ table, op: state.op, payload: state.payload, options: state.options, eq: state.eq })
          const inserted =
            options.inserted ??
            (Array.isArray(state.payload) ? state.payload.map((_, index) => ({ id: `id-${index}` })) : [])
          const result =
            table === 'team_members'
              ? { data: options.members ?? [], error: options.memberError ?? null }
              : table === 'contacts' && state.op === 'select'
                ? { data: options.contacts ?? null, error: null }
                : state.op === 'upsert'
                  ? { data: options.upsertError ? null : inserted, error: options.upsertError ?? null }
                  : state.op === 'update'
                    ? { data: null, error: options.updateError ?? null }
                    : { data: null, error: null }
          return Promise.resolve(result).then(onFulfilled, onRejected)
        },
      }
      return chain
    },
  }
  return { supabase: supabase as unknown as SupabaseClient, calls }
}

const companies = [
  { id: ACME, name: 'Acme', status: 'pending', created_at: '2026-01-01T00:00:00.000Z' },
  { id: BETA, name: 'Beta', status: 'pending', created_at: '2026-01-02T00:00:00.000Z' },
]

describe('extension origin', () => {
  it('allows the extension origin and no other website', () => {
    const id = 'a'.repeat(32)
    expect(extensionOriginDecision(null)).toEqual({ allow: true, origin: null })
    expect(extensionOriginDecision(`chrome-extension://${id}`)).toEqual({ allow: true, origin: `chrome-extension://${id}` })
    expect(extensionOriginDecision('https://www.google.com')).toEqual({ allow: false })
    expect(extensionOriginDecision('https://lnpush.vercel.app')).toEqual({ allow: false })
    expect(extensionOriginDecision(`chrome-extension://${'a'.repeat(31)}`)).toEqual({ allow: false })
    expect(extensionOriginDecision(`chrome-extension://${'z'.repeat(32)}`)).toEqual({ allow: false })
    expect(extensionCorsHeaders(`chrome-extension://${id}`)['Access-Control-Allow-Origin']).toBe(`chrome-extension://${id}`)
    expect(extensionCorsHeaders(`chrome-extension://${id}`)['Access-Control-Allow-Methods']).toBe('GET, POST, OPTIONS')
  })
})

describe('extension API key', () => {
  const previous = process.env.EXTENSION_API_KEY

  afterEach(() => {
    if (previous === undefined) delete process.env.EXTENSION_API_KEY
    else process.env.EXTENSION_API_KEY = previous
  })

  it('accepts EXTENSION_API_KEY without reading team_members', async () => {
    process.env.EXTENSION_API_KEY = 'shared-extension-key'
    const { supabase, calls } = mockSupabase({})
    const auth = await authorizeExtension(extensionRequest('shared-extension-key'), supabase)
    expect(auth).toEqual({ ok: true })
    expect(calls).toEqual([])
  })

  it('accepts a personal hash stored on team_members', async () => {
    delete process.env.EXTENSION_API_KEY
    const hash = createHash('sha256').update('personal-key').digest('hex')
    expect(extensionKeyHash('personal-key')).toBe(hash)
    const { supabase } = mockSupabase({ members: [{ extension_key_hash: hash.toUpperCase() }, { extension_key_hash: null }] })
    const auth = await authorizeExtension(extensionRequest('personal-key'), supabase)
    expect(auth).toEqual({ ok: true })
    const rejected = await authorizeExtension(extensionRequest('other-key'), supabase)
    expect(rejected).toEqual({ ok: false, status: 401, error: 'Unauthorized.' })
  })

  it('says the key is missing until the env var or a hash exists', async () => {
    delete process.env.EXTENSION_API_KEY
    const missing = mockSupabase({ memberError: { code: 'PGRST204', message: 'column extension_key_hash does not exist' } })
    const unconfigured = await authorizeExtension(extensionRequest('any-key'), missing.supabase)
    expect(unconfigured).toEqual({ ok: false, status: 503, error: 'EXTENSION_API_KEY is not configured.' })

    process.env.EXTENSION_API_KEY = 'shared-extension-key'
    const wrong = await authorizeExtension(extensionRequest('nope'), missing.supabase)
    expect(wrong).toEqual({ ok: false, status: 401, error: 'Unauthorized.' })

    delete process.env.EXTENSION_API_KEY
    const empty = mockSupabase({ members: [] })
    const none = await authorizeExtension(extensionRequest('any-key'), empty.supabase)
    expect(none).toEqual({ ok: false, status: 503, error: 'EXTENSION_API_KEY is not configured.' })
  })
})

describe('extension save', () => {
  it('parses a save and a done body', () => {
    const save = parseExtensionPost({
      company: '  Acme  ',
      profiles: [{ url: ' https://www.linkedin.com/in/ada ', name: 'Ada', title: 'Engineer' }],
    })
    expect(save).toEqual({
      ok: true,
      kind: 'save',
      company: 'Acme',
      profiles: [{ url: ' https://www.linkedin.com/in/ada ', name: 'Ada', title: 'Engineer' }],
    })
    const done = parseExtensionPost({ action: 'done', company: 'Acme', pages: 99 })
    expect(done).toMatchObject({ ok: true, kind: 'done', company: 'Acme', pages: 10 })
    expect(parseExtensionPost({ action: 'done' })).toEqual({ ok: false, error: 'company or companyId is required.' })
    expect(parseExtensionPost({ company: 'Acme', profiles: Array.from({ length: 101 }, () => ({ url: 'https://www.linkedin.com/in/a' })) })).toEqual({
      ok: false,
      error: 'At most 100 profiles.',
    })
  })

  it('inserts normalized contacts and ignores linkedin_url conflicts', async () => {
    const { supabase, calls } = mockSupabase({})
    const saved = await saveExtensionProfiles(supabase, '  Acme  ', [
      {
        url: 'https://www.google.com/url?q=https%3A%2F%2Fit.linkedin.com%2Fin%2FAda-Lovelace%2F%3Ftrk%3D1&sa=U',
        name: '  Ada Lovelace  ',
        title: '  Engineer  ',
      },
      { url: 'https://www.linkedin.com/in/ada-lovelace', name: 'Ada again', title: 'Duplicate' },
      { url: 'https://www.linkedin.com/in/grace-hopper', name: 'Grace Hopper', title: 'Former Admiral' },
      { url: 'https://www.linkedin.com/company/acme', name: 'Acme', title: 'Company page' },
      { url: 'https://www.linkedin.com/in/no-name', name: '   ', title: '   ' },
    ])
    expect(saved).toEqual({ ok: true, added: 2, duplicates: 1 })
    const upsert = calls.find((call) => call.op === 'upsert')
    expect(upsert?.options).toEqual({ onConflict: 'linkedin_url', ignoreDuplicates: true })
    expect(upsert?.payload).toEqual([
      {
        company: 'Acme',
        full_name: 'Ada Lovelace',
        role: 'Engineer',
        linkedin_url: 'https://www.linkedin.com/in/ada-lovelace',
        active: true,
      },
      {
        company: 'Acme',
        full_name: 'No Name',
        role: null,
        linkedin_url: 'https://www.linkedin.com/in/no-name',
        active: true,
      },
    ])
  })

  it('drops a lead whose title says they left', () => {
    expect(extensionProfileIsFormer('Ada', 'ex-Acme engineer')).toBe(true)
    expect(extensionProfileIsFormer('Ada', 'ex–Acme engineer')).toBe(true)
    expect(extensionProfileIsFormer('Ada', 'Former engineer')).toBe(true)
    expect(extensionProfileIsFormer('Ada', 'Previously director')).toBe(true)
    expect(extensionProfileIsFormer('Ada', 'Expert at Acme')).toBe(false)
  })

  it('replaces an empty role or a role that is only the company', async () => {
    const { supabase, calls } = mockSupabase({
      inserted: [],
      contacts: [
        { id: 'ada', linkedin_url: 'https://www.linkedin.com/in/ada-lovelace', role: 'acme', company: 'Acme' },
        { id: 'grace', linkedin_url: 'https://www.linkedin.com/in/grace-hopper', role: '   ', company: 'Acme' },
        { id: 'alan', linkedin_url: 'https://www.linkedin.com/in/alan-turing', role: 'Mathematician', company: 'Acme' },
      ],
    })
    const saved = await saveExtensionProfiles(supabase, 'Acme', [
      { url: 'https://www.linkedin.com/in/ada-lovelace', name: 'Ada', title: 'Engineer' },
      { url: 'https://www.linkedin.com/in/grace-hopper', name: 'Grace', title: 'Director' },
      { url: 'https://www.linkedin.com/in/alan-turing', name: 'Alan', title: 'Scientist' },
    ])
    expect(saved).toEqual({ ok: true, added: 0, duplicates: 3 })
    expect(calls.filter((call) => call.op === 'update')).toEqual([
      { table: 'contacts', op: 'update', payload: { role: 'Engineer' }, options: undefined, eq: { id: 'ada' } },
      { table: 'contacts', op: 'update', payload: { role: 'Director' }, options: undefined, eq: { id: 'grace' } },
    ])
  })
})

describe('extension queue', () => {
  it('lists pending companies and opens the next Google search', async () => {
    const { supabase, calls } = mockSupabase({ companies })
    const listed = await listPendingCompanies(supabase)
    expect(listed).toEqual({
      ok: true,
      companies: [
        { id: ACME, name: 'Acme' },
        { id: BETA, name: 'Beta' },
      ],
    })

    const done = await completeCompanyAndNext(supabase, 'acme', '', 2)
    expect(done.ok).toBe(true)
    if (!done.ok || !done.next) throw new Error('expected the next company')
    expect(done.next).toEqual({ id: BETA, name: 'Beta', urls: companySearchPages('Beta', 2) })
    expect(done.next.urls).toEqual(googleSearchWindowHrefs('site:linkedin.com/in "Beta"', 2))
    expect(new URL(done.next.urls[0] ?? '').searchParams.get('start')).toBe('10')
    expect(new URL(done.next.urls[1] ?? '').searchParams.get('q')).toBe('site:linkedin.com/in "Beta"')
    const update = calls.find((call) => call.op === 'update')
    expect(update?.payload).toMatchObject({ status: 'done' })
    expect(typeof (update?.payload as { completed_at?: string }).completed_at).toBe('string')
  })

  it('returns 404 for a company that is not in the queue', async () => {
    const { supabase } = mockSupabase({ companies })
    const missing = await completeCompanyAndNext(supabase, 'Missing', '', 5)
    expect(missing).toEqual({ ok: false, error: 'Company not found.', status: 404 })
  })
})
