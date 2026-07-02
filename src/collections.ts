import type { Collection, CollectionRequest, FormState, KeyValue, HttpMethod } from './types'

const LS_KEY = 'curlcraft_collections'

export function readCollections(): Collection[] {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]') } catch { return [] }
}
export function writeCollections(c: Collection[]): void {
  localStorage.setItem(LS_KEY, JSON.stringify(c))
}

// ── Postman v2.1 export ───────────────────────────────────────────────────────

export function exportToPostman(col: Collection): string {
  const items = col.requests.map(r => {
    const f = r.form
    const headers: { key: string; value: string }[] = []

    if (f.authType === 'bearer' && f.bearerToken)
      headers.push({ key: 'Authorization', value: `Bearer ${f.bearerToken}` })
    else if (f.authType === 'apikey' && f.apiKeyLocation === 'header' && f.apiKeyName)
      headers.push({ key: f.apiKeyName, value: f.apiKeyValue })

    const hasBody = ['POST', 'PUT', 'PATCH'].includes(f.method)
    if (hasBody && f.body) headers.push({ key: 'Content-Type', value: f.contentType })
    f.headers.forEach(h => { if (h.key) headers.push({ key: h.key, value: h.value }) })

    const qp = f.queryParams.filter(p => p.key.trim()).map(p => ({ key: p.key, value: p.value }))
    if (f.authType === 'apikey' && f.apiKeyLocation === 'query' && f.apiKeyName)
      qp.push({ key: f.apiKeyName, value: f.apiKeyValue })

    let rawUrl = f.url
    if (qp.length) rawUrl += '?' + qp.map(q => `${encodeURIComponent(q.key)}=${encodeURIComponent(q.value)}`).join('&')

    let urlObj: object
    try {
      const u = new URL(rawUrl)
      urlObj = {
        raw: rawUrl,
        protocol: u.protocol.replace(':', ''),
        host: u.hostname.split('.'),
        ...(u.port ? { port: u.port } : {}),
        path: u.pathname.split('/').filter(Boolean),
        ...(qp.length ? { query: qp } : {}),
      }
    } catch { urlObj = { raw: rawUrl } }

    const request: Record<string, unknown> = { method: f.method, header: headers, url: urlObj }

    if (hasBody && f.body) {
      request.body = {
        mode: 'raw',
        raw: f.body,
        ...(f.contentType === 'application/json' ? { options: { raw: { language: 'json' } } } : {}),
      }
    }

    if (f.authType === 'basic') {
      request.auth = {
        type: 'basic',
        basic: [
          { key: 'username', value: f.basicUser, type: 'string' },
          { key: 'password', value: f.basicPass, type: 'string' },
        ],
      }
    }

    return { name: r.name, request }
  })

  return JSON.stringify({
    info: {
      name: col.name,
      _postman_id: col.id,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      _exporter_id: 'curlcraft',
    },
    item: items,
  }, null, 2)
}

// ── Import (Postman v2.1 or native) ──────────────────────────────────────────

export function importCollection(raw: string): Collection | null {
  let data: unknown
  try { data = JSON.parse(raw) } catch { return null }
  if (!data || typeof data !== 'object') return null
  const obj = data as Record<string, unknown>

  // Native format: { id, name, requests, createdAt }
  if (typeof obj.name === 'string' && Array.isArray(obj.requests) && !('info' in obj))
    return obj as unknown as Collection

  // Postman v2.1: { info: { name, schema }, item: [...] }
  if ('info' in obj && 'item' in obj) {
    const info = obj.info as Record<string, unknown>
    const items = obj.item as Record<string, unknown>[]
    let reqCounter = 1

    const requests: CollectionRequest[] = items.flatMap((item, i) => {
      // Skip folders (items with nested `item` array); flatten one level
      if (Array.isArray(item.item)) {
        return (item.item as Record<string, unknown>[]).map((sub, j) =>
          parsePostmanItem(sub, `${i}-${j}`, reqCounter++))
      }
      return [parsePostmanItem(item, String(i), reqCounter++)]
    }).filter(Boolean) as CollectionRequest[]

    return {
      id: (info._postman_id as string) || `col-${Date.now()}`,
      name: (info.name as string) || 'Imported Collection',
      requests,
      createdAt: Date.now(),
    }
  }

  return null
}

function parsePostmanItem(item: Record<string, unknown>, suffix: string, _n: number): CollectionRequest | null {
  const req = (item.request as Record<string, unknown>) || {}
  const method = ((req.method as string) || 'GET').toUpperCase() as HttpMethod

  // URL
  let url = ''
  const urlField = req.url
  if (typeof urlField === 'string') url = urlField
  else if (urlField && typeof urlField === 'object') url = ((urlField as Record<string, unknown>).raw as string) || ''

  // Strip query string from URL; parse query params separately
  const qpStart = url.indexOf('?')
  const baseUrl = qpStart >= 0 ? url.slice(0, qpStart) : url

  let qpId = 2000
  let queryParams: KeyValue[] = []
  if (urlField && typeof urlField === 'object') {
    const rawQp = (urlField as Record<string, unknown>).query as { key: string; value: string; disabled?: boolean }[] | undefined
    queryParams = (rawQp || []).filter(q => !q.disabled && q.key).map(q => ({ id: qpId++, key: q.key, value: q.value }))
  }

  // Headers
  const rawHeaders = (req.header as { key: string; value: string; disabled?: boolean }[]) || []
  let hId = 1
  const headers: KeyValue[] = rawHeaders
    .filter(h => !h.disabled && h.key &&
      h.key.toLowerCase() !== 'content-type' &&
      h.key.toLowerCase() !== 'authorization')
    .map(h => ({ id: hId++, key: h.key, value: h.value }))

  // Auth
  let authType: FormState['authType'] = 'none'
  let bearerToken = '', basicUser = '', basicPass = '', apiKeyName = '', apiKeyValue = ''
  let apiKeyLocation: FormState['apiKeyLocation'] = 'header'

  const authHeader = rawHeaders.find(h => h.key.toLowerCase() === 'authorization')
  if (authHeader?.value.startsWith('Bearer ')) {
    authType = 'bearer'; bearerToken = authHeader.value.slice(7)
  }
  const authField = req.auth as Record<string, unknown> | undefined
  if (authField) {
    type KV = { key: string; value: string }
    if (authField.type === 'bearer') {
      authType = 'bearer'
      bearerToken = (authField.bearer as KV[])?.find(i => i.key === 'token')?.value || bearerToken
    } else if (authField.type === 'basic') {
      authType = 'basic'
      basicUser = (authField.basic as KV[])?.find(i => i.key === 'username')?.value || ''
      basicPass = (authField.basic as KV[])?.find(i => i.key === 'password')?.value || ''
    } else if (authField.type === 'apikey') {
      authType = 'apikey'
      apiKeyName = (authField.apikey as KV[])?.find(i => i.key === 'key')?.value || ''
      apiKeyValue = (authField.apikey as KV[])?.find(i => i.key === 'value')?.value || ''
      apiKeyLocation = ((authField.apikey as KV[])?.find(i => i.key === 'in')?.value as FormState['apiKeyLocation']) || 'header'
    }
  }

  // Content-Type + body
  let contentType: FormState['contentType'] = 'application/json'
  const ctHeader = rawHeaders.find(h => h.key.toLowerCase() === 'content-type')
  if (ctHeader) {
    const ct = ctHeader.value.split(';')[0].trim()
    if (['application/json', 'application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'].includes(ct))
      contentType = ct as FormState['contentType']
  }

  let body = ''
  const bodyField = req.body as Record<string, unknown> | undefined
  if (bodyField) {
    if (bodyField.mode === 'raw') {
      body = (bodyField.raw as string) || ''
      const lang = (bodyField.options as Record<string, unknown> | undefined)?.raw as Record<string, unknown> | undefined
      if (lang?.language === 'json') contentType = 'application/json'
    } else if (bodyField.mode === 'urlencoded') {
      contentType = 'application/x-www-form-urlencoded'
      const fields = bodyField.urlencoded as { key: string; value: string }[] | undefined
      body = (fields || []).map(f => `${encodeURIComponent(f.key)}=${encodeURIComponent(f.value)}`).join('&')
    } else if (bodyField.mode === 'formdata') {
      contentType = 'multipart/form-data'
    }
  }

  const form: FormState = {
    method, url: baseUrl, headers, queryParams, body, contentType,
    authType, bearerToken, basicUser, basicPass, apiKeyName, apiKeyValue, apiKeyLocation,
    multipartFields: [], urlEncodeFields: [],
    options: {
      followRedirects: false, verbose: false, silent: false, insecure: false,
      timeout: '', maxRedirs: '', outputFile: '', userAgent: '', compressed: false, includeHeaders: false,
    },
  }

  return {
    id: `req-${Date.now()}-${suffix}`,
    name: (item.name as string) || `Request ${_n}`,
    form,
    createdAt: Date.now(),
  }
}
