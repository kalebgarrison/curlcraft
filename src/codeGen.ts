import type { FormState } from './types'

export type Language = 'python' | 'fetch' | 'axios' | 'go' | 'ruby' | 'php'

export interface LangMeta {
  id: Language
  label: string
  hlLang: string
}

export const LANGUAGES: LangMeta[] = [
  { id: 'python', label: 'Python',    hlLang: 'python'     },
  { id: 'fetch',  label: 'JS Fetch',  hlLang: 'javascript' },
  { id: 'axios',  label: 'JS Axios',  hlLang: 'javascript' },
  { id: 'go',     label: 'Go',        hlLang: 'go'         },
  { id: 'ruby',   label: 'Ruby',      hlLang: 'ruby'       },
  { id: 'php',    label: 'PHP',       hlLang: 'php'        },
]

// ── Internal helpers ──────────────────────────────────────────────────────────

function getBaseUrl(f: FormState): string {
  return f.url || 'https://example.com'
}

function getQueryParams(f: FormState): Array<[string, string]> {
  const out: Array<[string, string]> = []
  f.queryParams.forEach(p => { if (p.key) out.push([p.key, p.value]) })
  if (f.authType === 'apikey' && f.apiKeyLocation === 'query' && f.apiKeyName)
    out.push([f.apiKeyName, f.apiKeyValue])
  return out
}

function getHeaders(f: FormState): Array<[string, string]> {
  const out: Array<[string, string]> = []
  if (f.authType === 'bearer' && f.bearerToken)
    out.push(['Authorization', `Bearer ${f.bearerToken}`])
  else if (f.authType === 'apikey' && f.apiKeyLocation === 'header' && f.apiKeyName)
    out.push([f.apiKeyName, f.apiKeyValue])
  const hasBody = ['POST', 'PUT', 'PATCH'].includes(f.method)
  if (hasBody && f.body)
    out.push(['Content-Type', f.contentType])
  f.headers.forEach(h => { if (h.key) out.push([h.key, h.value]) })
  if (f.options.userAgent)
    out.push(['User-Agent', f.options.userAgent])
  return out
}

function isJsonBody(f: FormState): boolean {
  return f.contentType === 'application/json'
}

function hasRequestBody(f: FormState): boolean {
  return ['POST', 'PUT', 'PATCH'].includes(f.method) && !!f.body
}

function tryJson(s: string): unknown {
  try { return JSON.parse(s) } catch { return undefined }
}

// Convert a JS value to a Python literal
function toPython(val: unknown, depth = 0): string {
  const pad   = '    '.repeat(depth)
  const inner = '    '.repeat(depth + 1)
  if (val === null || val === undefined) return 'None'
  if (typeof val === 'boolean') return val ? 'True' : 'False'
  if (typeof val === 'number') return String(val)
  if (typeof val === 'string') return JSON.stringify(val)
  if (Array.isArray(val)) {
    if (!val.length) return '[]'
    return `[\n${val.map(v => `${inner}${toPython(v, depth + 1)}`).join(',\n')},\n${pad}]`
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>)
    if (!entries.length) return '{}'
    return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${toPython(v, depth + 1)}`).join(',\n')},\n${pad}}`
  }
  return String(val)
}

// Convert a JS value to a PHP array literal (single-quoted strings)
function phpQ(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

// ── Python (requests) ─────────────────────────────────────────────────────────

export function genPython(f: FormState): string {
  const url     = getBaseUrl(f)
  const params  = getQueryParams(f)
  const headers = getHeaders(f)
  const bodyNeeded = hasRequestBody(f)
  const o       = f.options
  const lines: string[] = []

  lines.push('import requests')
  if (o.insecure) {
    lines.push('import urllib3')
    lines.push('urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)')
  }
  lines.push('')

  lines.push(`url = ${JSON.stringify(url)}`)

  if (params.length) {
    lines.push('')
    lines.push('params = {')
    params.forEach(([k, v]) => lines.push(`    ${JSON.stringify(k)}: ${JSON.stringify(v)},`))
    lines.push('}')
  }

  if (headers.length) {
    lines.push('')
    lines.push('headers = {')
    headers.forEach(([k, v]) => lines.push(`    ${JSON.stringify(k)}: ${JSON.stringify(v)},`))
    lines.push('}')
  }

  if (bodyNeeded) {
    lines.push('')
    if (isJsonBody(f)) {
      const parsed = tryJson(f.body)
      lines.push(`json_data = ${parsed !== undefined ? toPython(parsed) : JSON.stringify(f.body)}`)
    } else {
      lines.push(`data = ${JSON.stringify(f.body)}`)
    }
  }

  lines.push('')
  const method = f.method.toLowerCase()
  const args: string[] = ['url']
  if (params.length)  args.push('params=params')
  if (headers.length) args.push('headers=headers')
  if (f.authType === 'basic') args.push(`auth=(${JSON.stringify(f.basicUser)}, ${JSON.stringify(f.basicPass)})`)
  if (bodyNeeded) args.push(isJsonBody(f) ? 'json=json_data' : 'data=data')
  if (!o.followRedirects) args.push('allow_redirects=False')
  if (o.timeout.trim())   args.push(`timeout=${o.timeout.trim()}`)
  if (o.insecure)         args.push('verify=False')

  if (args.length <= 2) {
    lines.push(`response = requests.${method}(${args.join(', ')})`)
  } else {
    lines.push(`response = requests.${method}(`)
    args.forEach(a => lines.push(`    ${a},`))
    lines.push(')')
  }

  lines.push('')
  lines.push('print(response.status_code)')
  lines.push('print(response.json())')

  return lines.join('\n')
}

// ── JavaScript Fetch ──────────────────────────────────────────────────────────

export function genFetch(f: FormState): string {
  const url     = getBaseUrl(f)
  const params  = getQueryParams(f)
  const headers = getHeaders(f)
  const bodyNeeded = hasRequestBody(f)
  const o       = f.options
  const lines: string[] = []

  if (f.authType === 'basic') {
    const creds = btoa(`${f.basicUser}:${f.basicPass}`)
    headers.unshift(['Authorization', `Basic ${creds}`])
  }

  if (params.length) {
    lines.push('const params = new URLSearchParams({')
    params.forEach(([k, v]) => lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v)},`))
    lines.push('});')
    lines.push('')
  }

  lines.push('const options = {')
  if (f.method !== 'GET') lines.push(`  method: ${JSON.stringify(f.method)},`)

  if (headers.length) {
    lines.push('  headers: {')
    headers.forEach(([k, v]) => lines.push(`    ${JSON.stringify(k)}: ${JSON.stringify(v)},`))
    lines.push('  },')
  }

  if (bodyNeeded) {
    if (isJsonBody(f)) {
      const parsed = tryJson(f.body)
      if (parsed !== undefined) {
        const pretty = JSON.stringify(parsed, null, 2).split('\n').join('\n  ')
        lines.push(`  body: JSON.stringify(${pretty}),`)
      } else {
        lines.push(`  body: ${JSON.stringify(f.body)},`)
      }
    } else {
      lines.push(`  body: ${JSON.stringify(f.body)},`)
    }
  }

  lines.push('};')
  lines.push('')

  const fetchUrl = params.length
    ? `\`${url}?\${params}\``
    : JSON.stringify(url)

  lines.push('async function makeRequest() {')
  if (o.timeout.trim()) {
    lines.push(`  const controller = new AbortController();`)
    lines.push(`  const timeoutId = setTimeout(() => controller.abort(), ${parseInt(o.timeout) * 1000});`)
    lines.push(`  options.signal = controller.signal;`)
    lines.push('')
  }
  lines.push(`  const response = await fetch(${fetchUrl}, options);`)
  if (o.timeout.trim()) lines.push('  clearTimeout(timeoutId);')
  lines.push('')
  lines.push('  if (!response.ok) {')
  lines.push("    throw new Error(`HTTP error! status: ${response.status}`);")
  lines.push('  }')
  lines.push('')
  lines.push('  const data = await response.json();')
  lines.push('  console.log(data);')
  lines.push('  return data;')
  lines.push('}')
  lines.push('')
  lines.push('makeRequest().catch(console.error);')

  return lines.join('\n')
}

// ── JavaScript Axios ──────────────────────────────────────────────────────────

export function genAxios(f: FormState): string {
  const url     = getBaseUrl(f)
  const params  = getQueryParams(f)
  const headers = getHeaders(f)
  const bodyNeeded = hasRequestBody(f)
  const o       = f.options
  const lines: string[] = []

  lines.push('import axios from "axios";')
  lines.push('')
  lines.push('const config = {')
  lines.push(`  method: ${JSON.stringify(f.method.toLowerCase())},`)
  lines.push(`  url: ${JSON.stringify(url)},`)

  if (params.length) {
    lines.push('  params: {')
    params.forEach(([k, v]) => lines.push(`    ${JSON.stringify(k)}: ${JSON.stringify(v)},`))
    lines.push('  },')
  }

  if (headers.length) {
    lines.push('  headers: {')
    headers.forEach(([k, v]) => lines.push(`    ${JSON.stringify(k)}: ${JSON.stringify(v)},`))
    lines.push('  },')
  }

  if (f.authType === 'basic') {
    lines.push('  auth: {')
    lines.push(`    username: ${JSON.stringify(f.basicUser)},`)
    lines.push(`    password: ${JSON.stringify(f.basicPass)},`)
    lines.push('  },')
  }

  if (bodyNeeded) {
    if (isJsonBody(f)) {
      const parsed = tryJson(f.body)
      if (parsed !== undefined) {
        const pretty = JSON.stringify(parsed, null, 2).split('\n').join('\n  ')
        lines.push(`  data: ${pretty},`)
      } else {
        lines.push(`  data: ${JSON.stringify(f.body)},`)
      }
    } else {
      lines.push(`  data: ${JSON.stringify(f.body)},`)
    }
  }

  if (o.timeout.trim()) lines.push(`  timeout: ${parseInt(o.timeout) * 1000},`)

  lines.push('};')
  lines.push('')
  lines.push('async function makeRequest() {')
  lines.push('  try {')
  lines.push('    const response = await axios(config);')
  lines.push('    console.log(response.data);')
  lines.push('    return response.data;')
  lines.push('  } catch (error) {')
  lines.push('    if (axios.isAxiosError(error)) {')
  lines.push("      console.error('Axios error:', error.response?.data);")
  lines.push('    }')
  lines.push('    throw error;')
  lines.push('  }')
  lines.push('}')
  lines.push('')
  lines.push('makeRequest();')

  return lines.join('\n')
}

// ── Go (net/http) ─────────────────────────────────────────────────────────────

export function genGo(f: FormState): string {
  const url     = getBaseUrl(f)
  const params  = getQueryParams(f)
  const headers = getHeaders(f)
  const bodyNeeded = hasRequestBody(f)
  const o       = f.options

  const imports = new Set<string>(['fmt', 'io', 'net/http'])
  if (bodyNeeded) imports.add('strings')
  if (params.length) imports.add('net/url')
  if (o.insecure) imports.add('crypto/tls')
  if (o.timeout.trim()) imports.add('time')

  const body: string[] = []
  const urlVar = params.length ? 'fullURL' : 'baseURL'

  if (params.length) {
    body.push(`\tbaseURL := ${JSON.stringify(url)}`)
    body.push('\tparams := url.Values{}')
    params.forEach(([k, v]) => body.push(`\tparams.Set(${JSON.stringify(k)}, ${JSON.stringify(v)})`))
    body.push('\tfullURL := baseURL + "?" + params.Encode()')
  } else {
    body.push(`\tbaseURL := ${JSON.stringify(url)}`)
  }
  body.push('')

  if (bodyNeeded) {
    const escaped = f.body.replace(/`/g, '` + "`" + `')
    body.push(`\tbodyStr := \`${escaped}\``)
    body.push(`\treq, err := http.NewRequest(${JSON.stringify(f.method)}, ${urlVar}, strings.NewReader(bodyStr))`)
  } else {
    body.push(`\treq, err := http.NewRequest(${JSON.stringify(f.method)}, ${urlVar}, nil)`)
  }
  body.push('\tif err != nil {')
  body.push('\t\tpanic(err)')
  body.push('\t}')

  const allHeaders = [...headers]
  if (f.authType === 'basic') {
    // handled via SetBasicAuth
  }

  if (allHeaders.length || f.authType === 'basic') {
    body.push('')
    allHeaders.forEach(([k, v]) => body.push(`\treq.Header.Set(${JSON.stringify(k)}, ${JSON.stringify(v)})`))
    if (f.authType === 'basic')
      body.push(`\treq.SetBasicAuth(${JSON.stringify(f.basicUser)}, ${JSON.stringify(f.basicPass)})`)
  }

  body.push('')

  if (o.insecure || o.timeout.trim()) {
    body.push('\tclient := &http.Client{')
    if (o.timeout.trim()) body.push(`\t\tTimeout: ${parseInt(o.timeout)} * time.Second,`)
    if (o.insecure) {
      body.push('\t\tTransport: &http.Transport{')
      body.push('\t\t\tTLSClientConfig: &tls.Config{InsecureSkipVerify: true},')
      body.push('\t\t},')
    }
    body.push('\t}')
  } else {
    body.push('\tclient := &http.Client{}')
  }

  if (!o.followRedirects) {
    body.push('\tclient.CheckRedirect = func(req *http.Request, via []*http.Request) error {')
    body.push('\t\treturn http.ErrUseLastResponse')
    body.push('\t}')
  }

  body.push('')
  body.push('\tresp, err := client.Do(req)')
  body.push('\tif err != nil {')
  body.push('\t\tpanic(err)')
  body.push('\t}')
  body.push('\tdefer resp.Body.Close()')
  body.push('')
  body.push('\trespBody, err := io.ReadAll(resp.Body)')
  body.push('\tif err != nil {')
  body.push('\t\tpanic(err)')
  body.push('\t}')
  body.push('')
  body.push('\tfmt.Println(string(respBody))')

  const importList = [...imports].sort()
  return [
    'package main',
    '',
    'import (',
    ...importList.map(i => `\t"${i}"`),
    ')',
    '',
    'func main() {',
    ...body,
    '}',
  ].join('\n')
}

// ── Ruby (Net::HTTP) ──────────────────────────────────────────────────────────

const RUBY_METHOD: Record<string, string> = {
  GET: 'Get', POST: 'Post', PUT: 'Put', PATCH: 'Patch',
  DELETE: 'Delete', HEAD: 'Head', OPTIONS: 'Options',
}

export function genRuby(f: FormState): string {
  const url     = getBaseUrl(f)
  const params  = getQueryParams(f)
  const headers = getHeaders(f)
  const bodyNeeded = hasRequestBody(f)
  const o       = f.options
  const lines: string[] = []

  lines.push("require 'net/http'")
  lines.push("require 'uri'")
  lines.push("require 'json'")
  if (o.insecure) lines.push("require 'openssl'")
  lines.push('')

  lines.push(`uri = URI.parse(${JSON.stringify(url)})`)
  if (params.length) {
    const entries = params.map(([k, v]) => `  ${JSON.stringify(k)} => ${JSON.stringify(v)}`).join(',\n')
    lines.push(`uri.query = URI.encode_www_form(\n${entries}\n)`)
  }
  lines.push('')

  lines.push('http = Net::HTTP.new(uri.host, uri.port)')
  lines.push("http.use_ssl = uri.scheme == 'https'")
  if (o.insecure) lines.push('http.verify_mode = OpenSSL::SSL::VERIFY_NONE')
  if (o.timeout.trim()) {
    lines.push(`http.open_timeout = ${o.timeout.trim()}`)
    lines.push(`http.read_timeout = ${o.timeout.trim()}`)
  }
  lines.push('')

  const rubyMethod = RUBY_METHOD[f.method] ?? 'Get'
  lines.push(`request = Net::HTTP::${rubyMethod}.new(uri)`)

  headers.forEach(([k, v]) => lines.push(`request[${JSON.stringify(k)}] = ${JSON.stringify(v)}`))
  if (f.authType === 'basic')
    lines.push(`request.basic_auth(${JSON.stringify(f.basicUser)}, ${JSON.stringify(f.basicPass)})`)
  if (bodyNeeded)
    lines.push(`request.body = ${JSON.stringify(f.body)}`)

  lines.push('')
  lines.push('response = http.request(request)')
  lines.push('puts response.code')
  lines.push('puts response.body')

  return lines.join('\n')
}

// ── PHP (cURL) ────────────────────────────────────────────────────────────────

export function genPhp(f: FormState): string {
  const url     = getBaseUrl(f)
  const params  = getQueryParams(f)
  const headers = getHeaders(f)
  const bodyNeeded = hasRequestBody(f)
  const o       = f.options
  const lines: string[] = []

  lines.push('<?php')
  lines.push('')
  lines.push(`$url = ${phpQ(url)};`)

  if (params.length) {
    lines.push('')
    lines.push('$queryParams = http_build_query([')
    params.forEach(([k, v]) => lines.push(`    ${phpQ(k)} => ${phpQ(v)},`))
    lines.push(']);')
  }

  if (f.authType === 'basic') {
    headers.unshift(['Authorization', `Basic ${btoa(`${f.basicUser}:${f.basicPass}`)}`])
  }

  if (headers.length) {
    lines.push('')
    lines.push('$headers = [')
    headers.forEach(([k, v]) => lines.push(`    ${phpQ(`${k}: ${v}`)},`))
    lines.push('];')
  }

  if (f.authType === 'basic') {
    headers.shift() // remove the one we temporarily added
  }

  lines.push('')
  lines.push('$ch = curl_init();')
  lines.push('')

  const urlExpr = params.length ? `$url . '?' . $queryParams` : '$url'
  lines.push(`curl_setopt($ch, CURLOPT_URL, ${urlExpr});`)
  lines.push('curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);')

  if (f.method !== 'GET') {
    if (f.method === 'POST') {
      lines.push('curl_setopt($ch, CURLOPT_POST, true);')
    } else {
      lines.push(`curl_setopt($ch, CURLOPT_CUSTOMREQUEST, ${phpQ(f.method)});`)
    }
  }

  if (bodyNeeded)
    lines.push(`curl_setopt($ch, CURLOPT_POSTFIELDS, ${phpQ(f.body)});`)
  if (f.authType === 'basic')
    lines.push(`curl_setopt($ch, CURLOPT_USERPWD, ${phpQ(`${f.basicUser}:${f.basicPass}`)});`)
  if (headers.length)
    lines.push('curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);')
  if (o.followRedirects)
    lines.push('curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);')
  if (o.insecure) {
    lines.push('curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, false);')
    lines.push('curl_setopt($ch, CURLOPT_SSL_VERIFYHOST, false);')
  }
  if (o.timeout.trim())
    lines.push(`curl_setopt($ch, CURLOPT_TIMEOUT, ${parseInt(o.timeout)});`)

  lines.push('')
  lines.push('$response = curl_exec($ch);')
  lines.push('$statusCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);')
  lines.push('curl_close($ch);')
  lines.push('')
  lines.push('echo $response;')

  return lines.join('\n')
}

// ── Dispatcher ────────────────────────────────────────────────────────────────

export function generateCode(lang: Language, f: FormState): string {
  switch (lang) {
    case 'python': return genPython(f)
    case 'fetch':  return genFetch(f)
    case 'axios':  return genAxios(f)
    case 'go':     return genGo(f)
    case 'ruby':   return genRuby(f)
    case 'php':    return genPhp(f)
  }
}
