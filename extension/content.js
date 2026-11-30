(() => {
const { collectProfiles, companyFromGoogleQuery, isLinkedInPeopleQuery } = self.lnpushCollect

const HOST_ID = 'lnpush-collect-root'
const BATCH = 100

let sessionUntil = 0
let pageKey = ''
const sent = new Set()
let running = false
let again = false
let retries = 0
let pauseUntil = 0
let timer = 0
let retryTimer = 0
let host = null

function sessionActive() {
  return sessionUntil > Date.now()
}

async function loadSession() {
  const stored = await chrome.storage.local.get('sessionUntil')
  sessionUntil = typeof stored.sessionUntil === 'number' ? stored.sessionUntil : 0
}

function queryOf() {
  try {
    return new URL(location.href).searchParams.get('q') || ''
  } catch {
    return ''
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
  const headingLines = new Set(
    (card.querySelector('h3')?.innerText || title || '')
      .split('\n')
      .map((line) => clean(line))
      .filter(Boolean),
  )
  if (title) headingLines.add(title)
  const lines = (card.innerText || '')
    .split('\n')
    .map((line) => clean(line))
    .filter((line) => line && !headingLines.has(line) && !isChromeLine(line))
  return lines.join(' ').slice(0, 500)
}

function isChromeLine(line) {
  if (/^https?:\/\//i.test(line)) return true
  if (isBreadcrumb(line)) return true
  if (/^linkedin\s*[·•∙|]\s+\S/i.test(line)) return true
  if (/^(?:about\s+)?[\d,.]+\+?\s*[km]?\s+followers\b/i.test(line)) return true
  return false
}

function isBreadcrumb(line) {
  if (!/(?:^|\s)(?:[a-z0-9-]+\.)?linkedin\.com\b/i.test(line)) return false
  if (/[›»>]/.test(line)) return true
  return /^[\w.-]*linkedin\.com(?:\/\S*)?$/i.test(line)
}

function clean(value) {
  return value.replace(/\s+/g, ' ').trim()
}

async function collectAndSend() {
  if (!sessionActive() || Date.now() < pauseUntil) return
  const query = queryOf()
  if (!isLinkedInPeopleQuery(query)) return
  const company = companyFromGoogleQuery(query)
  if (!company) return

  const key = `${query}\n${company}`
  if (key !== pageKey) {
    pageKey = key
    sent.clear()
    retries = 0
    pauseUntil = 0
  }

  const batchKey = pageKey
  const fresh = collectProfiles(scrapeHits(), company).filter((profile) => !sent.has(profile.url))
  if (fresh.length === 0) return
  for (const profile of fresh) sent.add(profile.url)

  for (let index = 0; index < fresh.length; index += BATCH) {
    const batch = fresh.slice(index, index + BATCH)
    if (pageKey !== batchKey || !sessionActive()) {
      for (const profile of fresh.slice(index)) sent.delete(profile.url)
      return
    }
    let result = null
    try {
      result = await chrome.runtime.sendMessage({ type: 'save', company, profiles: batch })
    } catch {
      result = null
    }
    if (pageKey !== batchKey) return
    if (!result?.ok) {
      for (const profile of fresh.slice(index)) sent.delete(profile.url)
      if (result?.stopped || !sessionActive()) return
      scheduleRetry()
      return
    }
  }
  retries = 0
  pauseUntil = 0
  window.clearTimeout(retryTimer)
}

async function flush() {
  if (running) {
    again = true
    return
  }
  running = true
  try {
    do {
      again = false
      await collectAndSend()
    } while (again)
  } finally {
    running = false
  }
}

function schedule() {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    void flush()
  }, 400)
}

function scheduleRetry() {
  retries += 1
  const wait = retries > 3 ? 60000 : 8000
  pauseUntil = Date.now() + wait
  window.clearTimeout(retryTimer)
  retryTimer = window.setTimeout(() => {
    pauseUntil = 0
    void flush()
  }, wait)
}

function showBanner() {
  if (host?.isConnected) return
  host = document.createElement('div')
  host.id = HOST_ID
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      button {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        z-index: 2147483647;
        margin: 0;
        padding: 8px 16px;
        border: 0;
        background: #111;
        color: #fff;
        font: 13px/1.35 ui-sans-serif, system-ui, sans-serif;
        text-align: center;
        cursor: pointer;
      }
      button:disabled { cursor: default; }
    </style>
    <button type="button">lnpush: time's up. Click to restart the 30-min countdown.</button>
  `
  const button = shadow.querySelector('button')
  button.addEventListener('click', () => {
    button.disabled = true
    void chrome.runtime
      .sendMessage({ type: 'start' })
      .then((result) => {
        if (!result?.ok) {
          button.disabled = false
          return
        }
        hideBanner()
        return flush()
      })
      .catch(() => {
        button.disabled = false
      })
  })
  document.documentElement.append(host)
}

function hideBanner() {
  host?.remove()
  host = null
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'expired') return undefined
  void loadSession().then(() => {
    if (!sessionActive()) showBanner()
    sendResponse({ ok: true })
  })
  return true
})

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  if (changes.sessionUntil) {
    const next = changes.sessionUntil.newValue
    sessionUntil = typeof next === 'number' ? next : 0
    if (sessionActive()) {
      hideBanner()
      retries = 0
      pauseUntil = 0
      window.clearTimeout(retryTimer)
      schedule()
    }
  }
  if (changes.apiKey && sessionActive()) {
    retries = 0
    pauseUntil = 0
    window.clearTimeout(retryTimer)
    schedule()
  }
})

let href = location.href
window.setInterval(() => {
  if (location.href === href) return
  href = location.href
  if (!sessionActive()) return
  retries = 0
  pauseUntil = 0
  schedule()
}, 1000)

window.addEventListener('popstate', () => {
  if (!sessionActive()) return
  retries = 0
  pauseUntil = 0
  schedule()
})

const observer = new MutationObserver((records) => {
  if (!sessionActive()) return
  for (const record of records) {
    if (record.addedNodes.length === 0) continue
    schedule()
    return
  }
})
observer.observe(document.documentElement, { childList: true, subtree: true })

void loadSession().then(() => {
  if (sessionActive()) schedule()
})
})()
