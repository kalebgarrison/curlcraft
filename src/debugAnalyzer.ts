import type { FormState, KeyValue } from './types'
import { parseCurl } from './parseCurl'
import { buildCurl } from './curlBuilder'

// ── Types ─────────────────────────────────────────────────────────────────────

export type ErrorCategory =
  | 'connection' | 'ssl' | 'auth_401' | 'auth_403'
  | 'client_400' | 'client_404' | 'client_405' | 'client_422'
  | 'server_5xx' | 'curl_flag' | 'timeout' | 'redirect' | 'unknown'

export type IssueSeverity = 'error' | 'warning' | 'info'

export interface Issue {
  severity: IssueSeverity
  message: string
  detail: string
}

export interface SuggestedFix {
  description: string
  curl: string
}

export interface AnalysisResult {
  category: ErrorCategory
  categoryLabel: string
  severityLevel: 'critical' | 'high' | 'medium' | 'low'
  primaryCause: string
  primaryDetail: string
  otherIssues: Issue[]
  suggestedFix: SuggestedFix | null
  nextSteps: string[]
  parsedForm: FormState | null
  parseWarnings: string[]
  curlExitCode: number | null
  detectedFlagError: string | null
}

// ── JWT mini-decoder (avoids coupling to JwtInspector.tsx) ────────────────────

function jwtPayload(token: string): Record<string, unknown> | null {
  const p = token.trim().split('.')
  if (p.length !== 3) return null
  try {
    const b64 = p[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = b64.padEnd(b64.length + (4 - b64.length % 4) % 4, '=')
    const obj = JSON.parse(atob(padded))
    return typeof obj === 'object' && obj !== null ? obj as Record<string, unknown> : null
  } catch { return null }
}

function looksLikeJwt(token: string): boolean {
  const p = token.trim().split('.')
  return p.length === 3 && p.every(s => s.length > 0 && /^[A-Za-z0-9_-]+$/.test(s))
}

// ── Error classification ──────────────────────────────────────────────────────

const CURL_EXIT = /curl:\s*\((\d+)\)/

type ClassifiedError = {
  category: ErrorCategory
  label: string
  severity: 'critical' | 'high' | 'medium' | 'low'
  exitCode: number | null
  flagError: string | null
}

export function classifyError(raw: string): ClassifiedError {
  const t = raw.toLowerCase()
  const exitMatch = raw.match(CURL_EXIT)
  const exitCode = exitMatch ? parseInt(exitMatch[1]) : null

  // curl network / protocol errors
  if (/could not resolve host|name or service not known|nodename nor servname|no such host/i.test(t))
    return { category: 'connection', label: 'DNS Resolution Failed', severity: 'critical', exitCode, flagError: null }
  if (/connection refused/i.test(t))
    return { category: 'connection', label: 'Connection Refused', severity: 'critical', exitCode, flagError: null }
  if (/network is unreachable|no route to host|couldn.t connect to server/i.test(t))
    return { category: 'connection', label: 'Network Unreachable', severity: 'critical', exitCode, flagError: null }

  // SSL / TLS
  if (/certificate verify failed|ssl certificate problem|self.signed certificate|unable to get local issuer/i.test(t))
    return { category: 'ssl', label: 'SSL Certificate Error', severity: 'high', exitCode, flagError: null }
  if (/ssl handshake|tlsv1|handshake failure|wrong version number|ssl23_get|no protocols available/i.test(t))
    return { category: 'ssl', label: 'SSL Handshake Failed', severity: 'high', exitCode, flagError: null }
  if (/unknown protocol|received http\/0\.9/i.test(t))
    return { category: 'ssl', label: 'Protocol Mismatch', severity: 'high', exitCode, flagError: null }

  // Timeout
  if (/operation timed out|connection timed out|timed out after|--max-time|curl.*28\b/i.test(t) || exitCode === 28)
    return { category: 'timeout', label: 'Request Timed Out', severity: 'high', exitCode, flagError: null }

  // Redirects
  if (/too many redirects|redirect loop|maximum.*redirect/i.test(t) || exitCode === 47)
    return { category: 'redirect', label: 'Too Many Redirects', severity: 'medium', exitCode, flagError: null }

  // curl flag/option errors
  const flagMatch = raw.match(/curl:\s*option\s+(--?[a-z0-9_-]+)[^:]*:\s*(is unknown|requires parameter|not recognized)/i)
    ?? raw.match(/unrecognized option\s+'(--?[a-z0-9_-]+)'/i)
  if (flagMatch)
    return { category: 'curl_flag', label: 'Unknown curl Option', severity: 'medium', exitCode, flagError: flagMatch[1] }

  // HTTP status codes (look for status line or status code in JSON error)
  if (/\b400\b.*bad.?request|bad.?request.*\b400\b/i.test(t) || /^\s*400\s*$/.test(t.trim()))
    return { category: 'client_400', label: '400 Bad Request', severity: 'medium', exitCode, flagError: null }
  if (/\b401\b.*unauth|unauth.*\b401\b|401 unauthorized/i.test(t) || /^\s*401\s*$/.test(t.trim()))
    return { category: 'auth_401', label: '401 Unauthorized', severity: 'high', exitCode, flagError: null }
  if (/\b403\b.*forbid|forbid.*\b403\b|403 forbidden/i.test(t) || /^\s*403\s*$/.test(t.trim()))
    return { category: 'auth_403', label: '403 Forbidden', severity: 'high', exitCode, flagError: null }
  if (/\b404\b.*not.?found|not.?found.*\b404\b|404 not found/i.test(t) || /^\s*404\s*$/.test(t.trim()))
    return { category: 'client_404', label: '404 Not Found', severity: 'medium', exitCode, flagError: null }
  if (/\b405\b|method.?not.?allowed/i.test(t))
    return { category: 'client_405', label: '405 Method Not Allowed', severity: 'medium', exitCode, flagError: null }
  if (/\b422\b|unprocessable/i.test(t))
    return { category: 'client_422', label: '422 Unprocessable Entity', severity: 'medium', exitCode, flagError: null }
  if (/\b500\b.*internal|internal.*server.*error/i.test(t) || /^\s*500\s*$/.test(t.trim()))
    return { category: 'server_5xx', label: '500 Internal Server Error', severity: 'high', exitCode, flagError: null }
  if (/\b502\b|bad.?gateway/i.test(t))
    return { category: 'server_5xx', label: '502 Bad Gateway', severity: 'high', exitCode, flagError: null }
  if (/\b503\b|service.?unavailable/i.test(t))
    return { category: 'server_5xx', label: '503 Service Unavailable', severity: 'high', exitCode, flagError: null }
  if (/\b504\b|gateway.?timeout/i.test(t))
    return { category: 'server_5xx', label: '504 Gateway Timeout', severity: 'high', exitCode, flagError: null }
  if (/\b50[0-9]\b/.test(t))
    return { category: 'server_5xx', label: '5xx Server Error', severity: 'high', exitCode, flagError: null }

  // Bare number fallbacks
  if (/\b400\b/.test(t)) return { category: 'client_400', label: '400 Bad Request', severity: 'medium', exitCode, flagError: null }
  if (/\b401\b/.test(t)) return { category: 'auth_401', label: '401 Unauthorized', severity: 'high', exitCode, flagError: null }
  if (/\b403\b/.test(t)) return { category: 'auth_403', label: '403 Forbidden', severity: 'high', exitCode, flagError: null }
  if (/\b404\b/.test(t)) return { category: 'client_404', label: '404 Not Found', severity: 'medium', exitCode, flagError: null }

  return { category: 'unknown', label: 'Unknown Error', severity: 'low', exitCode, flagError: null }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function cloneForm(f: FormState): FormState {
  return { ...f, options: { ...f.options }, headers: f.headers.map(h => ({ ...h })), queryParams: f.queryParams.map(p => ({ ...p })) }
}

function hasHeader(form: FormState, name: string): boolean {
  return form.headers.some(h => h.key.toLowerCase() === name.toLowerCase())
}

function getHeader(form: FormState, name: string): string | null {
  return form.headers.find(h => h.key.toLowerCase() === name.toLowerCase())?.value ?? null
}

function isLocalHost(url: string): boolean {
  return /localhost|127\.0\.0\.\d+|0\.0\.0\.0|::1|\[::1\]/.test(url)
}

function isInternalDomain(url: string): boolean {
  return /\.(internal|local|intranet|corp|lan)\b/.test(url) || isLocalHost(url)
}

function extractPort(url: string): number | null {
  const m = url.match(/:(\d{1,5})(\/|$)/)
  if (!m) return null
  const n = parseInt(m[1])
  return n > 0 && n <= 65535 ? n : null
}

function isCommonPort(p: number): boolean {
  return [80, 443, 8080, 8443, 3000, 4000, 5000, 8000, 9000].includes(p)
}

let _nextId = 9000
function newKV(key: string, value: string): KeyValue { return { id: _nextId++, key, value } }

// ── Rule sets per category ────────────────────────────────────────────────────

interface RuleResult {
  primary: { cause: string; detail: string } | null
  issues: Issue[]
  fix: ((f: FormState) => void) | null
  steps: string[]
}

function rulesConnection(form: FormState, errorText: string): RuleResult {
  const issues: Issue[] = []
  const steps: string[] = []
  let primary: RuleResult['primary'] = null
  let fix: RuleResult['fix'] = null
  const url = form.url
  const t = errorText.toLowerCase()

  if (/could not resolve host|name or service not known/i.test(t)) {
    primary = {
      cause: 'Hostname could not be resolved (DNS failure)',
      detail: 'The hostname in your URL does not resolve to an IP address. This usually means the host is misspelled, the DNS server is unreachable, or the domain does not exist.',
    }
    steps.push(`Run \`nslookup ${new URL(url.includes('://') ? url : 'https://' + url).hostname}\` to test DNS resolution`)
  } else if (/connection refused/i.test(t)) {
    primary = {
      cause: isLocalHost(url) ? 'Local server is not running' : 'Port is closed or no service is listening',
      detail: isLocalHost(url)
        ? 'The connection was refused because nothing is listening on that port. Make sure your local server is started.'
        : 'The server actively rejected the connection. The service may be down or the port may be blocked.',
    }
  }

  if (!url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('ws://') && !url.startsWith('wss://')) {
    issues.push({ severity: 'error', message: 'URL is missing protocol prefix', detail: `The URL "${url}" must start with https:// or http://` })
    fix = f => { f.url = 'https://' + f.url.replace(/^\/\//, '') }
  }

  if (isLocalHost(url)) {
    issues.push({ severity: 'warning', message: 'URL targets a local/loopback address', detail: 'Ensure the local server is running and listening on this port. If running in Docker/VM, you may need to use 0.0.0.0 or the host IP instead of 127.0.0.1.' })
  } else if (isInternalDomain(url)) {
    issues.push({ severity: 'warning', message: 'URL targets an internal domain', detail: 'You may need to be connected to a VPN or the corporate network for this hostname to resolve.' })
  }

  const port = extractPort(url)
  if (port && !isCommonPort(port) && !isLocalHost(url)) {
    issues.push({ severity: 'info', message: `Non-standard port ${port} may be blocked by a firewall`, detail: 'Firewalls often block outbound connections on non-standard ports. Check with your network team.' })
  }

  if (!primary) primary = { cause: 'Failed to establish a TCP connection', detail: 'curl could not connect to the server. This is typically caused by DNS failure, firewall rules, or the server being offline.' }

  steps.push('Add `-v` to see the full connection attempt: curl -v ...')
  if (!isLocalHost(url)) steps.push(`Try \`ping ${url.replace(/https?:\/\//, '').split(/[/:]/)[0]}\` to check basic reachability`)
  steps.push('Verify the URL is correct and the server is running')

  return { primary, issues, fix, steps }
}

function rulesSSL(form: FormState, errorText: string): RuleResult {
  const issues: Issue[] = []
  const steps: string[] = []
  let primary: RuleResult['primary'] = null
  let fix: RuleResult['fix'] = null
  const url = form.url
  const t = errorText.toLowerCase()
  const isHttp = url.startsWith('http://')

  if (/certificate verify failed|unable to get local issuer|self.signed/i.test(t)) {
    primary = {
      cause: isInternalDomain(url) ? 'Self-signed or internal CA certificate not trusted' : 'Server SSL certificate failed verification',
      detail: isInternalDomain(url)
        ? 'The server is presenting a certificate signed by a CA that curl does not trust. This is common with internal services.'
        : "The server's certificate chain is invalid, expired, or the CA is not in curl's trust store.",
    }
  } else if (/ssl handshake|wrong version|no protocols/i.test(t)) {
    primary = { cause: 'SSL/TLS handshake failed — protocol or cipher mismatch', detail: 'curl and the server could not agree on a TLS version or cipher suite. The server may be requiring TLS 1.3 or only supporting an older version.' }
  } else if (/unknown protocol/i.test(t) && isHttp) {
    primary = { cause: 'Server is speaking HTTPS but URL uses http://', detail: 'The server responded with HTTPS (SSL) data but your URL uses http://. Use https:// instead.' }
    fix = f => { f.url = f.url.replace('http://', 'https://') }
  }

  if (isHttp) {
    issues.push({ severity: 'warning', message: 'URL uses http:// — server may require https://', detail: 'Many servers redirect or reject plain HTTP connections. Try changing to https://.' })
    if (!fix) fix = f => { f.url = f.url.replace('http://', 'https://') }
  }

  if (!form.options.insecure) {
    issues.push({ severity: 'info', message: '-k / --insecure not set', detail: 'Adding -k will bypass certificate verification. Use this only for diagnostic purposes — never in production.' })
    const prevFix = fix
    fix = f => { prevFix?.(f); f.options.insecure = true }
  }

  if (isInternalDomain(url)) {
    issues.push({ severity: 'info', message: 'Internal/local domain may use a self-signed certificate', detail: 'Internal services often use certificates signed by a private CA. You may need to add the CA certificate using --cacert.' })
    steps.push('Use `--cacert /path/to/ca.pem` to trust your internal CA')
  }

  if (!primary) primary = { cause: 'SSL/TLS error', detail: 'An SSL/TLS error occurred while connecting to the server.' }

  steps.push('Add `-k` temporarily to bypass certificate check (diagnostics only): curl -k ...')
  steps.push('Try `curl -v` to see the full TLS handshake details and certificate chain')
  steps.push('Verify the server certificate with: `openssl s_client -connect host:443`')

  return { primary, issues, fix, steps }
}

function rulesAuth401(form: FormState): RuleResult {
  const issues: Issue[] = []
  const steps: string[] = []
  let primary: RuleResult['primary'] = null
  let fix: RuleResult['fix'] = null

  const bearer = form.authType === 'bearer' ? form.bearerToken : getHeader(form, 'Authorization')?.replace(/^Bearer\s+/i, '')
  const hasAuth = form.authType !== 'none' || hasHeader(form, 'Authorization')

  if (!hasAuth) {
    primary = { cause: 'No authentication credentials provided', detail: 'The server requires authentication but no Authorization header, Bearer token, or credentials were sent in this request.' }
    issues.push({ severity: 'error', message: 'No Authorization header or credentials found', detail: 'Add an Authorization header or use -u user:pass / -H "Authorization: Bearer <token>"' })
    steps.push('Find the API documentation to determine the required authentication method')
    steps.push('Add `-H "Authorization: Bearer <your-token>"` to your curl command')
  } else if (bearer && looksLikeJwt(bearer)) {
    const payload = jwtPayload(bearer)
    if (payload && typeof payload.exp === 'number') {
      const isExpired = payload.exp < Date.now() / 1000
      if (isExpired) {
        const ago = Math.round((Date.now() / 1000 - payload.exp) / 60)
        primary = { cause: 'Bearer token (JWT) is expired', detail: `The JWT's exp claim is in the past — the token expired ${ago} minute${ago !== 1 ? 's' : ''} ago. Obtain a fresh token from your auth provider.` }
        fix = f => { if (f.authType === 'bearer') f.bearerToken = '<your-new-token>' }
        steps.push('Refresh your access token through your authentication provider')
        steps.push('If using OAuth2, check if your refresh token is still valid')
      } else {
        issues.push({ severity: 'info', message: 'JWT token is present and not expired', detail: 'The token is structurally valid and not expired. The 401 may be due to wrong token audience, scope, or issuer mismatch.' })
        steps.push('Decode the JWT at jwt.io and verify the `aud`, `iss`, and `scope` claims match the API')
      }
    } else {
      issues.push({ severity: 'warning', message: 'JWT has no exp claim — cannot verify expiry', detail: 'The Bearer token is a JWT without an expiry. Check the payload for scope or audience restrictions.' })
    }
  } else if (form.authType === 'basic') {
    issues.push({ severity: 'warning', message: 'Basic Auth credentials may be wrong', detail: 'The server rejected the Basic Auth credentials. Verify the username and password are correct for this environment.' })
  }

  if (!primary) primary = { cause: 'Authentication credentials rejected by the server', detail: 'The server received an Authorization header but rejected it. The token may be invalid, expired, or issued for a different audience or scope.' }

  if (!steps.length) {
    steps.push('Add `-v` to see the WWW-Authenticate response header for hints on the required auth scheme')
    steps.push('Decode the token at jwt.io to inspect its claims')
    steps.push('Ensure you are using the correct token for this environment (dev vs prod)')
  }

  return { primary, issues, fix, steps }
}

function rulesAuth403(form: FormState): RuleResult {
  const issues: Issue[] = []
  const steps: string[] = []

  const bearer = form.authType === 'bearer' ? form.bearerToken : getHeader(form, 'Authorization')?.replace(/^Bearer\s+/i, '')

  if (bearer && looksLikeJwt(bearer)) {
    const payload = jwtPayload(bearer)
    if (payload) {
      const scopes = (payload.scope as string | undefined) ?? (payload.scp as string | undefined) ?? ''
      if (scopes) issues.push({ severity: 'info', message: `Token scopes: ${scopes}`, detail: 'Verify these scopes include the permission required for this endpoint (e.g., write, admin).' })
      else issues.push({ severity: 'warning', message: 'JWT has no scope/scp claim', detail: 'The token may be missing required permission scopes. Check the API docs for the required scope.' })
    }
  }

  const urlLower = form.url.toLowerCase()
  if (urlLower.includes('prod') && (bearer?.includes('dev') || bearer?.includes('test'))) {
    issues.push({ severity: 'warning', message: 'Possible dev token hitting a production endpoint', detail: 'The URL appears to be a production endpoint. Make sure you are using a production-issued token.' })
  }

  issues.push({ severity: 'info', message: 'IP or origin restriction may be in effect', detail: 'Some APIs restrict access by IP address, geographic region, or request origin. Contact the API provider if you believe this is the case.' })

  const primary = {
    cause: 'Authenticated but not authorized for this resource',
    detail: 'The server recognized your credentials but the token lacks the required permissions or scopes, or the account does not have access to this endpoint.',
  }

  steps.push('Check the API documentation for required scopes or permissions for this endpoint')
  steps.push('Add `-v` to inspect the response body for a more detailed error message')
  steps.push('Verify you are using the correct API key / client credentials for this environment')
  steps.push('Check if the resource requires additional role assignment in the API management console')

  return { primary, issues, fix: null, steps }
}

function rulesClient400(form: FormState): RuleResult {
  const issues: Issue[] = []
  const steps: string[] = []
  let primary: RuleResult['primary'] = null
  let fix: RuleResult['fix'] = null

  const hasBody = ['POST', 'PUT', 'PATCH'].includes(form.method)
  const ctHeader = getHeader(form, 'Content-Type') ?? (hasBody ? form.contentType : null)

  if (hasBody && !ctHeader && !hasHeader(form, 'Content-Type')) {
    primary = { cause: 'Missing Content-Type header', detail: 'A request body is present but no Content-Type header was sent. The server cannot determine how to parse the body.' }
    const guessedCt = (() => {
      try { JSON.parse(form.body); return 'application/json' } catch {}
      if (/^[^=]+=/.test(form.body)) return 'application/x-www-form-urlencoded'
      return 'application/json'
    })()
    issues.push({ severity: 'error', message: `Content-Type header is missing — likely needs "${guessedCt}"`, detail: 'Add -H "Content-Type: application/json" (or the appropriate MIME type) to your curl command.' })
    fix = f => { f.headers = [...f.headers, newKV('Content-Type', guessedCt)] }
  }

  if (form.body && form.contentType === 'application/json') {
    try { JSON.parse(form.body) } catch (e) {
      primary = primary ?? { cause: 'Request body is not valid JSON', detail: `The Content-Type is application/json but the body is not valid JSON. Parse error: ${(e as Error).message}` }
      issues.push({ severity: 'error', message: 'Invalid JSON in request body', detail: `JSON parse error: ${(e as Error).message}` })
    }
  }

  if (!primary) primary = { cause: 'Malformed request — server could not parse it', detail: 'The server returned 400 because the request was structurally invalid. This is commonly caused by missing headers, wrong body format, or missing required fields.' }

  steps.push('Add `-v` to see the full response body, which often contains a specific error message')
  steps.push('Verify that Content-Type matches the actual format of the request body')
  steps.push('Check the API documentation for required fields and headers')
  steps.push('Try sending a minimal valid request body first to isolate the issue')

  return { primary, issues, fix, steps }
}

function rulesClient404(form: FormState): RuleResult {
  const issues: Issue[] = []
  const steps: string[] = []
  let primary: RuleResult['primary'] = null
  let fix: RuleResult['fix'] = null
  const url = form.url

  const doubleSlash = /([^:])\/\//.test(url)
  if (doubleSlash) {
    issues.push({ severity: 'error', message: 'Double slashes detected in URL path', detail: 'Double slashes in the path (e.g., //api//users) cause 404s on many servers.' })
    fix = f => { f.url = f.url.replace(/([^:])\/\/+/g, '$1/') }
  }

  let pathPart = ''
  try { pathPart = new URL(url).pathname } catch { pathPart = url }

  const hasVersion = /\/v\d+\/|\/api\//.test(pathPart)
  if (!hasVersion && pathPart.length > 1) {
    issues.push({ severity: 'info', message: 'URL path has no /v1/ or /api/ version prefix', detail: 'Many REST APIs require a version prefix like /v1/ or /api/v2/. Check the API docs.' })
  }

  if (!hasVersion && pathPart !== '/' && !pathPart.endsWith('/')) {
    issues.push({ severity: 'info', message: 'Try adding a trailing slash', detail: 'Some servers require a trailing slash on resource paths.' })
  }

  primary = primary ?? { cause: 'Resource not found at this URL', detail: 'The server could not find a resource matching this URL. This could be a path typo, missing version prefix, wrong base URL, or the resource has been moved or deleted.' }

  steps.push('Check the API documentation to verify the exact URL format required')
  steps.push('Try the URL in a browser or with curl -v to inspect the response')
  steps.push('If the API is versioned, ensure the version prefix (/v1/, /api/) is present')
  steps.push('Check for trailing slashes — some APIs require them, others reject them')

  return { primary, issues, fix, steps }
}

function rulesClient405(form: FormState): RuleResult {
  const issues: Issue[] = []
  const steps: string[] = []

  const path = (() => { try { return new URL(form.url).pathname } catch { return form.url } })().toLowerCase()

  // Heuristic: path suggests certain methods
  const likelyGet = /\/list|\/search|\/query|\/get[^/]*$/.test(path)
  const likelyPost = /\/create|\/add|\/submit|\/register|\/login/.test(path)
  const likelyDelete = /\/delete|\/remove/.test(path)
  const likelyPut = /\/update|\/edit|\/modify/.test(path)

  if (likelyGet && form.method !== 'GET') {
    issues.push({ severity: 'warning', message: `Path suggests GET but method is ${form.method}`, detail: 'The URL path looks like a read/list endpoint that expects GET, not ' + form.method })
  } else if (likelyPost && form.method === 'GET') {
    issues.push({ severity: 'warning', message: 'Path suggests POST but method is GET', detail: 'The URL path looks like a write/create endpoint that expects POST.' })
  } else if (likelyDelete && !['DELETE', 'POST'].includes(form.method)) {
    issues.push({ severity: 'info', message: 'Path suggests DELETE method', detail: 'The URL path looks like a delete operation. Try using DELETE method.' })
  } else if (likelyPut && !['PUT', 'PATCH', 'POST'].includes(form.method)) {
    issues.push({ severity: 'info', message: 'Path suggests PUT or PATCH method', detail: 'The URL path looks like an update operation. Try PUT or PATCH.' })
  }

  const primary = { cause: `HTTP method ${form.method} is not accepted by this endpoint`, detail: 'The server does not allow this HTTP method on this URL. Check the API documentation for supported methods (GET, POST, PUT, PATCH, DELETE).' }

  steps.push('Check the API documentation for which HTTP methods are supported on this endpoint')
  steps.push('Add `-v` to see the Allow response header listing accepted methods')
  steps.push('Try `curl -X OPTIONS <url>` to query supported methods (if the API supports CORS preflight)')

  return { primary, issues, fix: null, steps }
}

function rulesTimeout(form: FormState): RuleResult {
  const issues: Issue[] = []
  const steps: string[] = []
  let fix: RuleResult['fix'] = null

  const maxTime = form.options.timeout ? parseInt(form.options.timeout) : null

  if (maxTime !== null && maxTime < 5) {
    issues.push({ severity: 'warning', message: `--max-time ${maxTime}s is very short`, detail: `A timeout of ${maxTime} second${maxTime !== 1 ? 's' : ''} may fire before the server can respond. Consider 15–30s for typical APIs.` })
    fix = f => { f.options.timeout = '30' }
  } else if (maxTime === null) {
    issues.push({ severity: 'info', message: 'No --max-time set — request could hang indefinitely', detail: 'Without a timeout, a hanging connection will block forever in scripts. Consider adding --max-time 30.' })
    fix = f => { f.options.timeout = '30' }
  }

  const primary = { cause: 'Request exceeded the allowed time limit', detail: 'The server or network did not respond within the timeout window. This could indicate a slow server, large payload, network congestion, or an infinite server-side loop.' }

  steps.push('Add `--connect-timeout 5` to fail fast on connection issues separately from read timeouts')
  steps.push('Add `-v` to see at which stage the timeout occurred (connecting, sending, waiting)')
  steps.push('Test if the server responds at all with a simple `curl -v <host>` request')
  steps.push('Increase `--max-time` to a higher value (e.g., 60s) to see if the request eventually completes')

  return { primary, issues, fix, steps }
}

function rulesRedirect(form: FormState): RuleResult {
  const issues: Issue[] = []
  const steps: string[] = []
  let fix: RuleResult['fix'] = null

  if (!form.options.followRedirects) {
    issues.push({ severity: 'error', message: '-L / --location not set — redirects are not followed', detail: 'Without -L, curl stops at the first redirect. Adding -L will follow the redirect chain.' })
    fix = f => { f.options.followRedirects = true; f.options.maxRedirs = '10' }
  } else if (form.options.maxRedirs && parseInt(form.options.maxRedirs) < 5) {
    issues.push({ severity: 'warning', message: `--max-redirs ${form.options.maxRedirs} may be too low`, detail: 'Increase max redirects to at least 10 to handle deeper redirect chains.' })
    fix = f => { f.options.maxRedirs = '10' }
  }

  const primary = { cause: 'Request hit the redirect limit', detail: 'curl followed too many redirects without reaching a final response. This usually means a redirect loop (A → B → A) or an unusually deep chain.' }

  steps.push('Add `-L -v` to trace the full redirect chain and identify the loop')
  steps.push('Check if the server is redirecting http:// to https:// (try using https:// directly)')
  steps.push('Verify no authentication cookie/header is being stripped on redirect (use `-L --location-trusted`)')

  return { primary, issues, fix, steps }
}

function rulesCurlFlag(flagName: string): RuleResult {
  const issues: Issue[] = []
  const steps: string[] = []

  const CORRECTIONS: Record<string, string> = {
    '--data': '--data-raw',
    '--json': "--data '{}' -H 'Content-Type: application/json' -H 'Accept: application/json'",
    '--basic-auth': '-u user:pass',
    '--bearer': "-H 'Authorization: Bearer <token>'",
    '--no-verify': '-k',
    '--skip-verify': '-k',
    '--timeout': '--max-time',
    '--connect-timeout-ms': '--connect-timeout',
    '--follow': '-L',
    '--follow-redirects': '-L',
    '--verbose': '-v',
    '--silent': '-s',
    '--output': '-o',
    '--include-headers': '-i',
  }

  const correction = CORRECTIONS[flagName.toLowerCase()]
  if (correction) {
    issues.push({ severity: 'error', message: `${flagName} is not a valid curl option`, detail: `Use ${correction} instead.` })
  } else {
    issues.push({ severity: 'error', message: `${flagName} is not recognized by curl`, detail: 'Run `curl --help` or `man curl` to find the correct option.' })
  }

  const primary = {
    cause: `Unrecognized curl option: ${flagName}`,
    detail: correction
      ? `The option ${flagName} does not exist. ${correction ? 'The correct equivalent is: ' + correction : ''}`
      : `curl does not have an option called ${flagName}. Check the curl manual for the correct flag.`,
  }

  steps.push('Run `curl --help all | grep <keyword>` to find the correct option')
  steps.push('Check `man curl` for the complete option reference')

  return { primary, issues, fix: null, steps }
}

function rulesServerError(_errorText: string): RuleResult {
  const steps = [
    'Add `-v` to see the full response headers and body for more details',
    'Retry the request — 5xx errors are often transient (retry after a delay)',
    'Check the API status page or contact the API provider',
    'Try a simpler request to the same host to verify basic connectivity',
  ]
  const primary = { cause: 'Server-side error — not caused by your request', detail: '5xx errors originate on the server. Your curl command may be correct but the server is experiencing issues. Check the response body for a specific error message.' }
  return { primary, issues: [], fix: null, steps }
}

function rulesUnknown(_errorText: string): RuleResult {
  const steps = [
    'Add `-v` to see the full request and response: curl -v ...',
    'Add `-i` to include response headers in the output',
    'Check the exact error message for clues about the failure',
  ]
  const primary = { cause: 'Error could not be automatically classified', detail: 'The error output did not match known patterns. Check the raw error message for clues.' }
  return { primary, issues: [], fix: null, steps }
}

// ── Main entry point ──────────────────────────────────────────────────────────

export function analyzeDebug(curlText: string, errorText: string): AnalysisResult {
  // Step 1: parse the curl command
  const { form: partialForm, warnings: parseWarnings } = curlText.trim()
    ? parseCurl(curlText.trim())
    : { form: null, warnings: [] }

  const form: FormState | null = partialForm
    ? {
        method: 'GET', url: '', headers: [], queryParams: [], body: '',
        contentType: 'application/json', authType: 'none', bearerToken: '',
        basicUser: '', basicPass: '', apiKeyName: '', apiKeyValue: '',
        apiKeyLocation: 'header', multipartFields: [], urlEncodeFields: [],
        options: { followRedirects: false, verbose: false, silent: false, insecure: false, timeout: '', maxRedirs: '', outputFile: '', userAgent: '', compressed: false, includeHeaders: false },
        ...partialForm,
      }
    : null

  // Step 2: classify error
  const classified = classifyError(errorText || '')

  // Step 3: run category-specific rules
  let rules: RuleResult
  if (form) {
    switch (classified.category) {
      case 'connection': rules = rulesConnection(form, errorText); break
      case 'ssl':        rules = rulesSSL(form, errorText);        break
      case 'auth_401':   rules = rulesAuth401(form);               break
      case 'auth_403':   rules = rulesAuth403(form);               break
      case 'client_400': rules = rulesClient400(form);             break
      case 'client_404': rules = rulesClient404(form);             break
      case 'client_405': rules = rulesClient405(form);             break
      case 'timeout':    rules = rulesTimeout(form);               break
      case 'redirect':   rules = rulesRedirect(form);              break
      case 'curl_flag':  rules = rulesCurlFlag(classified.flagError ?? ''); break
      case 'server_5xx': rules = rulesServerError(errorText);      break
      default:           rules = rulesUnknown(errorText);          break
    }
  } else {
    rules = { primary: null, issues: [], fix: null, steps: ['Paste a valid curl command to enable detailed analysis'] }
  }

  // Step 4: build suggested fix
  let suggestedFix: SuggestedFix | null = null
  if (form && rules.fix) {
    try {
      const fixed = cloneForm(form)
      rules.fix(fixed)
      const curl = buildCurl(fixed)
      suggestedFix = { description: '', curl }
    } catch { /* ignore */ }
  }

  const primary = rules.primary ?? { cause: classified.label, detail: 'See the checklist below for possible causes.' }

  return {
    category: classified.category,
    categoryLabel: classified.label,
    severityLevel: classified.severity,
    primaryCause: primary.cause,
    primaryDetail: primary.detail,
    otherIssues: rules.issues,
    suggestedFix,
    nextSteps: rules.steps,
    parsedForm: form,
    parseWarnings,
    curlExitCode: classified.exitCode,
    detectedFlagError: classified.flagError,
  }
}
