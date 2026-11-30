// Built from collect.js. Chrome injects this file as a classic content script.
// Regenerate with: node scripts/extension-collect-classic.mjs

((() => {
  // URL normalization matches linkedInProfileFromHref in lib/googlePaste.ts.
  // tests/extensionParity.test.js locks the two together.
  // The content script loads extension/collect.classic.js, built from this file.
  
  function companyFromGoogleQuery(query) {
    const match = /"([^"]+)"/.exec(String(query ?? ''))
    const name = cleanText(match?.[1] ?? '')
    return name || null
  }
  
  function isLinkedInPeopleQuery(query) {
    return /site:\s*linkedin\.com\/in(?=$|[/?\s"'])/i.test(String(query ?? ''))
  }
  
  const ROLE_LIMIT = 120
  const ROLE_KEYWORD = /\b(?:director|manager|engineer|head|lead|vp|chief|specialist|buyer|procurement|developer|architect)\b|r&d/i
  
  function collectProfiles(hits, company) {
    const profiles = new Map()
    for (const hit of hits ?? []) {
      const title = typeof hit?.title === 'string' ? hit.title : ''
      const snippet = typeof hit?.snippet === 'string' ? hit.snippet : ''
      const url = normalizeProfileHref(typeof hit?.href === 'string' ? hit.href : '')
      if (!url) continue
      const parsed = parseResultTitle(title)
      const role = chooseRole(parsed.headline, snippet, company)
      const text = cleanText(snippet).slice(0, 500)
      const existing = profiles.get(url)
      if (!existing) {
        profiles.set(url, { url, name: parsed.fullName, title: role, snippet: text })
        continue
      }
      if (!existing.name && parsed.fullName) existing.name = parsed.fullName
      if (!existing.title && role) existing.title = role
      if (!existing.snippet && text) existing.snippet = text
    }
    return [...profiles.values()]
  }
  
  function chooseRole(headline, snippet, company) {
    const fromTitle = roleFromHeadline(headline, company)
    const picked = fromTitle || roleFromSnippet(snippet) || cleanText(headline)
    return clipRole(picked)
  }
  
  function parseResultTitle(title) {
    let text = cleanText(title).slice(0, 300)
    text = text.replace(/\s*(?:\||[-–—])\s*linkedin\s*$/i, '').trim()
    if (!text || /^linkedin$/i.test(text)) return { fullName: '', headline: '' }
    const dash = text.match(/^(.+?)\s+[-–—]\s+(.+)$/)
    if (dash?.[1] && dash[2]) return { fullName: dash[1].trim(), headline: dash[2].trim() }
    const pipe = text.match(/^(.+?)\s+\|\s+(.+)$/)
    if (pipe?.[1] && pipe[2]) return { fullName: pipe[1].trim(), headline: pipe[2].trim() }
    return { fullName: text, headline: '' }
  }
  
  function normalizeProfileHref(rawHref) {
    const href = decodeHtmlEntities(String(rawHref ?? '')).trim()
    if (!href || href.startsWith('#')) return null
    const unwrapped = unwrapGoogleRedirect(href)
    if (!unwrapped) return null
    return profileUrlFromAbsolute(unwrapped)
  }
  
  function roleFromHeadline(headline, company) {
    const text = cleanText(headline)
    if (!text) return ''
    const parts = text
      .split(/\s+(?:[-–—]|[|])\s+/)
      .map((part) => cleanText(part))
      .filter(Boolean)
    if (parts.length === 0) return ''
    const kept = parts.filter((part) => !sameCompany(part, company))
    if (kept.length === 0) return ''
    if (kept.length === parts.length) return text
    return kept.join(' - ')
  }
  
  function roleFromSnippet(snippet) {
    const first = cleanText(String(snippet ?? '').split(/\s*[·•]\s*/)[0] ?? '')
    if (!first) return ''
    if (/\sat\s/i.test(first) || ROLE_KEYWORD.test(first)) return first
    return ''
  }
  
  function sameCompany(part, company) {
    const left = cleanText(part).toLowerCase()
    const right = cleanText(company).toLowerCase()
    if (!left || !right) return false
    return left === right || right.startsWith(`${left} `) || left.startsWith(`${right} `)
  }
  
  function clipRole(value) {
    const text = cleanText(value)
    if (!text) return ''
    return text.length <= ROLE_LIMIT ? text : text.slice(0, ROLE_LIMIT).trim()
  }
  
  function cleanText(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim()
  }
  
  function unwrapGoogleRedirect(href) {
    const absolute = absolutize(href)
    if (!absolute) return null
    let parsed
    try {
      parsed = new URL(absolute)
    } catch {
      return null
    }
    if (isGoogleRedirect(parsed)) {
      const target = (parsed.searchParams.get('q') || parsed.searchParams.get('url') || '').trim()
      if (!target) return null
      let inner
      try {
        inner = new URL(target)
      } catch {
        return null
      }
      if (isIgnoredGoogle(inner)) return null
      return inner.toString()
    }
    if (isIgnoredGoogle(parsed)) return null
    return parsed.toString()
  }
  
  function profileUrlFromAbsolute(raw) {
    let parsed
    try {
      parsed = new URL(raw)
    } catch {
      return null
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (!linkedInHostOk(parsed.hostname)) return null
    const parts = parsed.pathname.split('/').filter(Boolean)
    if (parts[0]?.toLowerCase() !== 'in') return null
    return toCollectorUrl(parsed.toString())
  }
  
  function toCollectorUrl(raw) {
    const trimmed = String(raw ?? '').trim()
    if (!trimmed) return null
    let parsed
    try {
      parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
    } catch {
      return null
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    const host = parsed.hostname.toLowerCase()
    if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return null
    const parts = parsed.pathname.split('/').filter(Boolean)
    const inIndex = parts.findIndex((part) => part.toLowerCase() === 'in')
    if (inIndex < 0 || inIndex + 1 >= parts.length) return null
    const slug = canonicalSlug(parts[inIndex + 1] ?? '')
    if (!slug) return null
    return `https://www.linkedin.com/in/${slug}`
  }
  
  function canonicalSlug(segment) {
    let decoded = segment
    try {
      decoded = decodeURIComponent(segment)
    } catch {
      decoded = segment
    }
    const lower = decoded.trim().toLowerCase()
    if (!lower || lower === '.' || lower === '..') return ''
    return encodeURIComponent(lower).toLowerCase()
  }
  
  function linkedInHostOk(hostname) {
    const host = hostname.toLowerCase().replace(/\.$/, '')
    return host === 'linkedin.com' || /^[a-z]{2,3}\.linkedin\.com$/.test(host)
  }
  
  function isGoogleRedirect(parsed) {
    return isGoogleSearchHost(parsed.hostname) && (parsed.pathname === '/url' || parsed.pathname === '/url/')
  }
  
  function isIgnoredGoogle(parsed) {
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    if (host === 'googleusercontent.com' || host.endsWith('.googleusercontent.com')) return true
    if (host === 'translate.google' || host.startsWith('translate.google.') || host.includes('.translate.google.')) return true
    if (host === 'webcache.googleusercontent.com') return true
    return isGoogleSearchHost(parsed.hostname)
  }
  
  function isGoogleSearchHost(hostname) {
    const host = hostname.toLowerCase().replace(/^www\./, '')
    return host === 'google.com' || /^google\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(host)
  }
  
  function absolutize(href) {
    const value = href.trim()
    if (!value) return null
    if (value.startsWith('//')) return `https:${value}`
    if (value.startsWith('/')) return `https://www.google.com${value}`
    if (/^https?:\/\//i.test(value)) return value
    if (/^(?:[a-z]{2,3}\.)?linkedin\.com\//i.test(value)) return `https://${value}`
    return null
  }
  
  function decodeHtmlEntities(value) {
    return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body) => {
      if (body.startsWith('#')) {
        const hex = body[1] === 'x' || body[1] === 'X'
        const code = hex ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10)
        if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return entity
        try {
          return String.fromCodePoint(code)
        } catch {
          return entity
        }
      }
      const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
      return named[body.toLowerCase()] ?? entity
    })
  }
  self.lnpushCollect = {
    companyFromGoogleQuery,
    isLinkedInPeopleQuery,
    collectProfiles,
    parseResultTitle,
    normalizeProfileHref,
  }
})())
