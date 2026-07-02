import { useState, useMemo } from 'react'

// ── Base64url decode ──────────────────────────────────────────────────────────

function b64urlDecode(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/')
  const padded = b64.padEnd(b64.length + (4 - (b64.length % 4)) % 4, '=')
  try { return atob(padded) } catch { return '' }
}

// ── JWT parsing ───────────────────────────────────────────────────────────────

interface JwtData {
  header:    Record<string, unknown>
  payload:   Record<string, unknown>
  signature: string
}

function parseJwt(token: string): JwtData | null {
  const parts = token.trim().split('.')
  if (parts.length !== 3) return null
  try {
    const hRaw = b64urlDecode(parts[0])
    const pRaw = b64urlDecode(parts[1])
    if (!hRaw || !pRaw) return null
    const header  = JSON.parse(hRaw)
    const payload = JSON.parse(pRaw)
    if (typeof header !== 'object' || header === null) return null
    if (typeof payload !== 'object' || payload === null) return null
    return { header: header as Record<string, unknown>, payload: payload as Record<string, unknown>, signature: parts[2] }
  } catch { return null }
}

export function isJwtLike(token: string): boolean {
  const parts = token.trim().split('.')
  if (parts.length !== 3) return false
  return parts.every(p => p.length > 0 && /^[A-Za-z0-9_-]+$/.test(p))
}

// ── JSON syntax colorizer (React nodes, no dangerouslySetInnerHTML) ───────────

type Token = { type: 'key' | 'string' | 'number' | 'bool' | 'other'; text: string }

function tokenizeJson(text: string): Token[] {
  const tokens: Token[] = []
  // Regex matches: quoted string (with optional colon for keys), numbers, booleans/null, everything else
  const re = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(true|false|null)|([^"0-9a-z\n]+)/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const [, str, colon, num, bool, other] = m
    if (str !== undefined) {
      tokens.push({ type: colon ? 'key' : 'string', text: str + (colon ?? '') })
    } else if (num !== undefined) {
      tokens.push({ type: 'number', text: num })
    } else if (bool !== undefined) {
      tokens.push({ type: 'bool', text: bool })
    } else if (other !== undefined) {
      tokens.push({ type: 'other', text: other })
    }
  }
  return tokens
}

function JsonView({ data }: { data: Record<string, unknown> }) {
  const text = JSON.stringify(data, null, 2)
  const tokens = useMemo(() => tokenizeJson(text), [text])
  return (
    <pre className="text-[11px] font-mono leading-relaxed overflow-x-auto whitespace-pre-wrap break-all">
      {tokens.map((t, i) => {
        const cls =
          t.type === 'key'    ? 'text-violet-600 dark:text-violet-400' :
          t.type === 'string' ? 'text-emerald-600 dark:text-emerald-400' :
          t.type === 'number' ? 'text-amber-600 dark:text-amber-400' :
          t.type === 'bool'   ? 'text-blue-600 dark:text-blue-400' : ''
        return cls ? <span key={i} className={cls}>{t.text}</span> : <span key={i}>{t.text}</span>
      })}
    </pre>
  )
}

// ── Time claim helpers ────────────────────────────────────────────────────────

function formatDate(ts: number): string {
  return new Date(ts * 1000).toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
}

function relativeTime(ts: number): { label: string; expired: boolean } {
  const diff = ts - Date.now() / 1000
  const abs  = Math.abs(diff)
  const expired = diff < 0
  let label: string
  if (abs < 60)       label = `${Math.round(abs)}s`
  else if (abs < 3600)  label = `${Math.floor(abs / 60)}m`
  else if (abs < 86400) label = `${Math.floor(abs / 3600)}h`
  else                  label = `${Math.floor(abs / 86400)} day${Math.floor(abs / 86400) !== 1 ? 's' : ''}`
  return { label: expired ? `${label} ago` : `in ${label}`, expired }
}

// ── Standard claim labels ─────────────────────────────────────────────────────

const CLAIM_META: Record<string, { label: string; isTime?: boolean }> = {
  iss: { label: 'Issuer' },
  sub: { label: 'Subject' },
  aud: { label: 'Audience' },
  exp: { label: 'Expires',    isTime: true },
  nbf: { label: 'Not Before', isTime: true },
  iat: { label: 'Issued At',  isTime: true },
  jti: { label: 'JWT ID' },
  azp: { label: 'Authorized Party' },
  sid: { label: 'Session ID' },
  at_hash: { label: 'Access Token Hash' },
  nonce: { label: 'Nonce' },
}

// ── Payload claim renderer ────────────────────────────────────────────────────

function ClaimRow({ claimKey, value }: { claimKey: string; value: unknown }) {
  const meta = CLAIM_META[claimKey]
  const isTime = meta?.isTime && typeof value === 'number'
  const label  = meta?.label ?? claimKey

  let valueNode: React.ReactNode
  if (isTime) {
    const ts = value as number
    const rel = relativeTime(ts)
    valueNode = (
      <div className="space-y-0.5">
        <div className="font-mono text-slate-700 dark:text-slate-300">{ts}</div>
        <div className="text-slate-500 dark:text-slate-400">{formatDate(ts)}</div>
        <div className={`text-xs font-medium ${rel.expired ? 'text-red-500 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
          {rel.expired ? '⚠ EXPIRED' : '✓'} {rel.label}
        </div>
      </div>
    )
  } else if (typeof value === 'string') {
    valueNode = <span className="font-mono text-emerald-700 dark:text-emerald-400 break-all">"{value}"</span>
  } else if (typeof value === 'number') {
    valueNode = <span className="font-mono text-amber-600 dark:text-amber-400">{value}</span>
  } else if (typeof value === 'boolean') {
    valueNode = <span className="font-mono text-blue-600 dark:text-blue-400">{String(value)}</span>
  } else if (value === null) {
    valueNode = <span className="font-mono text-slate-400">null</span>
  } else {
    valueNode = <span className="font-mono text-slate-600 dark:text-slate-400 break-all">{JSON.stringify(value)}</span>
  }

  return (
    <div className="flex gap-3 py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
      <div className="w-28 shrink-0">
        <div className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider font-mono">{claimKey}</div>
        {meta && <div className="text-[10px] text-slate-400 dark:text-slate-600 mt-0.5">{label}</div>}
      </div>
      <div className="flex-1 min-w-0 text-xs">{valueNode}</div>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

type Tab = 'payload' | 'header' | 'signature'

interface Props { token: string }

export function JwtInspector({ token }: Props) {
  const [open, setOpen] = useState(true)
  const [tab, setTab]   = useState<Tab>('payload')

  const jwt = useMemo(() => parseJwt(token), [token])
  if (!jwt) return null

  const exp      = typeof jwt.payload.exp === 'number' ? jwt.payload.exp : null
  const isExpired = exp !== null && exp < Date.now() / 1000
  const alg       = typeof jwt.header.alg === 'string' ? jwt.header.alg : 'unknown'

  // Order: exp first, then iat/nbf, then well-known, then custom
  const payloadOrder = ['sub', 'iss', 'aud', 'jti', 'azp', 'sid', 'at_hash', 'nonce']
  const payloadEntries = useMemo(() => {
    const obj = jwt.payload
    const timeClaims = ['exp', 'iat', 'nbf'].filter(k => k in obj)
    const wellKnown  = payloadOrder.filter(k => k in obj)
    const custom     = Object.keys(obj).filter(k => !timeClaims.includes(k) && !wellKnown.includes(k))
    return [...timeClaims, ...wellKnown, ...custom].map(k => [k, obj[k]] as [string, unknown])
  }, [jwt.payload])

  const TAB_CLS = (t: Tab) =>
    `px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
      tab === t
        ? 'bg-violet-600 text-white'
        : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
    }`

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40 overflow-hidden">
      {/* Header row */}
      <button
        onClick={() => setOpen(p => !p)}
        className="w-full flex items-center gap-2 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors text-left">
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none"
          className={`text-slate-400 shrink-0 transition-transform duration-150 ${open ? 'rotate-90' : ''}`}>
          <path d="M2.5 1.5l5 3.5-5 3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        {/* Lock icon */}
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="text-violet-500 shrink-0">
          <rect x="2" y="5.5" width="8" height="5.5" rx="1.2" stroke="currentColor" strokeWidth="1.2"/>
          <path d="M4 5.5V4a2 2 0 014 0v1.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
          <circle cx="6" cy="8.5" r="0.8" fill="currentColor"/>
        </svg>
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex-1">JWT Inspector</span>
        {isExpired && (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400">
            EXPIRED
          </span>
        )}
        {!isExpired && exp !== null && (
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 font-medium">
            {relativeTime(exp).label}
          </span>
        )}
        <span className="text-[10px] font-mono text-slate-400 dark:text-slate-600 shrink-0 ml-1">{alg}</span>
      </button>

      {open && (
        <div className="border-t border-slate-100 dark:border-slate-800">
          {/* Expired warning banner */}
          {isExpired && (
            <div className="flex items-center gap-2 px-4 py-2.5 bg-red-50 dark:bg-red-900/20 border-b border-red-100 dark:border-red-900/40">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="text-red-500 shrink-0">
                <path d="M7 1L13 12H1L7 1z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/>
                <path d="M7 5.5v3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
                <circle cx="7" cy="10" r="0.6" fill="currentColor"/>
              </svg>
              <span className="text-xs text-red-700 dark:text-red-300 font-medium">
                This token is expired — it will be rejected by most servers
              </span>
            </div>
          )}

          {/* Tab bar */}
          <div className="flex items-center gap-1 px-3 py-2 border-b border-slate-100 dark:border-slate-800">
            <button className={TAB_CLS('payload')}   onClick={() => setTab('payload')}>Payload</button>
            <button className={TAB_CLS('header')}    onClick={() => setTab('header')}>Header</button>
            <button className={TAB_CLS('signature')} onClick={() => setTab('signature')}>Signature</button>
          </div>

          {/* Tab content */}
          <div className="px-4 py-3">
            {tab === 'payload' && (
              <div>
                {payloadEntries.map(([k, v]) => <ClaimRow key={k} claimKey={k} value={v} />)}
                {payloadEntries.length === 0 && (
                  <p className="text-xs text-slate-400 py-2">Empty payload</p>
                )}
              </div>
            )}

            {tab === 'header' && (
              <div className="bg-slate-50 dark:bg-slate-800/50 rounded-lg p-3">
                <JsonView data={jwt.header} />
              </div>
            )}

            {tab === 'signature' && (
              <div className="space-y-3">
                <div>
                  <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">Algorithm</div>
                  <span className="font-mono text-sm text-violet-600 dark:text-violet-400 font-bold">{alg}</span>
                </div>
                <div>
                  <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">Raw Signature</div>
                  <div className="bg-slate-50 dark:bg-slate-800/50 rounded-lg p-3">
                    <code className="text-[11px] font-mono text-slate-600 dark:text-slate-400 break-all leading-relaxed">
                      {jwt.signature}
                    </code>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Footer: signature disclaimer */}
          <div className="flex items-center gap-1.5 px-4 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/20">
            <svg width="11" height="11" viewBox="0 0 11 11" fill="none" className="text-slate-400 shrink-0">
              <circle cx="5.5" cy="5.5" r="4.5" stroke="currentColor" strokeWidth="1.1"/>
              <path d="M5.5 5v3" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
              <circle cx="5.5" cy="3.5" r="0.5" fill="currentColor"/>
            </svg>
            <span className="text-[10px] text-slate-400 dark:text-slate-600">
              Signature not verified — client-side decoding only. Do not trust payload claims without server-side verification.
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
