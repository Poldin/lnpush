import { collectProfiles, companyFromGoogleQuery, foundLabel, normalizeProfileHref, savedLabel } from './collect.js'

const HOST_ID = 'lnpush-collect-root'

let saving = false
let notice = null
const autoTried = new Set()

const host = document.createElement('div')
host.id = HOST_ID
const shadow = host.attachShadow({ mode: 'open' })
shadow.innerHTML = `
  <style>
    :host { all: initial; }
    .badge {
      position: fixed;
      right: 20px;
      bottom: 20px;
      z-index: 2147483647;
      max-width: 280px;
      box-sizing: border-box;
      padding: 10px 12px;
      border-radius: 16px;
      background: #111;
      color: #fff;
      font: 13px/1.35 ui-sans-serif, system-ui, sans-serif;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
    }
    .company {
      margin-bottom: 4px;
      color: #d0d0d0;
      font-size: 12px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .row { display: flex; align-items: center; gap: 8px; }
    button {
      font: inherit;
      font-weight: 650;
      border: 0;
      border-radius: 999px;
      padding: 4px 10px;
      background: #fff;
      color: #111;
      cursor: pointer;
    }
    button:disabled { opacity: 0.6; cursor: default; }
    .error { color: #ffb4b4; }
  </style>
  <div class="badge">
    <div class="company" hidden></div>
    <div class="row">
      <span class="label"></span>
      <button type="button">Save</button>
    </div>
  </div>
`

const companyEl = shadow.querySelector('.company')
const labelEl = shadow.querySelector('.label')
const buttonEl = shadow.querySelector('button')
buttonEl.addEventListener('click', () => {
  void saveCurrent()
})

function mount() {
  if (!host.isConnected) document.documentElement.append(host)
}

async function selectedCompany() {
  const quoted = companyFromGoogleQuery(new URL(location.href).searchParams.get('q') || '')
  if (quoted) return { company: quoted, quoted: true, companyId: '' }
  const stored = await chrome.storage.local.get(['companyName', 'companyId'])
  return {
    company: typeof stored.companyName === 'string' ? stored.companyName.trim() : '',
    quoted: false,
    companyId: typeof stored.companyId === 'string' ? stored.companyId : '',
  }
}

function scrapeHits() {
  const hits = []
  for (const anchor of document.querySelectorAll('a[href]')) {
    if (!(anchor instanceof HTMLAnchorElement) || anchor.closest(`#${HOST_ID}`)) continue
    const href = anchor.getAttribute('href') || ''
    if (!mightBeProfile(href)) continue
    const card = cardOf(anchor)
    const title = titleOf(card, anchor)
    hits.push({ href, title, snippet: snippetOf(card, title) })
  }
  return hits
}

function mightBeProfile(href) {
  if (/linkedin\.com\/in\//i.test(href)) return true
  if (!/\/url\?/i.test(href) && !href.startsWith('/url?')) return false
  try {
    const params = new URL(href, location.href).searchParams
    const target = params.get('q') || params.get('url') || ''
    return /linkedin\.com\/in\//i.test(target)
  } catch {
    return /linkedin\.com(?:%2F|\/)in(?:%2F|\/)/i.test(href)
  }
}

function cardOf(anchor) {
  let node = anchor
  for (let depth = 0; depth < 6 && node.parentElement; depth += 1) {
    const parent = node.parentElement
    if (parent === document.body || parent === document.documentElement) return node
    let profiles = 0
    for (const link of parent.querySelectorAll('a[href]')) {
      if (mightBeProfile(link.getAttribute('href') || '')) profiles += 1
      if (profiles > 1) return node
    }
    node = parent
  }
  return node
}

function titleOf(card, anchor) {
  const heading = card.querySelector('h3')
  return clean(heading?.innerText || anchor.innerText || '')
}

function snippetOf(card, title) {
  const lines = (card.innerText || '')
    .split('\n')
    .map((line) => clean(line))
    .filter((line) => line && line !== title && !/^https?:\/\//i.test(line))
  return lines.join(' ').slice(0, 500)
}

function clean(value) {
  return value.replace(/\s+/g, ' ').trim()
}

function linkedInCount(hits) {
  const seen = new Set()
  for (const hit of hits) {
    const url = normalizeProfileHref(hit.href)
    if (url) seen.add(url)
  }
  return seen.size
}

async function scan() {
  mount()
  const selected = await selectedCompany()
  if (saving) {
    return { ...selected, profiles: [], linkCount: 0 }
  }
  const hits = scrapeHits()
  const profiles = selected.company ? collectProfiles(hits, selected.company) : []
  const state = { ...selected, profiles, linkCount: linkedInCount(hits) }
  if (notice && notice.href === location.href && notice.company === selected.company && notice.count === profiles.length) {
    showResult(notice.text, selected.company, notice.error)
    return state
  }
  notice = null
  renderFound(state)
  const { autoSave } = await chrome.storage.local.get('autoSave')
  const key = `${location.href}|${selected.company}`
  if (autoSave && selected.company && profiles.length > 0 && !autoTried.has(key)) {
    autoTried.add(key)
    void saveCurrent()
  }
  return state
}

function renderFound(state) {
  companyEl.hidden = !state.company
  companyEl.textContent = state.company
  companyEl.title = state.company
  buttonEl.hidden = true
  buttonEl.disabled = false
  labelEl.classList.remove('error')
  if (!state.company) {
    labelEl.textContent = state.linkCount
      ? `${state.linkCount} LinkedIn links — pick a company in the popup`
      : 'No LinkedIn profiles on this page'
    return
  }
  labelEl.textContent = state.profiles.length === 0 ? '0 profiles found' : foundLabel(state.profiles.length)
  buttonEl.hidden = state.profiles.length === 0
}

function showResult(text, company, isError = false) {
  companyEl.hidden = !company
  companyEl.textContent = company
  companyEl.title = company
  labelEl.textContent = text
  labelEl.classList.toggle('error', isError)
  buttonEl.hidden = !isError
  buttonEl.disabled = false
  buttonEl.textContent = 'Save'
}

async function saveCurrent() {
  if (saving) return { ok: false, error: 'Already saving.' }
  saving = true
  try {
    const selected = await selectedCompany()
    const profiles = selected.company ? collectProfiles(scrapeHits(), selected.company) : []
    if (!selected.company) {
      showResult('Pick a company in the popup', '', true)
      return { ok: false, error: 'Pick a company first.' }
    }
    if (profiles.length === 0) {
      renderFound({ ...selected, profiles, linkCount: 0 })
      return { ok: false, error: 'No profiles to save.' }
    }
    buttonEl.disabled = true
    buttonEl.hidden = false
    labelEl.classList.remove('error')
    labelEl.textContent = 'Saving…'
    let result
    try {
      result = await chrome.runtime.sendMessage({ type: 'save', company: selected.company, profiles })
    } catch {
      result = { ok: false, error: 'Could not save.' }
    }
    if (!result?.ok) {
      const error = result?.error || 'Could not save.'
      notice = { href: location.href, company: selected.company, count: profiles.length, text: error, error: true }
      showResult(error, selected.company, true)
      buttonEl.hidden = false
      buttonEl.disabled = false
      return { ok: false, error }
    }
    const text = savedLabel(result.added, result.duplicates)
    notice = { href: location.href, company: selected.company, count: profiles.length, text, error: false }
    showResult(text, selected.company)
    return { ok: true, added: result.added, duplicates: result.duplicates }
  } finally {
    saving = false
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'state') {
    void scan().then((state) =>
      sendResponse({
        company: state.company,
        companyId: state.companyId,
        quoted: state.quoted,
        count: state.profiles.length,
      }),
    )
    return true
  }
  if (message?.type === 'save') {
    void saveCurrent().then(sendResponse)
    return true
  }
  return undefined
})

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || (!changes.companyName && !changes.companyId && !changes.autoSave)) return
  notice = null
  schedule()
})

let timer = 0
function schedule() {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    void scan()
  }, 350)
}

let href = location.href
window.setInterval(() => {
  if (location.href === href) return
  href = location.href
  notice = null
  schedule()
}, 1000)

window.addEventListener('popstate', () => {
  notice = null
  schedule()
})

const observer = new MutationObserver(() => schedule())
observer.observe(document.documentElement, { childList: true, subtree: true })
schedule()
