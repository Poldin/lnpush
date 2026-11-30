const pageEl = document.querySelector('#page')
const doneEl = document.querySelector('#done')
const statusEl = document.querySelector('#status')
const companyEl = document.querySelector('#company')
const pagesEl = document.querySelector('#pages')
const autoEl = document.querySelector('#auto')
const optionsEl = document.querySelector('#options')

let quotedCompany = ''

optionsEl.addEventListener('click', () => {
  chrome.runtime.openOptionsPage()
})

companyEl.addEventListener('change', async () => {
  const selected = companyEl.selectedOptions[0]
  await chrome.storage.local.set({
    companyId: companyEl.value,
    companyName: selected?.dataset.name || '',
  })
  await refresh()
})

pagesEl.addEventListener('change', async () => {
  const pages = clampPages(pagesEl.value)
  pagesEl.value = String(pages)
  await chrome.storage.local.set({ pages })
})

autoEl.addEventListener('change', async () => {
  await chrome.storage.local.set({ autoSave: autoEl.checked })
})

doneEl.addEventListener('click', async () => {
  statusEl.textContent = ''
  statusEl.classList.remove('error')
  doneEl.disabled = true
  const state = await tabState()
  const company = state?.company || companyName()
  const companyId = state?.quoted ? '' : companyEl.value
  try {
    const result = await chrome.runtime.sendMessage({
      type: 'done',
      company,
      companyId,
      pages: clampPages(pagesEl.value),
    })
    if (!result?.ok) {
      statusEl.textContent = result?.error || 'Could not update the company.'
      statusEl.classList.add('error')
      return
    }
    if (!result.next) {
      statusEl.textContent = 'Marked done. No pending companies left.'
    } else if (result.opened === false) {
      statusEl.textContent = result.error || `Marked done. Next is ${result.next.name}.`
      statusEl.classList.add('error')
    } else {
      statusEl.textContent = `Opened ${result.next.name}.`
    }
    await refresh()
  } finally {
    doneEl.disabled = !company && !companyEl.value
  }
})

function companyName() {
  return companyEl.selectedOptions[0]?.dataset.name || ''
}

function clampPages(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 5
  return Math.min(10, Math.max(1, Math.round(parsed)))
}

async function tabState() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id || !tab.url?.startsWith('https://www.google.com/search')) return null
  try {
    return await chrome.tabs.sendMessage(tab.id, { type: 'state' })
  } catch {
    return { unavailable: true }
  }
}

async function refresh() {
  const stored = await chrome.storage.local.get(['companyId', 'companyName', 'pages', 'autoSave'])
  pagesEl.value = String(clampPages(stored.pages ?? 5))
  autoEl.checked = stored.autoSave === true

  const listed = await chrome.runtime.sendMessage({ type: 'companies' })
  const companies = listed?.ok && Array.isArray(listed.companies) ? listed.companies : []
  companyEl.replaceChildren()
  const empty = document.createElement('option')
  empty.value = ''
  empty.textContent = 'Pick a company'
  companyEl.append(empty)
  for (const company of companies) {
    if (!company?.id || !company?.name) continue
    const option = document.createElement('option')
    option.value = company.id
    option.dataset.name = company.name
    option.textContent = company.name
    companyEl.append(option)
  }
  if (stored.companyId && [...companyEl.options].some((option) => option.value === stored.companyId)) {
    companyEl.value = stored.companyId
  }

  const state = await tabState()
  quotedCompany = state?.quoted && state.company ? state.company : ''
  if (state?.unavailable) {
    pageEl.textContent = 'Reload the Google results page, then open this popup again.'
  } else if (quotedCompany) {
    const count = typeof state.count === 'number' ? ` · ${state.count} profiles` : ''
    pageEl.textContent = `This page: ${quotedCompany}${count}`
  } else if (state) {
    pageEl.textContent = companyName() ? `Using ${companyName()}.` : 'No company in the query. Pick one below.'
  } else {
    pageEl.textContent = 'Open a Google results page.'
  }
  if (!listed?.ok && listed?.error) {
    statusEl.textContent = listed.error
    statusEl.classList.add('error')
  }
  doneEl.disabled = !quotedCompany && !companyEl.value
}

void refresh()
