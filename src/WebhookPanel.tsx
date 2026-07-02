import { useState, useEffect, useRef, useCallback } from 'react'

// ── Types ─────────────────────────────────────────────────────────────────────

interface WebhookRequest {
  uuid: string
  token_id: string
  ip: string
  hostname: string
  method: string
  user_agent: string
  content: string        // raw body
  query: string          // query string
  headers: Record<string, string>
  url: string
  created_at: string
}

interface WebhookState {
  uuid: string | null
  url: string | null
  loading: boolean
  error: string | null
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatTime(iso: string): string {
  try { return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }
  catch { return iso }
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso)
    const now = new Date()
    const isToday = d.toDateString() === now.toDateString()
    return isToday ? formatTime(iso) : d.toLocaleString()
  } catch { return iso }
}

function tryPrettyJson(raw: string): { pretty: string; isJson: boolean } {
  if (!raw || !raw.trim().match(/^[{\[]/)) return { pretty: raw, isJson: false }
  try { return { pretty: JSON.stringify(JSON.parse(raw), null, 2), isJson: true } }
  catch { return { pretty: raw, isJson: false } }
}

const METHOD_COLOR: Record<string, string> = {
  GET:     'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800/40',
  POST:    'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800/40',
  PUT:     'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800/40',
  PATCH:   'text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-900/20 border-orange-200 dark:border-orange-800/40',
  DELETE:  'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800/40',
  HEAD:    'text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-900/20 border-purple-200 dark:border-purple-800/40',
  OPTIONS: 'text-cyan-600 dark:text-cyan-400 bg-cyan-50 dark:bg-cyan-900/20 border-cyan-200 dark:border-cyan-800/40',
}

function methodColor(m: string) {
  return METHOD_COLOR[m.toUpperCase()] ?? 'text-slate-500 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
}

// ── Copy button ───────────────────────────────────────────────────────────────

function CopyBtn({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800) })
  }
  return (
    <button onClick={copy}
      className={`flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border transition-all ${
        copied
          ? 'border-emerald-400 text-emerald-600 dark:text-emerald-400'
          : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-violet-400 hover:text-violet-600 dark:hover:text-violet-300'
      } bg-white dark:bg-slate-800/50`}>
      {copied
        ? <><svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M1.5 5l3 3 4-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>{label ? 'Copied!' : ''}</>
        : <><svg width="10" height="10" viewBox="0 0 10 10" fill="none"><rect x="1" y="2.5" width="5.5" height="6.5" rx=".8" stroke="currentColor" strokeWidth="1.1"/><path d="M3.5 2.5V2a.8.8 0 01.8-.8h3.2a.8.8 0 01.8.8v5.2a.8.8 0 01-.8.8H7" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/></svg>{label ?? ''}</>
      }
    </button>
  )
}

// ── Individual request card ───────────────────────────────────────────────────

function RequestCard({ req, isNew }: { req: WebhookRequest; isNew: boolean }) {
  const [headersOpen, setHeadersOpen] = useState(false)
  const { pretty, isJson } = tryPrettyJson(req.content)
  const headerEntries = Object.entries(req.headers)

  return (
    <div className={`rounded-xl border overflow-hidden transition-all ${
      isNew
        ? 'border-violet-400 dark:border-violet-600 shadow-sm shadow-violet-500/10'
        : 'border-slate-200 dark:border-slate-800'
    } bg-white dark:bg-slate-900/60`}>
      {/* Card header */}
      <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800">
        <span className={`text-[10px] font-bold font-mono px-1.5 py-0.5 rounded border ${methodColor(req.method)}`}>
          {req.method}
        </span>
        <span className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate flex-1" title={req.url}>
          {req.url ? `…${new URL(req.url).pathname}${new URL(req.url).search}` : '/'}
        </span>
        <span className="text-[10px] text-slate-400 dark:text-slate-600 shrink-0">{formatDate(req.created_at)}</span>
        {isNew && (
          <span className="text-[9px] font-bold uppercase tracking-widest text-violet-600 dark:text-violet-400 bg-violet-100 dark:bg-violet-900/30 px-1.5 py-0.5 rounded-full shrink-0">new</span>
        )}
      </div>

      {/* Source info */}
      {req.ip && (
        <div className="px-3.5 py-1.5 flex items-center gap-2 text-[10px] text-slate-400 dark:text-slate-600 border-b border-slate-50 dark:border-slate-800/60">
          <svg width="9" height="9" viewBox="0 0 9 9" fill="none"><circle cx="4.5" cy="4.5" r="3.5" stroke="currentColor" strokeWidth="1"/><path d="M4.5 1.5v3l2 1" stroke="currentColor" strokeWidth=".9" strokeLinecap="round"/></svg>
          {req.ip}
          {req.user_agent && <span className="truncate ml-1">· {req.user_agent}</span>}
        </div>
      )}

      {/* Headers collapsible */}
      {headerEntries.length > 0 && (
        <div className="border-b border-slate-100 dark:border-slate-800">
          <button
            onClick={() => setHeadersOpen(o => !o)}
            className="w-full flex items-center gap-2 px-3.5 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors">
            <svg width="9" height="9" viewBox="0 0 9 9" fill="none"
              className={`text-slate-400 transition-transform duration-150 ${headersOpen ? 'rotate-90' : ''}`}>
              <path d="M2 1.5l4 3-4 3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-600 uppercase tracking-widest">
              Headers <span className="font-normal">({headerEntries.length})</span>
            </span>
          </button>
          {headersOpen && (
            <div className="px-3.5 pb-2.5 space-y-1">
              {headerEntries.map(([k, v]) => (
                <div key={k} className="flex gap-2 text-[11px]">
                  <span className="font-mono text-violet-600 dark:text-violet-400 shrink-0 min-w-[120px]">{k}</span>
                  <span className="font-mono text-slate-600 dark:text-slate-400 break-all">{v}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Body */}
      {req.content ? (
        <div className="px-3.5 py-2.5">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-600 uppercase tracking-widest">
              Body {isJson && <span className="text-emerald-500 dark:text-emerald-400">· JSON</span>}
            </span>
            <CopyBtn text={pretty} />
          </div>
          <pre className={`text-[11px] font-mono leading-relaxed overflow-x-auto whitespace-pre-wrap break-all rounded-lg px-3 py-2 max-h-48 overflow-y-auto ${
            isJson
              ? 'bg-slate-900 dark:bg-black/40 text-emerald-300 dark:text-emerald-400'
              : 'bg-slate-50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300'
          }`}>
            {pretty}
          </pre>
        </div>
      ) : (
        <div className="px-3.5 py-2.5 text-[10px] text-slate-400 dark:text-slate-600 italic">No body</div>
      )}
    </div>
  )
}

// ── Token creation / URL generation ──────────────────────────────────────────

async function createToken(): Promise<string> {
  const res = await fetch('https://webhook.site/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ default_status: 200, default_content: 'OK', default_content_type: 'text/plain', timeout: 0 }),
  })
  if (!res.ok) throw new Error(`webhook.site returned ${res.status}`)
  const data = await res.json()
  return data.uuid as string
}

async function fetchRequests(uuid: string, page = 1): Promise<WebhookRequest[]> {
  const res = await fetch(`https://webhook.site/token/${uuid}/requests?page=${page}&per_page=50&sorting=newest`)
  if (!res.ok) throw new Error(`poll returned ${res.status}`)
  const data = await res.json()
  return (data.data ?? []) as WebhookRequest[]
}

// ── Main component ────────────────────────────────────────────────────────────

interface Props {
  onSetUrl: (url: string) => void
}

export function WebhookPanel({ onSetUrl }: Props) {
  const [state, setState] = useState<WebhookState>({ uuid: null, url: null, loading: false, error: null })
  const [requests, setRequests] = useState<WebhookRequest[]>([])
  const [newIds, setNewIds]     = useState<Set<string>>(new Set())
  const [polling, setPolling]   = useState(false)
  const [pollError, setPollError] = useState<string | null>(null)
  const knownIds = useRef<Set<string>>(new Set())
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const stopPolling = () => {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null }
    setPolling(false)
  }

  const poll = useCallback(async (uuid: string) => {
    try {
      const reqs = await fetchRequests(uuid)
      setPollError(null)
      setRequests(prev => {
        const freshIds = new Set(reqs.map(r => r.uuid))
        const incoming = reqs.filter(r => !knownIds.current.has(r.uuid))
        if (incoming.length > 0) {
          setNewIds(ids => {
            const next = new Set(ids)
            incoming.forEach(r => next.add(r.uuid))
            // Clear "new" badge after 5s
            setTimeout(() => setNewIds(n => { const s = new Set(n); incoming.forEach(r => s.delete(r.uuid)); return s }), 5000)
            return next
          })
          incoming.forEach(r => knownIds.current.add(r.uuid))
        }
        // Merge: keep any previous that webhook.site might not return on page 1, then replace with fresh
        const prevNotInFresh = prev.filter(r => !freshIds.has(r.uuid))
        return [...reqs, ...prevNotInFresh]
      })
    } catch (e) {
      setPollError((e as Error).message)
    }
  }, [])

  const startToken = useCallback(async () => {
    stopPolling()
    setState({ uuid: null, url: null, loading: true, error: null })
    setRequests([])
    knownIds.current = new Set()
    setNewIds(new Set())
    try {
      const uuid = await createToken()
      const url  = `https://webhook.site/${uuid}`
      setState({ uuid, url, loading: false, error: null })
      onSetUrl(url)
      // Kick off polling
      await poll(uuid)
      setPolling(true)
      intervalRef.current = setInterval(() => poll(uuid), 3000)
    } catch (e) {
      setState({ uuid: null, url: null, loading: false, error: (e as Error).message })
    }
  }, [poll, onSetUrl])

  // Auto-generate token on first mount
  useEffect(() => {
    startToken()
    return () => stopPolling()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const { uuid, url, loading, error } = state

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Panel header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 shrink-0 flex-wrap gap-y-2">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          {/* Pulse dot */}
          <div className="relative shrink-0">
            <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 dark:bg-emerald-500" />
            {polling && (
              <div className="absolute inset-0 rounded-full bg-emerald-400 dark:bg-emerald-500 animate-ping opacity-60" />
            )}
          </div>
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Incoming Requests</span>
          {requests.length > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-violet-100 dark:bg-violet-900/30 text-violet-600 dark:text-violet-400 font-semibold">
              {requests.length}
            </span>
          )}
          {polling && !pollError && (
            <span className="text-[10px] text-slate-400 dark:text-slate-600">polling every 3s</span>
          )}
          {pollError && (
            <span className="text-[10px] text-amber-500 dark:text-amber-400 truncate">poll error: {pollError}</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {url && <CopyBtn text={url} label="Copy URL" />}
          <button
            onClick={startToken}
            disabled={loading}
            className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300 bg-white dark:bg-slate-800/50 transition-all disabled:opacity-50 disabled:cursor-not-allowed">
            <svg width="11" height="11" viewBox="0 0 11 11" fill="none" className={loading ? 'animate-spin' : ''}>
              {loading
                ? <circle cx="5.5" cy="5.5" r="4" stroke="currentColor" strokeWidth="1.2" strokeDasharray="6 5" strokeLinecap="round"/>
                : <path d="M1.5 5.5A4 4 0 105.5 1.5H3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/> }
              {!loading && <path d="M1.5 1.5v4h4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>}
            </svg>
            New URL
          </button>
        </div>
      </div>

      {/* Current webhook URL display */}
      <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800/60 shrink-0">
        {loading && (
          <div className="flex items-center gap-2 text-xs text-slate-400 dark:text-slate-600">
            <svg className="animate-spin" width="12" height="12" viewBox="0 0 12 12" fill="none">
              <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.3" strokeDasharray="7 6" strokeLinecap="round"/>
            </svg>
            Generating webhook URL…
          </div>
        )}
        {error && (
          <div className="text-xs text-red-500 dark:text-red-400">
            Failed to create token: {error}
            <button onClick={startToken} className="ml-2 underline hover:no-underline">retry</button>
          </div>
        )}
        {url && !loading && (
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-xs text-slate-600 dark:text-slate-400 truncate flex-1" title={url}>{url}</span>
            <a
              href={`https://webhook.site/#/${uuid}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 text-[10px] text-violet-600 dark:text-violet-400 hover:underline shrink-0">
              View on webhook.site
              <svg width="9" height="9" viewBox="0 0 9 9" fill="none"><path d="M1.5 7.5l6-6M4 1.5h3.5v3.5" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"/></svg>
            </a>
          </div>
        )}
      </div>

      {/* Expiry note */}
      <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800/40 shrink-0">
        <p className="text-[10px] text-amber-600 dark:text-amber-500 flex items-center gap-1.5">
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M5 1L9 9H1L5 1z" stroke="currentColor" strokeWidth="1" strokeLinejoin="round"/><path d="M5 4v2" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/><circle cx="5" cy="7.5" r="0.4" fill="currentColor"/></svg>
          Webhook.site URLs expire after the current session. Generate a new one when you return.
        </p>
      </div>

      {/* Request list */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {!uuid && !loading && !error && (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-400 dark:text-slate-600">
            <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
              <circle cx="20" cy="20" r="17" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 3"/>
              <path d="M14 20h12M20 14v12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
            <span className="text-sm">No webhook URL yet</span>
          </div>
        )}

        {uuid && requests.length === 0 && !loading && (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-400 dark:text-slate-600 py-12">
            <div className="relative">
              <svg width="44" height="44" viewBox="0 0 44 44" fill="none">
                <circle cx="22" cy="22" r="19" stroke="currentColor" strokeWidth="1.5"/>
                <path d="M22 12v12l6 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
              {polling && (
                <div className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-emerald-400 dark:bg-emerald-500">
                  <div className="absolute inset-0 rounded-full bg-emerald-400 dark:bg-emerald-500 animate-ping opacity-60" />
                </div>
              )}
            </div>
            <div className="text-center">
              <div className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">Waiting for requests…</div>
              <div className="text-xs max-w-xs leading-relaxed">
                Send a request to your webhook URL using the curl builder on the left, or from any external system.
              </div>
            </div>
            <div className="bg-slate-100 dark:bg-slate-800 rounded-xl px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-400 max-w-xs break-all text-center">
              {url}
            </div>
          </div>
        )}

        {requests.map(req => (
          <RequestCard key={req.uuid} req={req} isNew={newIds.has(req.uuid)} />
        ))}
      </div>
    </div>
  )
}
