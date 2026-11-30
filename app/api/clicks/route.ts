import { NextResponse } from 'next/server'

import { parseClickId } from '../../../lib/feedback'
import { createServerSupabase } from '../../../lib/supabase/server'
import { loadRoster, memberForUser } from '../../../lib/supabase/team'
import { loadConfigFile } from '../../../lib/data'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  let contactId = ''
  try {
    const body = JSON.parse(await request.text()) as { contactId?: unknown }
    contactId = typeof body.contactId === 'string' ? body.contactId : ''
  } catch {
    contactId = ''
  }
  if (!contactId) return NextResponse.json({ error: 'Missing contact.' }, { status: 400 })

  const supabase = await createServerSupabase()
  const { data } = await supabase.auth.getUser()
  if (!data.user) return NextResponse.json({ error: 'Sign-in required.' }, { status: 401 })

  const config = loadConfigFile()
  const roster = await loadRoster(supabase, config.technicalGroupPattern)
  const member = memberForUser(roster.teamRows, data.user)
  if (!member) return NextResponse.json({ error: 'This email is not on the team.' }, { status: 403 })

  const { data: inserted, error } = await supabase
    .from('clicks')
    .insert({ team_member_id: member.id, contact_id: contactId })
    .select('id')
    .single()
  if (error) return NextResponse.json({ error: 'Could not save the opening.' }, { status: 400 })
  const id = parseClickId(inserted?.id)
  return NextResponse.json(id == null ? { ok: true } : { ok: true, id })
}
