const DEFAULT_BASE = 'https://lnpush.vercel.app'

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return undefined
  if (message.type === 'companies') {
    void listCompanies().then(sendResponse)
    return true
  }
  if (message.type === 'save') {
    void saveProfiles(message.company, message.profiles).then(sendResponse)
    return true
  }
  if (message.type === 'done') {
    void markDone(message).then(sendResponse)
    return true
  }
  return undefined
})

async function listCompanies() {
  const result = await api('GET')
  if (!result.ok) return result
  const companies = Array.isArray(result.data.companies) ? result.data.companies : []
  return { ok: true, companies }
}

async function saveProfiles(company, profiles) {
  if (typeof company !== 'string' || !company.trim()) return { ok: false, error: 'Pick a company first.' }
  if (!Array.isArray(profiles) || profiles.length === 0) return { ok: false, error: 'No profiles to save.' }
  const result = await api('POST', { company: company.trim(), profiles: profiles.slice(0, 100) })
  if (!result.ok) return result
  return {
    ok: true,
    added: numberOrZero(result.data.added),
    duplicates: numberOrZero(result.data.duplicates),
  }
}

async function markDone(message) {
  const company = typeof message.company === 'string' ? message.company.trim() : ''
  const companyId = typeof message.companyId === 'string' ? message.companyId : ''
  const pages = message.pages
  if (!company && !companyId) return { ok: false, error: 'Pick a company first.' }
  const result = await api('POST', { action: 'done', company, companyId, pages })
  if (!result.ok) return result
  const next = result.data.next && typeof result.data.next === 'object' ? result.data.next : null
  if (next?.id && next?.name) {
    await chrome.storage.local.set({ companyId: next.id, companyName: next.name })
  }
  const urls = Array.isArray(next?.urls) ? next.urls.filter((url) => typeof url === 'string') : []
  if (urls.length === 0) return { ok: true, next: next ? { id: next.id, name: next.name } : null, opened: false }
  try {
    // Server order is highest page first, matching /collect. The first tab is the active one, so page 1 goes first.
    await chrome.windows.create({ url: [...urls].reverse(), focused: true })
  } catch {
    return {
      ok: true,
      next: { id: next.id, name: next.name },
      opened: false,
      error: 'Marked done, but Chrome did not open the next search.',
    }
  }
  return { ok: true, next: { id: next.id, name: next.name }, opened: true }
}

async function api(method, body) {
  const { apiBase, apiKey } = await settings()
  if (!apiKey) return { ok: false, error: 'Add the API key in the extension options.' }
  let response
  try {
    response = await fetch(`${apiBase}/api/collect/extension`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    return { ok: false, error: 'Could not reach lnpush. Check the API address in the extension options.' }
  }
  let data = {}
  try {
    data = await response.json()
  } catch {
    data = {}
  }
  if (!response.ok) return { ok: false, error: typeof data.error === 'string' ? data.error : 'Request failed.' }
  return { ok: true, data }
}

async function settings() {
  const stored = await chrome.storage.local.get(['apiBase', 'apiKey'])
  return {
    apiBase: cleanBase(stored.apiBase) || DEFAULT_BASE,
    apiKey: typeof stored.apiKey === 'string' ? stored.apiKey.trim() : '',
  }
}

function cleanBase(value) {
  if (typeof value !== 'string' || !value.trim()) return ''
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
    return url.origin
  } catch {
    return ''
  }
}

function numberOrZero(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}
