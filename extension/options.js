const DEFAULT_BASE = 'https://lnpush.vercel.app'
const form = document.querySelector('#form')
const baseEl = document.querySelector('#base')
const keyEl = document.querySelector('#key')
const statusEl = document.querySelector('#status')

chrome.storage.local.get(['apiBase', 'apiKey']).then((stored) => {
  baseEl.value = typeof stored.apiBase === 'string' && stored.apiBase ? stored.apiBase : DEFAULT_BASE
  keyEl.value = typeof stored.apiKey === 'string' ? stored.apiKey : ''
})

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  statusEl.textContent = ''
  statusEl.classList.remove('error')
  let origin = ''
  try {
    const url = new URL(baseEl.value.trim())
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('bad protocol')
    origin = url.origin
  } catch {
    statusEl.textContent = 'Enter an http or https address.'
    statusEl.classList.add('error')
    return
  }
  const apiKey = keyEl.value.trim()
  if (!apiKey) {
    statusEl.textContent = 'Enter the API key.'
    statusEl.classList.add('error')
    return
  }
  await chrome.storage.local.set({ apiBase: origin, apiKey })
  statusEl.textContent = 'Saved on this browser.'
})
