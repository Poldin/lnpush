import { NextResponse } from 'next/server'

import { loadConfigFile } from '../../../lib/data'
import { todayIso } from '../../../lib/dates'
import { companiesFromSearchParams } from '../../../lib/elenco'
import { buildMemberList, hiddenContactIds, resolveHotCompany, weekStartIso, type CompanyScore } from '../../../lib/listOrder'
import { createServerSupabase } from '../../../lib/supabase/server'
import {
  loadActiveTeam,
  loadElencoClicks,
  loadElencoCompanyStats,
  loadElencoContacts,
  loadHotWeeks,
  memberForUser,
} from '../../../lib/supabase/team'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const supabase = await createServerSupabase()
    const { data } = await supabase.auth.getUser()
    if (!data.user) return NextResponse.json({ error: 'Sign-in required.' }, { status: 401 })

    const config = loadConfigFile()
    const teamRows = await loadActiveTeam(supabase)
    const member = memberForUser(teamRows, data.user)
    if (!member) return NextResponse.json({ error: 'This email is not on the team.' }, { status: 403 })

    const requested = companiesFromSearchParams(new URL(request.url).searchParams)
    const now = new Date()
    const [stats, contacts, clicks, forced] = await Promise.all([
      loadElencoCompanyStats(supabase),
      loadElencoContacts(supabase, config.technicalGroupPattern, requested),
      loadElencoClicks(supabase, member.id, now),
      loadHotWeeks(supabase),
    ])
    const scores: CompanyScore[] = stats.map((stat) => ({ name: stat.company, profiles: stat.profiles, clicks: stat.clicks }))
    const hotCompany = resolveHotCompany(weekStartIso(config.timezone, now), scores, forced)
    const isoDate = todayIso(config.timezone, now)
    const cards = buildMemberList(contacts, clicks, member.id, isoDate, now, hotCompany)
    const contactLabels = Object.fromEntries(
      cards.map((card) => [
        card.id,
        { name: card.name, role: card.role, company: card.company, linkedinUrl: card.linkedinUrl },
      ]),
    )
    const companies = stats.map((stat) => stat.company).sort((left, right) => left.localeCompare(right, 'it'))
    const companyProfiles = Object.fromEntries(stats.map((stat) => [stat.company, stat.profiles]))
    return NextResponse.json({
      isoDate,
      timezone: config.timezone,
      memberId: member.id,
      memberName: member.name,
      cards,
      companies,
      companyProfiles,
      openedContactIds: hiddenContactIds(clicks, member.id, now),
      hotCompany,
      contactLabels,
      beforeStart: false,
      startLabel: '',
      cooldownDays: 0,
      maxMembersPerContact: 0,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The list is unavailable.'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
