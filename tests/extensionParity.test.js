import { describe, expect, it } from 'vitest'

import { parseLinkedInTitle } from '../lib/collector.ts'
import { linkedInProfileFromHref } from '../lib/googlePaste.ts'
import {
  collectProfiles,
  companyFromGoogleQuery,
  foundLabel,
  keepProfile,
  normalizeProfileHref,
  parseResultTitle,
  savedLabel,
} from '../extension/collect.js'

const hrefs = [
  'https://www.linkedin.com/in/ada-lovelace/?trk=public_profile#about',
  'https://www.google.com/url?q=https%3A%2F%2Fit.linkedin.com%2Fin%2Fgrace-hopper%2F&sa=U&ved=2ah',
  '/url?q=https%3A%2F%2Fde.linkedin.com%2Fin%2FKlaus-M%25C3%25BCller%2F&sa=U',
  'https://www.google.com/url?q=https://www.linkedin.com/in/marie-curie/&sa=U',
  'https://www.google.com/url?q=https%3A%2F%2Fwww.linkedin.com%2Fin%2FJane-Doe%2F&amp;sa=U',
  'https://www.linkedin.com/in/katherine-johnson',
  'https://m.linkedin.com/in/mobile-only',
  'https://abcd.linkedin.com/in/too-long',
  'https://www.linkedin.com/company/acme',
  'https://www.linkedin.com/company/acme/in/someone',
  'https://webcache.googleusercontent.com/search?q=cache:https://www.linkedin.com/in/cached-person',
  'https://translate.google.com/translate?u=https://www.linkedin.com/in/translated-person',
  'https://www.google.com/search?q=linkedin',
  'it.linkedin.com/in/Ada-Lovelace/',
]

describe('extension profile parser', () => {
  it('normalizes the same hrefs as the /collect paste parser', () => {
    for (const href of hrefs) {
      expect(normalizeProfileHref(href), href).toBe(linkedInProfileFromHref(href))
    }
  })

  it('reads the same name and headline as the paste parser', () => {
    const titles = [
      'Ada Lovelace - Engineer | LinkedIn',
      'Grace Hopper - Admiral - LinkedIn',
      'Klaus Müller – Einkauf | LinkedIn',
      'Marie Curie | Physicist | LinkedIn',
      'Alan Turing',
      'LinkedIn',
    ]
    for (const title of titles) {
      expect(parseResultTitle(title), title).toEqual(parseLinkedInTitle(title))
    }
  })

  it('keeps a result only when the company is mentioned and the person is not former', () => {
    expect(companyFromGoogleQuery('site:linkedin.com/in "Acme Corp" ("engineer" OR "sales")')).toBe('Acme Corp')
    expect(companyFromGoogleQuery('site:linkedin.com/in Acme')).toBeNull()
    expect(keepProfile('Acme', 'Ada Lovelace - Engineer | LinkedIn', 'Works at Acme')).toBe(true)
    expect(keepProfile('Acme', 'Ada Lovelace - Engineer at Acme | LinkedIn', '')).toBe(true)
    expect(keepProfile('acme', 'Ada Lovelace - Engineer | LinkedIn', 'at ACME')).toBe(true)
    expect(keepProfile('Acme', 'Ada Lovelace - Expert at Acme | LinkedIn', '')).toBe(true)
    expect(keepProfile('Acme', 'Ada Lovelace - Engineer | LinkedIn', 'NotAcme labs')).toBe(false)
    expect(keepProfile('Acme', 'Ada Lovelace - ex-Acme engineer | LinkedIn', 'Acme')).toBe(false)
    expect(keepProfile('Acme', 'Ada Lovelace - Former engineer | LinkedIn', 'Acme')).toBe(false)
    expect(keepProfile('Acme', 'Ada Lovelace - Engineer | LinkedIn', 'Previously at Acme')).toBe(false)
    expect(keepProfile('Acme (Italy)', 'Ada - Lead | LinkedIn', 'Acme (Italy) team')).toBe(true)
    expect(keepProfile('', 'Ada - Engineer at Acme | LinkedIn', 'Acme')).toBe(false)

    expect(
      collectProfiles(
        [
          {
            href: 'https://www.google.com/url?q=https%3A%2F%2Fit.linkedin.com%2Fin%2FAda-Lovelace%2F%3Ftrk%3D1&sa=U',
            title: 'Ada Lovelace - Engineer | LinkedIn',
            snippet: 'Engineer at Acme',
          },
          {
            href: 'https://www.linkedin.com/in/grace-hopper',
            title: 'Grace Hopper - Former Admiral | LinkedIn',
            snippet: 'Previously at Acme',
          },
          {
            href: 'https://www.linkedin.com/in/alan-turing',
            title: 'Alan Turing - Mathematician | LinkedIn',
            snippet: 'Bletchley',
          },
          {
            href: 'https://it.linkedin.com/in/Ada-Lovelace/?trk=dup',
            title: 'Ada Lovelace - Engineer | LinkedIn',
            snippet: 'Engineer at Acme',
          },
        ],
        'Acme',
      ),
    ).toEqual([{ url: 'https://www.linkedin.com/in/ada-lovelace', name: 'Ada Lovelace', title: 'Engineer' }])

    expect(foundLabel(12)).toBe('12 profiles found –')
    expect(foundLabel(1)).toBe('1 profile found –')
    expect(savedLabel(12, 5)).toBe('Saved 12 new, 5 duplicates')
    expect(savedLabel(1, 1)).toBe('Saved 1 new, 1 duplicate')
  })
})
