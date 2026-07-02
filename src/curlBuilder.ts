import type { FormState, MultipartField, UrlEncodeField } from './types'

export function buildCurl(f: FormState): string {
  const o = f.options
  const lines: string[] = []
  let url = f.url || 'https://example.com'
  const params: string[] = []
  f.queryParams.forEach(p => { if (p.key) params.push(`${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`) })
  if (f.authType === 'apikey' && f.apiKeyLocation === 'query' && f.apiKeyName)
    params.push(`${encodeURIComponent(f.apiKeyName)}=${encodeURIComponent(f.apiKeyValue)}`)
  if (params.length) url += (url.includes('?') ? '&' : '?') + params.join('&')

  lines.push(f.method === 'GET' ? `curl '${url}'` : `curl -X ${f.method} '${url}'`)
  if (o.followRedirects)   lines.push(`  -L`)
  if (o.verbose)           lines.push(`  -v`)
  if (o.silent)            lines.push(`  -s`)
  if (o.insecure)          lines.push(`  -k`)
  if (o.compressed)        lines.push(`  --compressed`)
  if (o.includeHeaders)    lines.push(`  -i`)
  if (o.timeout.trim())    lines.push(`  --max-time ${o.timeout.trim()}`)
  if (o.maxRedirs.trim())  lines.push(`  --max-redirs ${o.maxRedirs.trim()}`)
  if (o.outputFile.trim()) lines.push(`  -o '${o.outputFile.trim()}'`)
  if (o.userAgent.trim())  lines.push(`  --user-agent '${o.userAgent.trim()}'`)

  if (f.authType === 'bearer' && f.bearerToken)
    lines.push(`  -H 'Authorization: Bearer ${f.bearerToken}'`)
  else if (f.authType === 'basic' && (f.basicUser || f.basicPass))
    lines.push(`  -u '${f.basicUser}:${f.basicPass}'`)
  else if (f.authType === 'apikey' && f.apiKeyLocation === 'header' && f.apiKeyName)
    lines.push(`  -H '${f.apiKeyName}: ${f.apiKeyValue}'`)

  const hasBody = ['POST', 'PUT', 'PATCH'].includes(f.method)

  // Determine if structured builders are active (non-empty rows with a name/key)
  const activeMultipart   = (f.multipartFields  ?? []).filter((r: MultipartField)   => r.name.trim())
  const activeUrlEncode   = (f.urlEncodeFields   ?? []).filter((r: UrlEncodeField)   => r.key.trim())
  const useMultipart      = f.contentType === 'multipart/form-data'   && activeMultipart.length > 0
  const useUrlEncode      = f.contentType === 'application/x-www-form-urlencoded' && activeUrlEncode.length > 0
  const useRawBody        = hasBody && f.body && !useMultipart && !useUrlEncode

  if (hasBody && (useRawBody || useMultipart || useUrlEncode)) {
    // multipart/form-data omits the Content-Type header — curl sets boundary automatically
    if (f.contentType !== 'multipart/form-data') {
      lines.push(`  -H 'Content-Type: ${f.contentType}'`)
    }
  }
  f.headers.forEach(h => { if (h.key) lines.push(`  -H '${h.key}: ${h.value}'`) })

  if (useMultipart) {
    for (const field of activeMultipart) {
      if (field.type === 'file') {
        const mime = field.mimeType.trim() ? `;type=${field.mimeType.trim()}` : ''
        lines.push(`  --form '${field.name}=@${field.filename.trim() || 'file'}${mime}'`)
      } else {
        lines.push(`  --form '${field.name}=${field.value}'`)
      }
    }
  } else if (useUrlEncode) {
    for (const field of activeUrlEncode) {
      lines.push(`  --data-urlencode '${field.key}=${field.value}'`)
    }
  } else if (useRawBody) {
    let body = f.body
    if (f.contentType === 'application/json') {
      try { body = JSON.stringify(JSON.parse(f.body)) } catch { /* leave as-is */ }
    }
    lines.push(`  --data-raw '${body}'`)
  }
  return lines.join(' \\\n')
}
