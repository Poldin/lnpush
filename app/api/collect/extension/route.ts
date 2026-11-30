import { NextResponse } from 'next/server'

import {
  authorizeExtension,
  completeCompanyAndNext,
  extensionCorsHeaders,
  extensionOriginDecision,
  listPendingCompanies,
  parseExtensionPost,
  saveExtensionProfiles,
} from '../../../../lib/extensionCollect'
import { createServiceSupabase } from '../../../../lib/supabase/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

function json(origin: string | null, body: unknown, status = 200) {
  const headers = new Headers({ 'Cache-Control': 'private, no-store' })
  if (origin) {
    for (const [key, value] of Object.entries(extensionCorsHeaders(origin))) headers.set(key, value)
  }
  return NextResponse.json(body, { status, headers })
}

export async function OPTIONS(request: Request) {
  const decision = extensionOriginDecision(request.headers.get('origin'))
  if (!decision.allow) return new NextResponse(null, { status: 403, headers: { 'Cache-Control': 'private, no-store' } })
  const headers = new Headers({ 'Cache-Control': 'private, no-store' })
  if (decision.origin) {
    for (const [key, value] of Object.entries(extensionCorsHeaders(decision.origin))) headers.set(key, value)
  }
  return new NextResponse(null, { status: 204, headers })
}

async function authorized(request: Request) {
  const decision = extensionOriginDecision(request.headers.get('origin'))
  if (!decision.allow) return { response: json(null, { error: 'Origin is not allowed.' }, 403) }
  const supabase = createServiceSupabase()
  if (!supabase) return { response: json(decision.origin, { error: 'SUPABASE_SERVICE_ROLE_KEY is not configured.' }, 503) }
  const auth = await authorizeExtension(request, supabase)
  if (!auth.ok) return { response: json(decision.origin, { error: auth.error }, auth.status) }
  return { supabase, origin: decision.origin }
}

export async function GET(request: Request) {
  const auth = await authorized(request)
  if ('response' in auth) return auth.response
  const listed = await listPendingCompanies(auth.supabase)
  if (!listed.ok) return json(auth.origin, { error: listed.error }, listed.status)
  return json(auth.origin, { companies: listed.companies })
}

export async function POST(request: Request) {
  const auth = await authorized(request)
  if ('response' in auth) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json(auth.origin, { error: 'Expected JSON.' }, 400)
  }
  const parsed = parseExtensionPost(body)
  if (!parsed.ok) return json(auth.origin, { error: parsed.error }, 400)

  if (parsed.kind === 'done') {
    const done = await completeCompanyAndNext(auth.supabase, parsed.company, parsed.companyId, parsed.pages)
    if (!done.ok) return json(auth.origin, { error: done.error }, done.status)
    return json(auth.origin, { next: done.next })
  }

  const saved = await saveExtensionProfiles(auth.supabase, parsed.company, parsed.profiles)
  if (!saved.ok) return json(auth.origin, { error: saved.error }, saved.status)
  return json(auth.origin, { added: saved.added, duplicates: saved.duplicates })
}
