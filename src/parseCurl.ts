import type { FormState, MultipartField, UrlEncodeField } from './types'

export interface ParseResult {
  form: Partial<FormState>
  warnings: string[]
}

// Tokenize a curl command string, respecting single/double quotes and
// backslash-newline continuations. Returns an array of unquoted tokens.
function tokenize(raw: string): string[] {
  // Collapse backslash-newline continuations first
  const src = raw.replace(/\\\n/g, ' ').trim()

  const tokens: string[] = []
  let i = 0

  while (i < src.length) {
    // skip whitespace
    while (i < src.length && /\s/.test(src[i])) i++
    if (i >= src.length) break

    let token = ''
    const ch = src[i]

    if (ch === "'") {
      // single-quoted: no escaping inside
      i++
      while (i < src.length && src[i] !== "'") token += src[i++]
      if (src[i] === "'") i++
    } else if (ch === '"') {
      // double-quoted: handle \" and \\
      i++
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < src.length) { i++; token += src[i] }
        else token += src[i]
        i++
      }
      if (src[i] === '"') i++
    } else {
      // unquoted: stop at whitespace; handle \-escapes
      while (i < src.length && !/\s/.test(src[i])) {
        if (src[i] === '\\' && i + 1 < src.length) { i++; token += src[i] }
        else token += src[i]
        i++
      }
    }
    if (token.length > 0 || ch === "'" || ch === '"') tokens.push(token)
  }

  return tokens
}

const KNOWN_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
const CONTENT_TYPES = new Set([
  'application/json',
  'application/x-www-form-urlencoded',
  'multipart/form-data',
  'text/plain',
])

export function parseCurl(raw: string): ParseResult {
  const warnings: string[] = []
  const tokens = tokenize(raw)

  if (tokens.length === 0 || tokens[0] !== 'curl') {
    return { form: {}, warnings: ['Input does not start with "curl".'] }
  }

  let method = 'GET'
  let url = ''
  const rawHeaders: string[] = []
  let bodyRaw = ''
  const formItems: string[] = []          // --form / -F values
  const urlEncodeItems: string[] = []     // --data-urlencode values
  let basicAuth = ''
  let userAgent = ''
  let outputFile = ''
  let timeout = ''
  let maxRedirs = ''
  let followRedirects = false
  let verbose = false
  let silent = false
  let insecure = false
  let compressed = false
  let includeHeaders = false
  const unknown: string[] = []

  let i = 1 // skip 'curl'
  while (i < tokens.length) {
    const t = tokens[i]

    // ── flags with a value argument ───────────────────────────────────────────
    if (t === '-X' || t === '--request') {
      method = (tokens[++i] ?? '').toUpperCase()
      if (!KNOWN_METHODS.has(method)) warnings.push(`Unknown method: ${method}`)
    } else if (t === '-H' || t === '--header') {
      rawHeaders.push(tokens[++i] ?? '')
    } else if (t === '-d' || t === '--data' || t === '--data-raw' || t === '--data-binary') {
      bodyRaw = tokens[++i] ?? ''
    } else if (t === '--data-urlencode') {
      urlEncodeItems.push(tokens[++i] ?? '')
    } else if (t === '--form' || t === '-F') {
      formItems.push(tokens[++i] ?? '')
    } else if (t === '-u' || t === '--user') {
      basicAuth = tokens[++i] ?? ''
    } else if (t === '-A' || t === '--user-agent') {
      userAgent = tokens[++i] ?? ''
    } else if (t === '--max-time') {
      timeout = tokens[++i] ?? ''
    } else if (t === '--max-redirs') {
      maxRedirs = tokens[++i] ?? ''
    } else if (t === '-o' || t === '--output') {
      outputFile = tokens[++i] ?? ''
    } else if (t === '--connect-timeout') {
      i++ // consume but ignore (no field for it)
      warnings.push('--connect-timeout is not supported; ignored.')
    } else if (t === '-e' || t === '--referer') {
      i++; warnings.push(`${t} (referer) is not supported; ignored.`)
    } else if (t === '-b' || t === '--cookie') {
      i++; warnings.push(`${t} (cookie) is not supported; add it as a header manually.`)
    } else if (t === '-c' || t === '--cookie-jar') {
      i++; warnings.push(`${t} (cookie-jar) is not supported; ignored.`)
    } else if (t === '--proxy' || t === '-x') {
      i++; warnings.push(`${t} (proxy) is not supported; ignored.`)
    } else if (t === '--cacert' || t === '--cert' || t === '--key') {
      i++; warnings.push(`${t} (cert/key) is not supported; ignored.`)
    } else if (t === '--limit-rate') {
      i++; warnings.push('--limit-rate is not supported; ignored.')

    // ── boolean flags ─────────────────────────────────────────────────────────
    } else if (t === '-L' || t === '--location') {
      followRedirects = true
    } else if (t === '-v' || t === '--verbose') {
      verbose = true
    } else if (t === '-s' || t === '--silent') {
      silent = true
    } else if (t === '-k' || t === '--insecure') {
      insecure = true
    } else if (t === '--compressed') {
      compressed = true
    } else if (t === '-i' || t === '--include') {
      includeHeaders = true
    } else if (t === '-I' || t === '--head') {
      method = 'HEAD'
    } else if (t === '-G' || t === '--get') {
      method = 'GET'
    } else if (t === '--no-progress-meter' || t === '--progress-bar' || t === '-#') {
      // benign display flags, no warning needed

    // ── combined short flags e.g. -Lsk ───────────────────────────────────────
    } else if (/^-[a-zA-Z]{2,}$/.test(t)) {
      const flags = t.slice(1).split('')
      for (const f of flags) {
        if (f === 'L') followRedirects = true
        else if (f === 'v') verbose = true
        else if (f === 's') silent = true
        else if (f === 'k') insecure = true
        else if (f === 'i') includeHeaders = true
        else if (f === 'I') method = 'HEAD'
        else if (f === 'G') method = 'GET'
        else unknown.push(`-${f}`)
      }

    // ── URL (positional, non-flag argument) ───────────────────────────────────
    } else if (!t.startsWith('-')) {
      if (!url) url = t
      else unknown.push(t)

    // ── truly unknown flags ───────────────────────────────────────────────────
    } else {
      unknown.push(t)
      // consume a potential argument token if it doesn't look like another flag
      if (i + 1 < tokens.length && !tokens[i + 1].startsWith('-')) i++
    }

    i++
  }

  if (unknown.length > 0) {
    warnings.push(`Unrecognized flags/tokens: ${unknown.map(u => `\`${u}\``).join(', ')}`)
  }

  // ── Infer method from body if not explicitly set ──────────────────────────
  if (method === 'GET' && bodyRaw) method = 'POST'

  // ── Parse URL + query params ──────────────────────────────────────────────
  let cleanUrl = url
  const queryParams: Array<{ key: string; value: string }> = []
  try {
    const urlObj = new URL(url)
    urlObj.searchParams.forEach((v, k) => queryParams.push({ key: k, value: v }))
    urlObj.search = ''
    cleanUrl = urlObj.toString()
  } catch {
    // not a valid URL, keep as-is
  }

  // ── Parse headers ─────────────────────────────────────────────────────────
  let authType: FormState['authType'] = 'none'
  let bearerToken = ''
  let basicUser = ''
  let basicPass = ''
  let apiKeyName = ''
  let apiKeyValue = ''
  let apiKeyLocation: FormState['apiKeyLocation'] = 'header'
  let contentType: FormState['contentType'] = 'application/json'
  const headers: Array<{ key: string; value: string }> = []

  for (const h of rawHeaders) {
    const colon = h.indexOf(':')
    if (colon === -1) { warnings.push(`Malformed header (no colon): \`${h}\``); continue }
    const key = h.slice(0, colon).trim()
    const value = h.slice(colon + 1).trim()
    const keyLower = key.toLowerCase()

    if (keyLower === 'authorization') {
      if (value.toLowerCase().startsWith('bearer ')) {
        authType = 'bearer'
        bearerToken = value.slice(7)
      } else if (value.toLowerCase().startsWith('basic ')) {
        // base64-encoded user:pass
        try {
          const decoded = atob(value.slice(6))
          const sep = decoded.indexOf(':')
          authType = 'basic'
          basicUser = sep >= 0 ? decoded.slice(0, sep) : decoded
          basicPass = sep >= 0 ? decoded.slice(sep + 1) : ''
        } catch {
          warnings.push('Could not decode Basic auth credentials from Authorization header.')
        }
      } else {
        headers.push({ key, value })
      }
    } else if (keyLower === 'content-type') {
      // strip charset / boundary suffixes for matching
      const base = value.split(';')[0].trim()
      contentType = (CONTENT_TYPES.has(base) ? base : 'application/json') as FormState['contentType']
    } else if (keyLower === 'user-agent') {
      userAgent = userAgent || value
    } else {
      headers.push({ key, value })
    }
  }

  // Basic auth via -u flag takes precedence over header
  if (basicAuth) {
    const sep = basicAuth.indexOf(':')
    authType = 'basic'
    basicUser = sep >= 0 ? basicAuth.slice(0, sep) : basicAuth
    basicPass = sep >= 0 ? basicAuth.slice(sep + 1) : ''
  }

  // Detect API key patterns: single non-standard header remaining alone with no other auth
  if (authType === 'none' && headers.length === 1) {
    const h = headers[0]
    const lk = h.key.toLowerCase()
    if (lk.includes('key') || lk.includes('token') || lk.includes('api') || lk.startsWith('x-')) {
      authType = 'apikey'
      apiKeyName = h.key
      apiKeyValue = h.value
      apiKeyLocation = 'header'
      headers.splice(0, 1)
    }
  }

  // Infer content type from structured flag collections when no header was present
  if (formItems.length > 0 && contentType === 'application/json')
    contentType = 'multipart/form-data'
  if (urlEncodeItems.length > 0 && contentType === 'application/json')
    contentType = 'application/x-www-form-urlencoded'

  // Assign incrementing IDs
  let id = Date.now()
  const kvHeaders = headers.map(h => ({ ...h, id: id++ }))
  const kvParams = queryParams.map(p => ({ ...p, id: id++ }))

  // Build multipart fields from --form items
  const multipartFields: MultipartField[] = formItems.map(raw => {
    const eqIdx = raw.indexOf('=')
    const name  = eqIdx >= 0 ? raw.slice(0, eqIdx) : raw
    const rest  = eqIdx >= 0 ? raw.slice(eqIdx + 1) : ''
    if (rest.startsWith('@')) {
      // File field: @filename;type=mime
      const semiIdx = rest.indexOf(';type=')
      const filename = semiIdx >= 0 ? rest.slice(1, semiIdx) : rest.slice(1)
      const mimeType = semiIdx >= 0 ? rest.slice(semiIdx + 6) : ''
      return { id: id++, name, type: 'file' as const, value: '', filename, mimeType }
    }
    return { id: id++, name, type: 'text' as const, value: rest, filename: '', mimeType: '' }
  })

  // Build url-encode fields from --data-urlencode items
  const urlEncodeFields: UrlEncodeField[] = urlEncodeItems.map(raw => {
    const eqIdx = raw.indexOf('=')
    const key   = eqIdx >= 0 ? raw.slice(0, eqIdx) : raw
    const value = eqIdx >= 0 ? raw.slice(eqIdx + 1) : ''
    return { id: id++, key, value }
  })

  const form: Partial<FormState> = {
    method: (KNOWN_METHODS.has(method) ? method : 'GET') as FormState['method'],
    url: cleanUrl,
    headers: kvHeaders,
    queryParams: kvParams,
    body: bodyRaw,
    contentType,
    multipartFields,
    urlEncodeFields,
    authType,
    bearerToken,
    basicUser,
    basicPass,
    apiKeyName,
    apiKeyValue,
    apiKeyLocation,
    options: {
      followRedirects,
      verbose,
      silent,
      insecure,
      timeout,
      maxRedirs,
      outputFile,
      userAgent,
      compressed,
      includeHeaders,
    },
  }

  return { form, warnings }
}
