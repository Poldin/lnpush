import { NextResponse } from 'next/server'

import { parseClickId, parseFeedbackNote, parseFeedbackRating } from '../../../lib/feedback'
import { createServerSupabase } from '../../../lib/supabase/server'
import { loadActiveTeam, memberForUser } from '../../../lib/supabase/team'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Expected JSON.' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Expected a JSON object.' }, { status: 400 })
  }

  const record = body as Record<string, unknown>
  const contactId = typeof record.contactId === 'string' ? record.contactId : ''
  const rating = parseFeedbackRating(record.rating)
  if (!UUID.test(contactId)) return NextResponse.json({ error: 'Missing contact.' }, { status: 400 })
  if (!rating) return NextResponse.json({ error: 'Missing rating.' }, { status: 400 })

  const clickId =
    record.clickId == null || record.clickId === ''
      ? null
      : parseClickId(record.clickId)
  if (record.clickId != null && record.clickId !== '' && clickId == null) {
    return NextResponse.json({ error: 'Bad click.' }, { status: 400 })
  }

  const supabase = await createServerSupabase()
  const { data } = await supabase.auth.getUser()
  if (!data.user) return NextResponse.json({ error: 'Sign-in required.' }, { status: 401 })

  const team = await loadActiveTeam(supabase)
  const member = memberForUser(team, data.user)
  if (!member) return NextResponse.json({ error: 'This email is not on the team.' }, { status: 403 })

  const { error } = await supabase.from('visit_feedback').insert({
    click_id: clickId,
    contact_id: contactId,
    team_member_id: member.id,
    rating,
    note: parseFeedbackNote(record.note),
  })
  if (error) return NextResponse.json({ error: 'Could not save the feedback.' }, { status: 400 })
  return NextResponse.json({ ok: true })
}
