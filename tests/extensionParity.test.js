import { readFileSync } from 'node:fs'
import vm from 'node:vm'

import { describe, expect, it } from 'vitest'

import { parseLinkedInTitle } from '../lib/collector.ts'
import { linkedInProfileFromHref } from '../lib/googlePaste.ts'
import { classicCollectSource } from '../scripts/extension-collect-classic.mjs'
import {
  chooseRole,
  collectProfiles,
  companyFromGoogleQuery,
  isLinkedInPeopleQuery,
  normalizeProfileHref,
  parseResultTitle,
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

  it('keeps every linkedin profile, including former leads and results that never name the company', () => {
    expect(companyFromGoogleQuery('site:linkedin.com/in "GKN Automotive"')).toBe('GKN Automotive')
    expect(companyFromGoogleQuery('site:linkedin.com/in "Acme Corp" ("engineer" OR "sales")')).toBe('Acme Corp')
    expect(companyFromGoogleQuery('site:linkedin.com/in Acme')).toBeNull()
    expect(isLinkedInPeopleQuery('site:linkedin.com/in "GKN Automotive"')).toBe(true)
    expect(isLinkedInPeopleQuery('site:linkedin.com/in/ "GKN Automotive"')).toBe(true)
    expect(isLinkedInPeopleQuery('SITE:LinkedIn.com/IN "GKN Automotive"')).toBe(true)
    expect(isLinkedInPeopleQuery('site:linkedin.com/company "GKN Automotive"')).toBe(false)
    expect(isLinkedInPeopleQuery('site:linkedin.com/industry "GKN"')).toBe(false)
    expect(isLinkedInPeopleQuery('"GKN Automotive"')).toBe(false)

    expect(
      collectProfiles([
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
        {
          href: 'https://www.linkedin.com/company/acme',
          title: 'Acme | LinkedIn',
          snippet: 'Acme',
        },
      ]),
    ).toEqual([
      { url: 'https://www.linkedin.com/in/ada-lovelace', name: 'Ada Lovelace', title: 'Engineer', snippet: 'Engineer at Acme' },
      { url: 'https://www.linkedin.com/in/grace-hopper', name: 'Grace Hopper', title: 'Former Admiral', snippet: 'Previously at Acme' },
      { url: 'https://www.linkedin.com/in/alan-turing', name: 'Alan Turing', title: 'Mathematician', snippet: 'Bletchley' },
    ])
  })

  it('takes the job title from the headline, or from the snippet when the headline is only the company', () => {
    expect(chooseRole('Procurement Director - GKN', '', 'GKN')).toBe('Procurement Director')
    expect(chooseRole('Procurement Director - GKN', '', 'GKN Automotive')).toBe('Procurement Director')

    expect(
      collectProfiles(
        [
          {
            href: 'https://www.linkedin.com/in/nxp-person',
            title: 'Ada Lovelace - NXP Semiconductors | LinkedIn',
            snippet:
              'Director Product Management Secure Edge Identification at NXP Semiconductors · Director, Head of ...',
          },
          {
            href: 'https://www.linkedin.com/in/gkn-person',
            title: 'Grace Hopper - GKN Automotive',
            snippet: 'Procurement Director at GKN Automotive · Procurement and Logistics ...',
          },
        ],
        'NXP Semiconductors',
      )[0],
    ).toMatchObject({
      name: 'Ada Lovelace',
      title: 'Director Product Management Secure Edge Identification at NXP Semiconductors',
    })

    expect(
      collectProfiles(
        [
          {
            href: 'https://www.linkedin.com/in/gkn-person',
            title: 'Grace Hopper - GKN Automotive',
            snippet: 'Procurement Director at GKN Automotive · Procurement and Logistics ...',
          },
        ],
        'GKN Automotive',
      ),
    ).toEqual([
      {
        url: 'https://www.linkedin.com/in/gkn-person',
        name: 'Grace Hopper',
        title: 'Procurement Director at GKN Automotive',
        snippet: 'Procurement Director at GKN Automotive · Procurement and Logistics ...',
      },
    ])
  })
})

describe('classic content script', () => {
  it('is collect.js without import or export, on self.lnpushCollect', () => {
    const source = readFileSync(new URL('../extension/collect.js', import.meta.url), 'utf8')
    const classic = readFileSync(new URL('../extension/collect.classic.js', import.meta.url), 'utf8')
    expect(classic).toBe(classicCollectSource(source))
    expect(classic).not.toMatch(/\b(?:import|export)\b/)

    const sandbox = { self: {}, URL }
    vm.createContext(sandbox)
    vm.runInContext(classic, sandbox)
    expect(sandbox.collectProfiles).toBeUndefined()
    expect(sandbox.companyFromGoogleQuery).toBeUndefined()
    expect(sandbox.isLinkedInPeopleQuery).toBeUndefined()
    expect(sandbox.self.lnpushCollect.companyFromGoogleQuery('site:linkedin.com/in "GKN Automotive"')).toBe(
      'GKN Automotive',
    )
    expect(sandbox.self.lnpushCollect.normalizeProfileHref('https://de.linkedin.com/in/Klaus-M%C3%BCller/')).toBe(
      normalizeProfileHref('https://de.linkedin.com/in/Klaus-M%C3%BCller/'),
    )
  })
})
