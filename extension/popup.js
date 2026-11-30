const goEl = document.querySelector('#go')
const leftEl = document.querySelector('#left')
const hintEl = document.querySelector('#hint')
const optionsEl = document.querySelector('#options')

optionsEl.addEventListener('click', () => {
  chrome.runtime.openOptionsPage()
})

goEl.addEventListener('click', async () => {
  goEl.disabled = true
  try {
    const active = await isActive()
    await chrome.runtime.sendMessage({ type: active ? 'stop' : 'start' })
  } finally {
    goEl.disabled = false
    await render()
  }
})

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.sessionUntil || changes.apiKey)) void render()
})

void render()
window.setInterval(() => {
  void render()
}, 1000)

async function isActive() {
  const { sessionUntil } = await chrome.storage.local.get('sessionUntil')
  return typeof sessionUntil === 'number' && sessionUntil > Date.now()
}

async function render() {
  const stored = await chrome.storage.local.get(['sessionUntil', 'apiKey'])
  const until = typeof stored.sessionUntil === 'number' ? stored.sessionUntil : 0
  const left = until - Date.now()
  const active = left > 0
  goEl.textContent = active ? 'Stop' : 'Start 30 min'
  leftEl.hidden = !active
  leftEl.textContent = active ? formatLeft(left) : ''
  const hasKey = typeof stored.apiKey === 'string' && stored.apiKey.trim().length > 0
  hintEl.hidden = hasKey
  hintEl.textContent = hasKey ? '' : 'Add the API key in options.'
}

function formatLeft(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}
