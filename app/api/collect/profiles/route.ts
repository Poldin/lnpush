import { NextResponse } from 'next/server'

import { countProfilesForCompany } from '../../../../lib/collectCompanies'
import { requireTeamMember } from '../member'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(request: Request) {
  const member = await requireTeamMember()
  if ('response' in member) return member.response

  const companyId = new URL(request.url).searchParams.get('companyId')?.trim() ?? ''
  if (!UUID.test(companyId)) {
    return NextResponse.json({ error: 'companyId must be a uuid.' }, { status: 400 })
  }

  const result = await countProfilesForCompany(member.supabase, companyId)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ profiles: result.profiles })
}