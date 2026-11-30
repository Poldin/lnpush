import { NO_COMPANIES } from './companies'

/** Default list keeps this many profiles from each company (company_rank). */
export const ELENCO_DEPTH = 40

export function cleanCompanyName(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export function companiesFromSearchParams(params: URLSearchParams): string[] {
  return uniqueCompanies([...params.getAll('company'), ...params.getAll('companies'), ...params.getAll('aziende')])
}

export function uniqueCompanies(values: string[]): string[] {
  const seen = new Set<string>()
  const names: string[] = []
  for (const value of values) {
    const name = cleanCompanyName(value)
    if (!name || name === NO_COMPANIES || seen.has(name)) continue
    seen.add(name)
    names.push(name)
  }
  return names
}

export function selectionNeedsFullCompanies(
  picked: string[],
  profiles: Record<string, number> | undefined,
  depth = ELENCO_DEPTH,
): boolean {
  if (picked.length === 0) return false
  if (!profiles) return true
  return picked.some((company) => {
    const count = profiles[company]
    return count == null || count > depth
  })
}

export function elencoPath(companies: string[]): string {
  const params = new URLSearchParams()
  for (const company of companies) params.append('companies', company)
  const query = params.toString()
  return query ? `/api/elenco?${query}` : '/api/elenco'
}
