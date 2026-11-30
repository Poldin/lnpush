import { NextResponse } from 'next/server'

import { topFeedbackNotes } from '../../../../lib/feedback'
import { createServerSupabase } from '../../../../lib/supabase/server'
import { loadActiveTeam, memberForUser } from '../../../../lib/supabase/team'

export const dynamic = 'force-dynamic'

const SCAN_LIMIT = 1000

export async function GET() {
  const supabase = await createServerSupabase()
  const { data } = await supabase.auth.getUser()
  if (!data.user) return NextResponse.json({ error: 'Sign-in required.' }, { status: 401 })

  const team = await loadActiveTeam(supabase)
  const member = memberForUser(team, data.user)
  if (!member) return NextResponse.json({ error: 'This email is not on the team.' }, { status: 403 })

  const { data: rows, error } = await supabase
    .from('visit_feedback')
    .select('note, created_at')
    .order('created_at', { ascending: false })
    .limit(SCAN_LIMIT)
  if (error) return NextResponse.json({ error: 'Could not read notes.' }, { status: 400 })

  const notes = topFeedbackNotes((rows ?? []).map((row) => ({ note: row.note, createdAt: row.created_at })))
  return NextResponse.json({ notes })
}
