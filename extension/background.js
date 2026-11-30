const DEFAULT_BASE = 'https://lnpush.vercel.app'
const SESSION_MS = 30 * 60 * 1000
const EXPIRE = 'lnpush-expire'
const TICK = 'lnpush-tick'
const NOTICE = 'lnpush-time-up'

let tail = Promise.resolve()

function enqueue(task) {
  const run = tail.then(task, task)
  tail = run.then(
    () => {},
    () => {},
  )
  return run
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return undefined
  if (message.type === 'start') {
    void enqueue(startSession).then(sendResponse)
    return true
  }
  if (message.type === 'stop') {
    void enqueue(stopSession).then(sendResponse)
    return true
  }
  if (message.type === 'save') {
    void saveProfiles(message.company, message.profiles).then(sendResponse)
    return true
  }
  return undefined
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === EXPIRE) void enqueue(expireSession)
  if (alarm.name === TICK) void enqueue(tick)
})

chrome.notifications.onClicked.addListener((id) => {
  if (id !== NOTICE) return
  void enqueue(startSession)
})

chrome.notifications.onButtonClicked.addListener((id) => {
  if (id !== NOTICE) return
  void enqueue(startSession)
})

chrome.runtime.onInstalled.addListener(() => {
  void enqueue(async () => {
    await chrome.storage.local.remove(['companyId', 'companyName', 'pages', 'autoSave'])
    await syncSession()
  })
})

void enqueue(syncSession)

async function startSession() {
  const until = Date.now() + SESSION_MS
  await chrome.storage.local.set({ sessionUntil: until })
  await chrome.notifications.clear(NOTICE)
  await arm(until)
  return { ok: true, until }
}

async function stopSession() {
  await chrome.storage.local.remove('sessionUntil')
  await chrome.notifications.clear(NOTICE)
  await disarm()
  return { ok: true }
}

async function syncSession() {
  const until = await readUntil()
  if (until == null) {
    await disarm()
    return
  }
  if (until <= Date.now()) {
    await expireSession()
    return
  }
  await arm(until)
}

async function expireSession() {
  const until = await readUntil()
  if (until == null) {
    await chrome.action.setBadgeText({ text: '' })
    return
  }
  if (until - Date.now() > 2000) {
    await arm(until)
    return
  }
  await chrome.storage.local.remove('sessionUntil')
  await disarm()
  await showNotification()
  await showBanner()
}

async function tick() {
  const until = await readUntil()
  if (until == null || until <= Date.now()) return
  await updateBadge(until)
  await scheduleTick(until)
}

async function arm(until) {
  await ensureColors()
  await chrome.alarms.create(EXPIRE, { when: until })
  await scheduleTick(until)
  await updateBadge(until)
}

async function scheduleTick(until) {
  const remaining = until - Date.now()
  if (remaining <= 0) {
    await chrome.alarms.clear(TICK)
    return
  }
  const intoMinute = remaining % 60000
  const delay = intoMinute === 0 ? 60000 : intoMinute
  if (Date.now() + delay >= until) {
    await chrome.alarms.clear(TICK)
    return
  }
  await chrome.alarms.create(TICK, { when: Date.now() + delay })
}

async function disarm() {
  await chrome.alarms.clear(EXPIRE)
  await chrome.alarms.clear(TICK)
  await chrome.action.setBadgeText({ text: '' })
  await chrome.action.setTitle({ title: 'lnpush collect' })
}

async function updateBadge(until) {
  const remaining = until - Date.now()
  if (remaining <= 0) {
    await chrome.action.setBadgeText({ text: '' })
    await chrome.action.setTitle({ title: 'lnpush collect' })
    return
  }
  const minutes = Math.ceil(remaining / 60000)
  await chrome.action.setBadgeText({ text: String(minutes) })
  await chrome.action.setTitle({ title: `lnpush · ${minutes} min` })
}

async function ensureColors() {
  await chrome.action.setBadgeBackgroundColor({ color: '#111111' })
  try {
    await chrome.action.setBadgeTextColor({ color: '#ffffff' })
  } catch {
    // Badge text color is unavailable.
  }
}

async function showNotification() {
  try {
    await chrome.notifications.create(NOTICE, {
      type: 'basic',
      iconUrl: 'icon128.png',
      title: 'lnpush',
      message: "Time's up. Click to restart the 30-min countdown.",
      buttons: [{ title: 'Restart 30 min' }],
      requireInteraction: true,
    })
  } catch {
    // The notification is a hint. The Google banner still restarts the timer.
  }
}

async function showBanner() {
  let tabs = []
  try {
    tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  } catch {
    return
  }
  const tab = tabs[0]
  if (!tab?.id || !isGoogleResults(tab.url)) return
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'expired' })
  } catch {
    // That results tab was opened before this extension loaded.
  }
}

function isGoogleResults(url) {
  return (
    typeof url === 'string' &&
    (url.startsWith('https://www.google.com/search') || url.startsWith('https://www.google.it/search'))
  )
}

async function readUntil() {
  const stored = await chrome.storage.local.get('sessionUntil')
  return typeof stored.sessionUntil === 'number' ? stored.sessionUntil : null
}

async function saveProfiles(company, profiles) {
  const until = await readUntil()
  if (until == null || until <= Date.now()) return { ok: false, stopped: true }
  if (typeof company !== 'string' || !company.trim()) return { ok: false, error: 'Missing company.' }
  if (!Array.isArray(profiles) || profiles.length === 0) return { ok: false, error: 'No profiles to save.' }
  const result = await api('POST', { company: company.trim(), profiles: profiles.slice(0, 100) })
  if (!result.ok) return result
  return {
    ok: true,
    added: numberOrZero(result.data.added),
    duplicates: numberOrZero(result.data.duplicates),
  }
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
