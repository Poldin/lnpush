import { describe, expect, it } from 'vitest'

import {
  ELENCO_DEPTH,
  companiesFromSearchParams,
  elencoPath,
  selectionNeedsFullCompanies,
} from '../lib/elenco'

describe('elenco company fetch', () => {
  it('keeps a depth of 40 profiles per company on the default list', () => {
    expect(ELENCO_DEPTH).toBe(40)
  })

  it('reads company names from the existing filter params', () => {
    const params = new URLSearchParams()
    params.append('companies', ' ABB E-mobility ')
    params.append('company', 'Leonardo')
    params.append('aziende', '__nessuna__')
    params.append('companies', 'Leonardo')
    expect(companiesFromSearchParams(params)).toEqual(['Leonardo', 'ABB E-mobility'])
    expect(elencoPath(['ABB E-mobility', 'Leonardo'])).toBe('/api/elenco?companies=ABB+E-mobility&companies=Leonardo')
    expect(elencoPath([])).toBe('/api/elenco')
  })

  it('asks for every rank only when a picked company is not fully in the default slice', () => {
    const profiles = { Alfa: 27, Leonardo: 305 }
    expect(selectionNeedsFullCompanies([], profiles)).toBe(false)
    expect(selectionNeedsFullCompanies(['Alfa'], profiles)).toBe(false)
    expect(selectionNeedsFullCompanies(['Alfa', 'Leonardo'], profiles)).toBe(true)
    expect(selectionNeedsFullCompanies(['Missing'], profiles)).toBe(true)
    expect(selectionNeedsFullCompanies(['Alfa'], undefined)).toBe(true)
  })
})
