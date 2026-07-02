import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import hljs from 'highlight.js/lib/core'
import bash       from 'highlight.js/lib/languages/bash'
import python     from 'highlight.js/lib/languages/python'
import javascript from 'highlight.js/lib/languages/javascript'
import go         from 'highlight.js/lib/languages/go'
import ruby       from 'highlight.js/lib/languages/ruby'
import php        from 'highlight.js/lib/languages/php'
import json       from 'highlight.js/lib/languages/json'
import type {
  HttpMethod, ContentType, AuthType, ApiKeyLocation,
  Options, KeyValue, FormState, HistoryEntry, Preset, Environment, Collection,
} from './types'
import { parseCurl } from './parseCurl'
import { type Language, LANGUAGES, generateCode } from './codeGen'
import { buildCurl } from './curlBuilder'
import { DiffModal, type CompareItem } from './DiffModal'
import { EnvPanel } from './EnvPanel'
import { CollectionsSidebar } from './CollectionsSidebar'
import { SaveToCollectionModal } from './SaveToCollectionModal'
import { SearchModal } from './SearchModal'
import { JwtInspector, isJwtLike } from './JwtInspector'
import { readCollections, writeCollections } from './collections'
import { DebugPanel } from './DebugPanel'
import { Base64Modal, type Base64ModalMode } from './Base64Modal'
import { MultipartBuilder, UrlEncodeBuilder } from './StructuredBodyBuilder'
import type { MultipartField, UrlEncodeField } from './types'
import { WebhookPanel } from './WebhookPanel'
import { envToRecord, resolveForm, hasUnresolved, collectUnresolved } from './interpolate'

hljs.registerLanguage('bash',       bash)
hljs.registerLanguage('python',     python)
hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('go',         go)
hljs.registerLanguage('ruby',       ruby)
hljs.registerLanguage('php',        php)
hljs.registerLanguage('json',       json)

// ── localStorage ──────────────────────────────────────────────────────────────
const LS_HISTORY    = 'curlcraft_history'
const LS_PRESETS    = 'curlcraft_presets'
const LS_DARK       = 'curlcraft_dark'
const LS_ENVS       = 'curlcraft_envs'
const LS_ACTIVE_ENV = 'curlcraft_active_env'
const MAX_HISTORY = 20

function readHistory(): HistoryEntry[]    { try { return JSON.parse(localStorage.getItem(LS_HISTORY) || '[]') } catch { return [] } }
function writeHistory(h: HistoryEntry[])  { localStorage.setItem(LS_HISTORY, JSON.stringify(h)) }
function readPresets(): Preset[]          { try { return JSON.parse(localStorage.getItem(LS_PRESETS) || '[]') } catch { return [] } }
function writePresets(p: Preset[])        { localStorage.setItem(LS_PRESETS, JSON.stringify(p)) }
function readEnvs(): Environment[]        { try { return JSON.parse(localStorage.getItem(LS_ENVS) || '[]') } catch { return [] } }
function writeEnvs(e: Environment[])      { localStorage.setItem(LS_ENVS, JSON.stringify(e)) }
function readActiveEnv(): string          { return localStorage.getItem(LS_ACTIVE_ENV) || '' }
function writeActiveEnv(id: string)       { localStorage.setItem(LS_ACTIVE_ENV, id) }

// ── curl builder ──────────────────────────────────────────────────────────────
let nextId = 1
const newKV = (): KeyValue => ({ id: nextId++, key: '', value: '' })

const DEFAULT_OPTIONS: Options = {
  followRedirects: false, verbose: false, silent: false, insecure: false,
  timeout: '', maxRedirs: '', outputFile: '', userAgent: '', compressed: false, includeHeaders: false,
}
const DEFAULT_FORM: FormState = {
  method: 'GET', url: '', headers: [], queryParams: [], body: '',
  contentType: 'application/json', authType: 'none', bearerToken: '',
  basicUser: '', basicPass: '', apiKeyName: '', apiKeyValue: '',
  apiKeyLocation: 'header', options: DEFAULT_OPTIONS,
  multipartFields: [], urlEncodeFields: [],
}

const newMultipartField = (): MultipartField => ({
  id: nextId++, name: '', type: 'text', value: '', filename: '', mimeType: '',
})
const newUrlEncodeField = (): UrlEncodeField => ({ id: nextId++, key: '', value: '' })

// ── URL validation ────────────────────────────────────────────────────────────
function isValidUrl(s: string) {
  if (!s.trim()) return false
  try { new URL(s); return true } catch { return false }
}

// ── URL builder parser ────────────────────────────────────────────────────────
const URL_PROTOS = ['https', 'http', 'ws', 'wss'] as const
type UrlProto = typeof URL_PROTOS[number]

function parseUrlToFields(url: string): { proto: UrlProto; host: string; port: string; path: string } {
  const fallback = { proto: 'https' as UrlProto, host: '', port: '', path: '' }
  if (!url.trim()) return fallback
  const tryParse = (s: string) => { try { return new URL(s) } catch { return null } }
  const u = tryParse(url) ?? tryParse('https://' + url)
  if (!u) return fallback
  const proto = u.protocol.replace(':', '')
  return {
    proto: (URL_PROTOS as readonly string[]).includes(proto) ? proto as UrlProto : 'https',
    host: u.hostname,
    port: u.port,
    path: u.pathname === '/' ? '' : u.pathname,
  }
}

// ── JSON validation ───────────────────────────────────────────────────────────
function parseJsonError(text: string): string | null {
  if (!text.trim()) return null
  try { JSON.parse(text); return null } catch (e) {
    if (!(e instanceof SyntaxError)) return 'Invalid JSON'
    const msg = e.message
    // Try to map character position → line number
    const posMatch = msg.match(/position (\d+)/i) ?? msg.match(/\bat (\d+)/)
    if (posMatch) {
      const pos = parseInt(posMatch[1])
      const line = text.slice(0, pos).split('\n').length
      const bare = msg.replace(/\s*at position \d+.*$/i, '').replace(/JSON Parse error:\s*/i, '').trim()
      return `${bare} (line ${line})`
    }
    return msg.replace(/JSON Parse error:\s*/i, '')
  }
}

// ── share / hash encoding ─────────────────────────────────────────────────────
function encodeForm(f: FormState): string {
  return btoa(JSON.stringify(f))
}
function decodeForm(hash: string): FormState | null {
  try {
    const obj = JSON.parse(atob(hash))
    if (obj && typeof obj.method === 'string') {
      // Re-mint IDs so they don't collide
      const remap = (arr: KeyValue[]) => (arr || []).map(r => ({ ...r, id: nextId++ }))
      return { ...DEFAULT_FORM, ...obj, headers: remap(obj.headers), queryParams: remap(obj.queryParams) }
    }
  } catch { /* ignore */ }
  return null
}

// ── Header autocomplete data ──────────────────────────────────────────────────
const HEADER_NAMES = [
  'Accept', 'Accept-Charset', 'Accept-Encoding', 'Accept-Language', 'Accept-Ranges',
  'Access-Control-Allow-Headers', 'Access-Control-Allow-Methods', 'Access-Control-Allow-Origin',
  'Access-Control-Expose-Headers', 'Access-Control-Max-Age', 'Age', 'Authorization',
  'Cache-Control', 'Connection', 'Content-Disposition', 'Content-Encoding',
  'Content-Language', 'Content-Length', 'Content-Location', 'Content-Range',
  'Content-Security-Policy', 'Content-Type', 'Cookie', 'Date', 'ETag', 'Expect',
  'Expires', 'From', 'Host', 'If-Match', 'If-Modified-Since', 'If-None-Match',
  'If-Range', 'If-Unmodified-Since', 'Last-Modified', 'Link', 'Location',
  'Max-Forwards', 'Origin', 'Pragma', 'Proxy-Authorization', 'Range', 'Referer',
  'Retry-After', 'Server', 'Strict-Transport-Security', 'TE', 'Transfer-Encoding',
  'Upgrade', 'User-Agent', 'Vary', 'Via', 'WWW-Authenticate',
  'X-API-Key', 'X-Auth-Token', 'X-Content-Type-Options', 'X-Forwarded-For',
  'X-Forwarded-Host', 'X-Forwarded-Proto', 'X-Frame-Options', 'X-RateLimit-Limit',
  'X-RateLimit-Remaining', 'X-Request-ID', 'X-Requested-With', 'X-XSS-Protection',
]

const CONTENT_TYPE_VALUES = [
  'application/json', 'application/ld+json', 'application/vnd.api+json',
  'application/x-www-form-urlencoded', 'application/xml', 'application/octet-stream',
  'application/pdf', 'application/graphql', 'application/zip',
  'multipart/form-data', 'multipart/mixed',
  'text/plain', 'text/html', 'text/csv', 'text/xml', 'text/css', 'text/javascript',
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml',
]

function highlightMatch(text: string, query: string): React.ReactNode {
  if (!query.trim()) return text
  const idx = text.toLowerCase().indexOf(query.toLowerCase())
  if (idx === -1) return text
  return (
    <>
      {text.slice(0, idx)}
      <span className="font-semibold">{text.slice(idx, idx + query.length)}</span>
      {text.slice(idx + query.length)}
    </>
  )
}

function AutocompleteInput({
  value, onChange, onSelect, suggestions, placeholder, inputClassName, showOnEmpty = false,
}: {
  value: string
  onChange: (val: string) => void
  onSelect?: (val: string) => void
  suggestions: string[]
  placeholder?: string
  inputClassName?: string
  showOnEmpty?: boolean
}) {
  const [open, setOpen]       = useState(false)
  const [activeIdx, setActiveIdx] = useState(-1)
  const [pos, setPos]         = useState({ top: 0, left: 0, width: 0 })
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef  = useRef<HTMLUListElement>(null)

  const filtered = useMemo(() => {
    const q = value.toLowerCase()
    if (!q && !showOnEmpty) return []
    return suggestions.filter(s => !q || s.toLowerCase().includes(q)).slice(0, 12)
  }, [value, suggestions, showOnEmpty])

  const isOpen = open && filtered.length > 0

  const updatePos = useCallback(() => {
    const r = inputRef.current?.getBoundingClientRect()
    if (r) setPos({ top: r.bottom + 4, left: r.left, width: r.width })
  }, [])

  // Reposition on scroll / resize while open
  useEffect(() => {
    if (!isOpen) return
    window.addEventListener('scroll', updatePos, true)
    window.addEventListener('resize', updatePos)
    return () => {
      window.removeEventListener('scroll', updatePos, true)
      window.removeEventListener('resize', updatePos)
    }
  }, [isOpen, updatePos])

  // Scroll active item into view
  useEffect(() => {
    if (activeIdx >= 0 && listRef.current) {
      const el = listRef.current.children[activeIdx] as HTMLElement
      el?.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIdx])

  const commit = (val: string) => {
    onChange(val)
    onSelect?.(val)
    setOpen(false)
    setActiveIdx(-1)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen) { return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIdx(i => Math.min(i + 1, filtered.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIdx(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter' && activeIdx >= 0) { e.preventDefault(); commit(filtered[activeIdx]) }
    else if (e.key === 'Escape') { setOpen(false); setActiveIdx(-1) }
  }

  return (
    <div className="flex-1 min-w-0">
      <input
        ref={inputRef}
        className={inputClassName}
        placeholder={placeholder}
        value={value}
        onChange={e => { onChange(e.target.value); setOpen(true); setActiveIdx(-1); updatePos() }}
        onFocus={() => { updatePos(); setOpen(true) }}
        onBlur={() => setTimeout(() => { setOpen(false); setActiveIdx(-1) }, 150)}
        onKeyDown={handleKeyDown}
        autoComplete="off"
        spellCheck={false}
      />
      {isOpen && createPortal(
        <ul
          ref={listRef}
          style={{ position: 'fixed', top: pos.top, left: pos.left, width: pos.width, zIndex: 9999 }}
          className="bg-white dark:bg-[#0f1219] border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl overflow-y-auto max-h-52 py-1">
          {filtered.map((s, i) => (
            <li
              key={s}
              onMouseDown={e => { e.preventDefault(); commit(s) }}
              className={`px-3 py-1.5 text-xs font-mono cursor-pointer transition-colors ${
                i === activeIdx
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}>
              {highlightMatch(s, value)}
            </li>
          ))}
        </ul>,
        document.body
      )}
    </div>
  )
}

function HeaderKVRows({ rows, onChange, onRemove }: {
  rows: KeyValue[]
  onChange: (id: number, field: 'key' | 'value', val: string) => void
  onRemove: (id: number) => void
}) {
  const kvCls = "w-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-3 py-1.5 text-sm text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors"
  return (
    <div className="space-y-2">
      {rows.map(row => {
        const isContentType = row.key.toLowerCase() === 'content-type'
        return (
          <div key={row.id} className="flex gap-2">
            <AutocompleteInput
              value={row.key}
              onChange={v => onChange(row.id, 'key', v)}
              suggestions={HEADER_NAMES}
              placeholder="Header-Name"
              inputClassName={kvCls}
            />
            {isContentType ? (
              <AutocompleteInput
                value={row.value}
                onChange={v => onChange(row.id, 'value', v)}
                suggestions={CONTENT_TYPE_VALUES}
                placeholder="value"
                inputClassName={kvCls}
                showOnEmpty
              />
            ) : (
              <div className="flex-1 min-w-0">
                <input
                  className={kvCls}
                  placeholder="value"
                  value={row.value}
                  onChange={e => onChange(row.id, 'value', e.target.value)}
                />
              </div>
            )}
            <button
              onClick={() => onRemove(row.id)}
              className="w-7 h-7 flex items-center justify-center text-slate-400 dark:text-slate-500 hover:text-red-500 transition-colors text-xl leading-none rounded hover:bg-red-500/10 shrink-0">
              ×
            </button>
          </div>
        )
      })}
    </div>
  )
}

// ── reusable UI ───────────────────────────────────────────────────────────────
function KVRows({ rows, onChange, onRemove, keyPlaceholder = 'Key', valuePlaceholder = 'Value' }: {
  rows: KeyValue[]
  onChange: (id: number, field: 'key' | 'value', val: string) => void
  onRemove: (id: number) => void
  keyPlaceholder?: string; valuePlaceholder?: string
}) {
  return (
    <div className="space-y-2">
      {rows.map(row => (
        <div key={row.id} className="flex gap-2">
          <input className="flex-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-3 py-1.5 text-sm text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors"
            placeholder={keyPlaceholder} value={row.key} onChange={e => onChange(row.id, 'key', e.target.value)} />
          <input className="flex-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-3 py-1.5 text-sm text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors"
            placeholder={valuePlaceholder} value={row.value} onChange={e => onChange(row.id, 'value', e.target.value)} />
          <button onClick={() => onRemove(row.id)}
            className="w-7 h-7 flex items-center justify-center text-slate-400 dark:text-slate-500 hover:text-red-500 transition-colors text-xl leading-none rounded hover:bg-red-500/10">×</button>
        </div>
      ))}
    </div>
  )
}

function Label({ children }: { children: React.ReactNode }) {
  return <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5">{children}</div>
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 bg-white dark:bg-slate-900/40">
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-widest">{title}</div>
        {action}
      </div>
      {children}
    </div>
  )
}

const METHOD_COLORS: Record<HttpMethod, string> = {
  GET: 'text-emerald-600 dark:text-emerald-400', POST: 'text-blue-600 dark:text-blue-400',
  PUT: 'text-amber-600 dark:text-amber-400', PATCH: 'text-orange-600 dark:text-orange-400',
  DELETE: 'text-red-600 dark:text-red-400', HEAD: 'text-purple-600 dark:text-purple-400',
  OPTIONS: 'text-cyan-600 dark:text-cyan-400',
}
const METHOD_BG: Record<HttpMethod, string> = {
  GET: 'bg-emerald-100 dark:bg-emerald-900/40', POST: 'bg-blue-100 dark:bg-blue-900/40',
  PUT: 'bg-amber-100 dark:bg-amber-900/40', PATCH: 'bg-orange-100 dark:bg-orange-900/40',
  DELETE: 'bg-red-100 dark:bg-red-900/40', HEAD: 'bg-purple-100 dark:bg-purple-900/40',
  OPTIONS: 'bg-cyan-100 dark:bg-cyan-900/40',
}
function formatTs(ts: number) {
  return new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

// ── Paste curl modal ──────────────────────────────────────────────────────────
function PasteModal({ onApply, onClose }: { onApply: (f: Partial<FormState>) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const [warnings, setWarnings] = useState<string[]>([])
  const [parsed, setParsed] = useState<Partial<FormState> | null>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { taRef.current?.focus() }, [])
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [onClose])

  const handleParse = () => {
    const r = parseCurl(text.trim()); setParsed(r.form); setWarnings(r.warnings)
  }

  const inputCls = "w-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors"

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-2xl bg-white dark:bg-[#0f1219] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="font-semibold text-slate-900 dark:text-white">Paste curl command</div>
            <div className="text-xs text-slate-500 mt-0.5">Paste any curl command and click Parse to populate the form</div>
          </div>
          <button onClick={onClose} className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-lg leading-none transition-colors">×</button>
        </div>
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          <div>
            <Label>curl command</Label>
            <textarea ref={taRef}
              className={`${inputCls} font-mono text-xs leading-relaxed resize-none h-36`}
              placeholder={"curl -X POST 'https://api.example.com/data' \\\n  -H 'Authorization: Bearer token' \\\n  -H 'Content-Type: application/json' \\\n  --data-raw '{\"key\":\"value\"}'"}
              value={text} onChange={e => { setText(e.target.value); setParsed(null); setWarnings([]) }} spellCheck={false} />
          </div>
          {warnings.length > 0 && (
            <div className="border border-amber-300 dark:border-amber-700/50 bg-amber-50 dark:bg-amber-900/20 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 text-xs font-semibold uppercase tracking-wider">
                <svg width="13" height="13" viewBox="0 0 13 13" fill="none"><path d="M6.5 1L12 11H1L6.5 1z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/><path d="M6.5 5v3M6.5 9.5v.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>
                {warnings.length} warning{warnings.length > 1 ? 's' : ''}
              </div>
              {warnings.map((w, i) => <div key={i} className="text-xs text-amber-700 dark:text-amber-300/80 font-mono">{w}</div>)}
            </div>
          )}
          {parsed && (
            <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-widest">Parsed preview</div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {([
                  ['Method', parsed.method],
                  ['URL', parsed.url],
                  parsed.headers?.length ? ['Headers', parsed.headers.map(h => `${h.key}: ${h.value}`).join('\n')] : null,
                  parsed.queryParams?.length ? ['Query params', parsed.queryParams.map(p => `${p.key}=${p.value}`).join('\n')] : null,
                  parsed.body ? ['Body', parsed.body.length > 120 ? parsed.body.slice(0, 120) + '…' : parsed.body] : null,
                  parsed.authType !== 'none' ? ['Auth', parsed.authType] : null,
                ] as [string, string][]).filter(Boolean).map(([label, value]) => (
                  <div key={label} className="flex gap-3 px-4 py-2.5 text-xs">
                    <span className="w-24 shrink-0 text-slate-400 dark:text-slate-500 font-medium">{label}</span>
                    <span className="text-slate-700 dark:text-slate-300 font-mono whitespace-pre-wrap break-all">{value}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800">
          <button onClick={onClose} className="text-sm text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 transition-colors px-4 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">Cancel</button>
          <div className="flex gap-2">
            <button onClick={handleParse} disabled={!text.trim()}
              className="text-sm px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300 transition-all disabled:opacity-40 disabled:cursor-not-allowed">
              Parse
            </button>
            <button onClick={() => { if (parsed) { onApply(parsed); onClose() } }} disabled={!parsed}
              className="text-sm px-5 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
              Apply to form
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── History drawer ────────────────────────────────────────────────────────────
function HistoryDrawer({ entries, presets, onRestore, onClear, onClose, onCompare }: {
  entries: HistoryEntry[]
  presets: Preset[]
  onRestore: (e: HistoryEntry) => void
  onClear: () => void
  onClose: () => void
  onCompare: (a: CompareItem, b: CompareItem) => void
}) {
  const [compareMode, setCompareMode] = useState(false)
  const [selected, setSelected] = useState<string[]>([])

  const totalItems = entries.length + presets.length
  const canCompare = totalItems >= 2

  const toggle = (id: string) => {
    setSelected(prev => {
      if (prev.includes(id)) return prev.filter(x => x !== id)
      if (prev.length < 2)   return [...prev, id]
      return [prev[1], id]  // drop oldest, add new
    })
  }

  const handleCompare = () => {
    const resolve = (id: string): CompareItem | null => {
      if (id.startsWith('h_')) {
        const e = entries.find(e => `h_${e.id}` === id)
        return e ? { label: `${e.method} ${e.url} · ${formatTs(e.timestamp)}`, form: e.form } : null
      }
      const p = presets.find(p => `p_${p.id}` === id)
      return p ? { label: `${p.name} (preset)`, form: p.form } : null
    }
    const [a, b] = selected.map(resolve)
    if (a && b) { onCompare(a, b); onClose() }
  }

  return (
    <div className="fixed inset-0 z-50 flex">
      <div className="flex-1 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="w-full max-w-[420px] bg-white dark:bg-[#0f1219] border-l border-slate-200 dark:border-slate-700 flex flex-col shadow-2xl">

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="font-semibold text-slate-900 dark:text-white text-sm">
              {compareMode ? 'Select 2 to Compare' : 'Command History'}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {compareMode
                ? `${selected.length}/2 selected`
                : `${entries.length} of ${MAX_HISTORY} max`}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!compareMode && entries.length > 0 && (
              <button onClick={onClear} className="text-xs text-slate-400 hover:text-red-500 transition-colors px-2 py-1 rounded hover:bg-red-500/10">Clear all</button>
            )}
            {canCompare && (
              <button
                onClick={() => { setCompareMode(m => !m); setSelected([]) }}
                className={`text-xs px-2.5 py-1 rounded-lg border transition-all ${
                  compareMode
                    ? 'border-violet-400 text-violet-600 dark:text-violet-300 bg-violet-50 dark:bg-violet-900/20'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-violet-400 hover:text-violet-600 dark:hover:text-violet-300'
                }`}>
                <svg width="11" height="11" viewBox="0 0 11 11" fill="none" className="inline mr-1"><path d="M1 2h4M1 5.5h9M1 9h4M6 9h4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>
                Compare
              </button>
            )}
            <button onClick={onClose} className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-lg leading-none transition-colors">×</button>
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto">
          {/* History entries */}
          {entries.length === 0 && !compareMode ? (
            <div className="flex flex-col items-center justify-center h-40 text-slate-400 dark:text-slate-600 gap-2">
              <svg width="32" height="32" viewBox="0 0 32 32" fill="none"><circle cx="16" cy="16" r="12" stroke="currentColor" strokeWidth="1.5"/><path d="M16 10v6l4 2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
              <span className="text-sm">No history yet</span>
              <span className="text-xs">Commands auto-save when URL is set</span>
            </div>
          ) : (
            <>
              {entries.length > 0 && (
                <>
                  {compareMode && (
                    <div className="px-5 py-1.5 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500 bg-slate-50 dark:bg-slate-800/40 border-b border-slate-100 dark:border-slate-800">
                      History
                    </div>
                  )}
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {entries.map(e => {
                      const id = `h_${e.id}`
                      const isSelected = selected.includes(id)
                      return compareMode ? (
                        <button key={e.id} onClick={() => toggle(id)}
                          className={`w-full text-left px-5 py-3.5 flex items-start gap-3 transition-colors ${
                            isSelected ? 'bg-violet-50 dark:bg-violet-900/20' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}>
                          <div className={`mt-0.5 w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 transition-all ${
                            isSelected ? 'bg-violet-600 border-violet-600' : 'border-slate-300 dark:border-slate-600'
                          }`}>
                            {isSelected && <svg width="8" height="8" viewBox="0 0 8 8" fill="none"><path d="M1 4l2 2 4-4" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${METHOD_COLORS[e.method]} ${METHOD_BG[e.method]}`}>{e.method}</span>
                              <span className="text-[11px] text-slate-400">{formatTs(e.timestamp)}</span>
                            </div>
                            <div className="text-xs text-slate-700 dark:text-slate-300 truncate font-mono">{e.url}</div>
                          </div>
                        </button>
                      ) : (
                        <button key={e.id} onClick={() => onRestore(e)}
                          className="w-full text-left px-5 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors group">
                          <div className="flex items-center gap-2 mb-1.5">
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${METHOD_COLORS[e.method]} ${METHOD_BG[e.method]}`}>{e.method}</span>
                            <span className="text-[11px] text-slate-400">{formatTs(e.timestamp)}</span>
                            <span className="ml-auto text-[10px] text-violet-500 opacity-0 group-hover:opacity-100 transition-opacity">Restore →</span>
                          </div>
                          <div className="text-xs text-slate-700 dark:text-slate-300 truncate font-mono">{e.url}</div>
                          <div className="text-[11px] text-slate-400 dark:text-slate-600 truncate font-mono mt-0.5">{e.curl.split('\n')[0]}</div>
                        </button>
                      )
                    })}
                  </div>
                </>
              )}

              {/* Presets section (compare mode shows them; normal mode they're in header dropdown) */}
              {compareMode && presets.length > 0 && (
                <>
                  <div className="px-5 py-1.5 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500 bg-slate-50 dark:bg-slate-800/40 border-y border-slate-100 dark:border-slate-800">
                    Presets
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {presets.map(p => {
                      const id = `p_${p.id}`
                      const isSelected = selected.includes(id)
                      return (
                        <button key={p.id} onClick={() => toggle(id)}
                          className={`w-full text-left px-5 py-3.5 flex items-start gap-3 transition-colors ${
                            isSelected ? 'bg-violet-50 dark:bg-violet-900/20' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}>
                          <div className={`mt-0.5 w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 transition-all ${
                            isSelected ? 'bg-violet-600 border-violet-600' : 'border-slate-300 dark:border-slate-600'
                          }`}>
                            {isSelected && <svg width="8" height="8" viewBox="0 0 8 8" fill="none"><path d="M1 4l2 2 4-4" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${METHOD_COLORS[p.form.method]} ${METHOD_BG[p.form.method]}`}>{p.form.method}</span>
                              <span className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate">{p.name}</span>
                            </div>
                            <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate font-mono">{p.form.url || '—'}</div>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* Compare footer */}
        {compareMode && (
          <div className="border-t border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-3">
            <button onClick={() => { setCompareMode(false); setSelected([]) }}
              className="text-sm text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 transition-colors">
              Cancel
            </button>
            <button
              onClick={handleCompare}
              disabled={selected.length !== 2}
              className="flex items-center gap-2 text-sm px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
              <svg width="13" height="13" viewBox="0 0 13 13" fill="none"><path d="M1 2h4M1 5.5h11M1 9h4M8 9h4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>
              Compare{selected.length === 2 ? ' 2 selected' : ` (${selected.length}/2)`}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Response panel ────────────────────────────────────────────────────────────
interface ResponseData {
  status: number
  statusText: string
  headers: [string, string][]
  body: string
  contentType: string
  elapsed: number
  size: number
}

function fmtBytes(n: number) {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`
}

function ResponsePanel({ data, onClear }: { data: ResponseData; onClear: () => void }) {
  const [headersOpen, setHeadersOpen] = useState(false)

  const statusColor =
    data.status >= 500 ? 'text-red-600 dark:text-red-400' :
    data.status >= 400 ? 'text-red-500 dark:text-red-400' :
    data.status >= 300 ? 'text-amber-600 dark:text-amber-400' :
                         'text-emerald-600 dark:text-emerald-400'
  const statusBg =
    data.status >= 500 ? 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800/40' :
    data.status >= 400 ? 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800/40' :
    data.status >= 300 ? 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800/40' :
                         'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800/40'

  // Detect body type — prefer Content-Type, fall back to sniffing
  const looksJson = data.contentType.includes('json') ||
    (!data.contentType.includes('html') && (data.body.trimStart().startsWith('{') || data.body.trimStart().startsWith('[')))
  const looksHtml = data.contentType.includes('text/html')

  const formattedJson = useMemo(() => {
    if (!looksJson || !data.body.trim()) return null
    try { return JSON.stringify(JSON.parse(data.body), null, 2) } catch { return null }
  }, [data.body, looksJson])

  const highlightedJson = useMemo(() => {
    if (!formattedJson) return null
    return hljs.highlight(formattedJson, { language: 'json' }).value
  }, [formattedJson])

  return (
    <div className="mt-4 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shrink-0">

      {/* Status bar */}
      <div className={`flex items-center justify-between px-4 py-2.5 border-b ${statusBg}`}>
        <div className="flex items-center gap-3 min-w-0">
          <span className={`text-sm font-bold font-mono shrink-0 ${statusColor}`}>
            {data.status} {data.statusText}
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">{data.elapsed} ms</span>
          <span className="text-xs text-slate-400 dark:text-slate-500 shrink-0">{fmtBytes(data.size)}</span>
        </div>
        <button
          onClick={onClear}
          className="text-xs text-slate-400 hover:text-red-500 dark:hover:text-red-400 transition-colors px-2 py-1 rounded hover:bg-red-500/10 shrink-0 ml-3">
          Clear
        </button>
      </div>

      {/* Headers (collapsible) */}
      <div className="border-b border-slate-100 dark:border-slate-800/60">
        <button
          onClick={() => setHeadersOpen(o => !o)}
          className="w-full flex items-center justify-between px-4 py-2 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300 transition-colors">
          <span>Response Headers ({data.headers.length})</span>
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none"
            className={`transition-transform duration-150 ${headersOpen ? 'rotate-180' : ''}`}>
            <path d="M1.5 3.5l4 4 4-4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </button>
        {headersOpen && (
          <div className="px-4 pb-3 space-y-1.5 max-h-48 overflow-y-auto">
            {data.headers.map(([k, v], i) => (
              <div key={i} className="flex gap-2 text-xs font-mono leading-snug">
                <span className="text-slate-400 dark:text-slate-500 shrink-0 select-all">{k}:</span>
                <span className="text-slate-700 dark:text-slate-300 break-all select-all">{v}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Body */}
      <div>
        <div className="flex items-center justify-between px-4 py-2 border-b border-slate-100 dark:border-slate-800/60">
          <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">Response Body</span>
          {data.contentType && (
            <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono">{data.contentType.split(';')[0]}</span>
          )}
        </div>
        {looksHtml ? (
          <iframe
            srcDoc={data.body}
            sandbox="allow-scripts"
            className="w-full h-64 border-0 bg-white"
            title="Response preview"
          />
        ) : highlightedJson ? (
          <pre
            className="text-xs font-mono leading-relaxed whitespace-pre-wrap break-words p-4 bg-[#f6f8fa] dark:bg-[#0d1117] text-slate-800 dark:text-slate-300 overflow-x-auto max-h-96 overflow-y-auto"
            dangerouslySetInnerHTML={{ __html: highlightedJson }}
          />
        ) : (
          <pre className="text-xs font-mono leading-relaxed whitespace-pre-wrap break-words p-4 bg-[#f6f8fa] dark:bg-[#0d1117] text-slate-800 dark:text-slate-300 overflow-x-auto max-h-96 overflow-y-auto">
            {data.body || <span className="text-slate-400 dark:text-slate-600 italic">Empty response body</span>}
          </pre>
        )}
      </div>
    </div>
  )
}

// ── Main app ──────────────────────────────────────────────────────────────────
export default function App() {
  const [form, setForm]           = useState<FormState>(DEFAULT_FORM)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [copied, setCopied]       = useState(false)
  const [shared, setShared]       = useState(false)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [urlError, setUrlError]   = useState(false)
  const [history, setHistory]     = useState<HistoryEntry[]>(readHistory)
  const [presets, setPresets]     = useState<Preset[]>(readPresets)
  const [selectedPreset, setSelectedPreset] = useState('')
  const [isDark, setIsDark]       = useState(() => document.documentElement.classList.contains('dark'))
  const [rightTab, setRightTab]   = useState<'curl' | 'code'>('curl')
  const [exportLang, setExportLang] = useState<Language>('python')
  const [diffItems, setDiffItems]   = useState<[CompareItem, CompareItem] | null>(null)
  const [bulkMode, setBulkMode]     = useState(false)
  const [bulkUrls, setBulkUrls]     = useState('')
  const [bulkResults, setBulkResults] = useState<{url: string; curl: string}[]>([])
  const [bulkAllCopied, setBulkAllCopied]   = useState(false)
  const [bulkBashCopied, setBulkBashCopied] = useState(false)
  const [environments, setEnvironments]     = useState<Environment[]>(readEnvs)
  const [activeEnvId, setActiveEnvId]       = useState<string>(readActiveEnv)
  const [envPanelOpen, setEnvPanelOpen]     = useState(false)
  const [collections, setCollections]         = useState<Collection[]>(readCollections)
  const [collectionsOpen, setCollectionsOpen] = useState(false)
  const [debugOpen, setDebugOpen]             = useState(false)
  const [b64Modal, setB64Modal]               = useState<{ mode: Base64ModalMode; initialPlain?: string; initialB64?: string } | null>(null)
  const [webhookMode, setWebhookMode]         = useState(false)
  const [saveToCollOpen, setSaveToCollOpen]   = useState(false)
  const [searchOpen, setSearchOpen]           = useState(false)
  const [showRaw, setShowRaw]               = useState(false)
  const [jsonError, setJsonError]           = useState<string | null>(null)
  const [isFetching, setIsFetching]         = useState(false)
  const [responseData, setResponseData]     = useState<ResponseData | null>(null)
  const [fetchError, setFetchError]         = useState<string | null>(null)
  const [urlBuilderMode, setUrlBuilderMode] = useState(false)
  const [urlProto, setUrlProto]             = useState<UrlProto>('https')
  const [urlHost, setUrlHost]               = useState('')
  const [urlPort, setUrlPort]               = useState('')
  const [urlPath, setUrlPath]               = useState('')
  const prevCurlRef = useRef('')
  const jsonDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const urlBuilderRef = useRef<HTMLDivElement>(null)

  // Load from URL hash on mount
  useEffect(() => {
    const hash = window.location.hash.slice(1)
    if (!hash) return
    const restored = decodeForm(hash)
    if (restored) setForm(restored)
  }, [])

  // Cmd+K / Ctrl+K → open search
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setSearchOpen(prev => !prev)
      }
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [])

  const set = useCallback(<K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm(prev => ({ ...prev, [key]: value })), [])
  const setOpt = useCallback(<K extends keyof Options>(key: K, value: Options[K]) =>
    setForm(prev => ({ ...prev, options: { ...prev.options, [key]: value } })), [])

  const addHeader = () => setForm(p => ({ ...p, headers: [...p.headers, newKV()] }))
  const addParam  = () => setForm(p => ({ ...p, queryParams: [...p.queryParams, newKV()] }))
  const updateKV  = (list: 'headers' | 'queryParams', id: number, field: 'key' | 'value', val: string) =>
    setForm(p => ({ ...p, [list]: p[list].map(r => r.id === id ? { ...r, [field]: val } : r) }))
  const removeKV  = (list: 'headers' | 'queryParams', id: number) =>
    setForm(p => ({ ...p, [list]: p[list].filter(r => r.id !== id) }))

  const activeEnv  = useMemo(() => environments.find(e => e.id === activeEnvId) ?? null, [environments, activeEnvId])
  const activeVars = useMemo(() => activeEnv ? envToRecord(activeEnv.vars) : {}, [activeEnv])
  const resolvedForm = useMemo(() => resolveForm(form, activeVars), [form, activeVars])
  const unresolvedVars = useMemo(() => collectUnresolved(form, activeVars), [form, activeVars])

  const rawCurl      = useMemo(() => buildCurl(form), [form])
  const resolvedCurl = useMemo(() => buildCurl(resolvedForm), [resolvedForm])
  const curlCmd = showRaw ? rawCurl : resolvedCurl

  const hasBody = ['POST', 'PUT', 'PATCH'].includes(form.method)

  // URL builder derived values
  const composedUrl = useMemo(() => {
    if (!urlHost.trim()) return ''
    let u = `${urlProto}://${urlHost.trim()}`
    if (urlPort.trim()) u += `:${urlPort.trim()}`
    const p = urlPath.trim()
    if (p) u += p.startsWith('/') ? p : `/${p}`
    return u
  }, [urlProto, urlHost, urlPort, urlPath])

  const urlPreview = useMemo(() => {
    if (!urlBuilderMode) return ''
    const params = form.queryParams
      .filter(p => p.key.trim())
      .map(p => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`)
    return composedUrl + (params.length ? (composedUrl.includes('?') ? '&' : '?') + params.join('&') : '')
  }, [urlBuilderMode, composedUrl, form.queryParams])

  // highlight.js syntax highlighting — post-process to color {{VAR}} tokens in raw mode
  const highlightedCurl = useMemo(() => {
    const base = hljs.highlight(curlCmd, { language: 'bash' }).value
    if (!showRaw || !curlCmd.includes('{{')) return base
    return base.replace(/\{\{([^}]+)\}\}/g, (match, key) => {
      const resolved = key.trim() in activeVars
      const cls = resolved
        ? 'bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300 rounded px-0.5'
        : 'bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300 rounded px-0.5'
      return `<span class="${cls}">${match}</span>`
    })
  }, [curlCmd, showRaw, activeVars])

  const exportCode = useMemo(() => generateCode(exportLang, form), [exportLang, form])
  const hlLang     = useMemo(() => LANGUAGES.find(l => l.id === exportLang)?.hlLang ?? 'plaintext', [exportLang])
  const highlightedExport = useMemo(
    () => hljs.highlight(exportCode, { language: hlLang }).value,
    [exportCode, hlLang]
  )

  const parsedUrls = useMemo(() =>
    bulkUrls.split('\n').map(u => u.trim()).filter(Boolean).slice(0, 50),
    [bulkUrls]
  )

  const highlightedBulkResults = useMemo(
    () => bulkResults.map(r => ({ ...r, html: hljs.highlight(r.curl, { language: 'bash' }).value })),
    [bulkResults]
  )

  // Auto-save history
  useEffect(() => {
    if (!form.url.trim() || curlCmd === prevCurlRef.current) return
    prevCurlRef.current = curlCmd
    const entry: HistoryEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      timestamp: Date.now(), url: form.url, method: form.method, curl: curlCmd, form,
    }
    setHistory(prev => {
      const deduped = prev.filter(e => e.curl !== curlCmd)
      const next = [entry, ...deduped].slice(0, MAX_HISTORY)
      writeHistory(next); return next
    })
  }, [curlCmd, form])

  // Sync form.url when URL builder fields change
  useEffect(() => {
    if (urlBuilderMode) setForm(p => ({ ...p, url: composedUrl }))
  }, [urlBuilderMode, composedUrl])

  // Scroll builder fields into view when opened
  useEffect(() => {
    if (urlBuilderMode) {
      requestAnimationFrame(() => {
        urlBuilderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      })
    }
  }, [urlBuilderMode])

  // Dark mode toggle
  const toggleDark = () => {
    const next = !isDark
    setIsDark(next)
    document.documentElement.classList.toggle('dark', next)
    localStorage.setItem(LS_DARK, String(next))
  }

  // Copy with URL validation (only for curl tab)
  const copy = async () => {
    if (rightTab === 'curl') {
      if (!isValidUrl(form.url)) {
        setUrlError(true); setTimeout(() => setUrlError(false), 2500); return
      }
      await navigator.clipboard.writeText(curlCmd)
    } else {
      await navigator.clipboard.writeText(exportCode)
    }
    setCopied(true); setTimeout(() => setCopied(false), 2000)
  }

  // Share via URL hash
  const share = async () => {
    const encoded = encodeForm(form)
    window.location.hash = encoded
    await navigator.clipboard.writeText(window.location.href)
    setShared(true); setTimeout(() => setShared(false), 2500)
  }

  // Reset form
  const reset = () => {
    setForm(DEFAULT_FORM)
    window.location.hash = ''
    prevCurlRef.current = ''
  }

  // Presets
  const savePreset = () => {
    const name = window.prompt('Preset name:', form.url || 'My preset')
    if (!name?.trim()) return
    const p: Preset = { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, name: name.trim(), form }
    setPresets(prev => { const next = [p, ...prev]; writePresets(next); return next })
  }
  const loadPreset = (id: string) => {
    const p = presets.find(p => p.id === id); if (p) { setForm(p.form); setSelectedPreset('') }
  }
  const deletePreset = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setPresets(prev => { const next = prev.filter(p => p.id !== id); writePresets(next); return next })
    if (selectedPreset === id) setSelectedPreset('')
  }

  // History
  const restoreHistory = (e: HistoryEntry) => { setForm(e.form); setHistoryOpen(false) }
  const clearHistory   = () => { setHistory([]); writeHistory([]) }
  const applyParsed    = (partial: Partial<FormState>) => setForm(prev => ({ ...prev, ...partial }))

  // JSON validation — debounced 300ms
  useEffect(() => {
    if (form.contentType !== 'application/json') { setJsonError(null); return }
    if (jsonDebounceRef.current) clearTimeout(jsonDebounceRef.current)
    jsonDebounceRef.current = setTimeout(() => {
      setJsonError(parseJsonError(form.body))
    }, 300)
    return () => { if (jsonDebounceRef.current) clearTimeout(jsonDebounceRef.current) }
  }, [form.body, form.contentType])

  const formatJson = () => {
    try { setForm(p => ({ ...p, body: JSON.stringify(JSON.parse(p.body), null, 2) })) } catch { /* ignore */ }
  }
  const minifyJson = () => {
    try { setForm(p => ({ ...p, body: JSON.stringify(JSON.parse(p.body)) })) } catch { /* ignore */ }
  }

  const sendRequest = async () => {
    const f = resolvedForm
    if (!f.url.trim()) return
    setIsFetching(true)
    setResponseData(null)
    setFetchError(null)

    // Build URL with query params
    let url = f.url
    const params: string[] = []
    f.queryParams.forEach(p => { if (p.key) params.push(`${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`) })
    if (f.authType === 'apikey' && f.apiKeyLocation === 'query' && f.apiKeyName)
      params.push(`${encodeURIComponent(f.apiKeyName)}=${encodeURIComponent(f.apiKeyValue)}`)
    if (params.length) url += (url.includes('?') ? '&' : '?') + params.join('&')

    // Build headers
    const headers: Record<string, string> = {}
    f.headers.forEach(h => { if (h.key) headers[h.key] = h.value })
    if (f.authType === 'bearer' && f.bearerToken)
      headers['Authorization'] = `Bearer ${f.bearerToken}`
    else if (f.authType === 'basic' && (f.basicUser || f.basicPass))
      headers['Authorization'] = `Basic ${btoa(`${f.basicUser}:${f.basicPass}`)}`
    else if (f.authType === 'apikey' && f.apiKeyLocation === 'header' && f.apiKeyName)
      headers[f.apiKeyName] = f.apiKeyValue

    const hasBody = ['POST', 'PUT', 'PATCH'].includes(f.method)
    if (hasBody && f.body) headers['Content-Type'] = f.contentType

    const init: RequestInit = { method: f.method, headers }
    if (hasBody && f.body) init.body = f.body

    const start = performance.now()
    try {
      const res = await fetch(url, init)
      const elapsed = Math.round(performance.now() - start)
      const respHeaders: [string, string][] = []
      res.headers.forEach((v, k) => respHeaders.push([k, v]))
      const contentType = res.headers.get('content-type') ?? ''
      const body = await res.text()
      const size = new TextEncoder().encode(body).length
      setResponseData({ status: res.status, statusText: res.statusText, headers: respHeaders, body, contentType, elapsed, size })
    } catch (e) {
      // TypeError is thrown for both CORS blocks and network failures — browser intentionally hides the distinction
      setFetchError(e instanceof TypeError ? 'cors' : String(e))
    } finally {
      setIsFetching(false)
    }
  }

  const handleEnvsChange = (envs: Environment[]) => { setEnvironments(envs); writeEnvs(envs) }
  const handleCollectionsChange = (cols: Collection[]) => { setCollections(cols); writeCollections(cols) }

  const loadForm = (f: FormState) => {
    setForm({
      multipartFields: [], urlEncodeFields: [],
      ...f,
      headers: f.headers.map(h => ({ ...h, id: nextId++ })),
      queryParams: f.queryParams.map(p => ({ ...p, id: nextId++ })),
      multipartFields: (f.multipartFields ?? []).map(r => ({ ...r, id: nextId++ })),
      urlEncodeFields: (f.urlEncodeFields ?? []).map(r => ({ ...r, id: nextId++ })),
    })
    setResponseData(null); setFetchError(null)
  }

  const handleLoadFromCollection = (f: FormState) => { loadForm(f); setCollectionsOpen(false) }
  const handleSetActiveEnv = (id: string) => { setActiveEnvId(id); writeActiveEnv(id); setShowRaw(false) }

  // URL builder
  const toggleUrlBuilder = () => {
    if (urlBuilderMode) {
      setUrlBuilderMode(false)
    } else {
      const f = parseUrlToFields(form.url)
      setUrlProto(f.proto); setUrlHost(f.host); setUrlPort(f.port); setUrlPath(f.path)
      setUrlBuilderMode(true)
    }
  }

  // Bulk run
  const toggleBulkMode = () => {
    if (!bulkMode) { setBulkUrls(form.url || ''); setBulkResults([]) }
    setBulkMode(m => !m)
  }
  const generateAll = () => {
    setBulkResults(parsedUrls.map(url => ({ url, curl: buildCurl(resolveForm({ ...form, url }, activeVars)) })))
  }
  const copyAllCurls = async () => {
    await navigator.clipboard.writeText(bulkResults.map(r => r.curl).join('\n\n'))
    setBulkAllCopied(true); setTimeout(() => setBulkAllCopied(false), 2000)
  }
  const copyBashScript = async () => {
    const n = bulkResults.length
    const parts: string[] = ['#!/bin/bash', '']
    bulkResults.forEach((r, i) => {
      if (i > 0) parts.push('')
      const isLast = i === n - 1
      parts.push(`echo "=== [${i + 1}/${n}] ${r.url} ===" && \\`)
      const curlLines = r.curl.split('\n')
      if (!isLast) curlLines[curlLines.length - 1] += ' && \\'
      parts.push(...curlLines)
    })
    await navigator.clipboard.writeText(parts.join('\n') + '\n')
    setBulkBashCopied(true); setTimeout(() => setBulkBashCopied(false), 2000)
  }

  // Shared class strings
  const selectCls = "w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-slate-200 focus:outline-none focus:border-violet-500 transition-colors appearance-none cursor-pointer"
  const inputCls  = "w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors"
  const addBtnCls = "text-xs px-3 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-slate-400 dark:text-slate-500 hover:border-violet-500 hover:text-violet-500 transition-all"
  const hdrBtnCls = "flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300 transition-all bg-white dark:bg-slate-800/50"
  // Returns orange border override when the text has unresolved {{VAR}} tokens
  const warnCls = (text: string) => hasUnresolved(text, activeVars) ? '!border-orange-400 dark:!border-orange-500' : ''

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#0b0d14] text-slate-900 dark:text-slate-200 transition-colors">
      {pasteOpen   && <PasteModal onApply={applyParsed} onClose={() => setPasteOpen(false)} />}
      {envPanelOpen && (
        <EnvPanel
          environments={environments}
          activeEnvId={activeEnvId}
          onSetActive={handleSetActiveEnv}
          onChange={handleEnvsChange}
          onClose={() => setEnvPanelOpen(false)}
        />
      )}
      {historyOpen && (
        <HistoryDrawer
          entries={history}
          presets={presets}
          onRestore={restoreHistory}
          onClear={clearHistory}
          onClose={() => setHistoryOpen(false)}
          onCompare={(a, b) => { setDiffItems([a, b]); setHistoryOpen(false) }}
        />
      )}
      {diffItems && <DiffModal a={diffItems[0]} b={diffItems[1]} onClose={() => setDiffItems(null)} />}
      {searchOpen && (
        <SearchModal
          history={history}
          presets={presets}
          collections={collections}
          onLoad={f => { loadForm(f); setSearchOpen(false) }}
          onClose={() => setSearchOpen(false)}
        />
      )}
      {collectionsOpen && (
        <CollectionsSidebar
          collections={collections}
          onChange={handleCollectionsChange}
          onLoad={handleLoadFromCollection}
          onClose={() => setCollectionsOpen(false)}
        />
      )}
      {b64Modal && (
        <Base64Modal
          mode={b64Modal.mode}
          initialPlain={b64Modal.initialPlain}
          initialB64={b64Modal.initialB64}
          onUseAsBearerToken={token => { set('authType', 'bearer'); set('bearerToken', token) }}
          onUseAsBasicAuth={(user, pass) => { set('authType', 'basic'); set('basicUser', user); set('basicPass', pass) }}
          onClose={() => setB64Modal(null)}
        />
      )}
      {debugOpen && (
        <DebugPanel
          onLoad={f => { loadForm(f); setDebugOpen(false) }}
          onClose={() => setDebugOpen(false)}
        />
      )}
      {saveToCollOpen && (
        <SaveToCollectionModal
          form={resolvedForm}
          collections={collections}
          onSave={cols => { handleCollectionsChange(cols) }}
          onClose={() => setSaveToCollOpen(false)}
        />
      )}

      {/* ── Header ── */}
      <header className="border-b border-slate-200 dark:border-slate-800 px-4 md:px-6 py-3.5 flex flex-wrap items-center gap-2 shrink-0">
        <div className="w-8 h-8 rounded-lg bg-violet-600 flex items-center justify-center shadow-lg shadow-violet-500/20 shrink-0">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M2 4.5h12M2 8h7M2 11.5h4" stroke="white" strokeWidth="1.6" strokeLinecap="round"/></svg>
        </div>
        <div className="flex-1 min-w-0">
          <span className="text-base font-bold text-slate-900 dark:text-white tracking-tight">CurlCraft</span>
          <span className="text-slate-400 text-sm ml-2 hidden sm:inline">visual curl builder</span>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Utilities dropdown */}
          <div className="relative group">
            <button className={hdrBtnCls}>
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                <path d="M5 1.5A3.5 3.5 0 118.5 5H10a1 1 0 010 2H8.5A3.5 3.5 0 015 10.5v1a.5.5 0 01-1 0v-1A3.5 3.5 0 01.5 7H1a1 1 0 110-2h-.5A3.5 3.5 0 014 1.5v-1a.5.5 0 011 0v1z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
                <circle cx="6" cy="6" r="1.2" fill="currentColor"/>
              </svg>
              <span className="hidden sm:inline">Utilities</span>
              <svg width="8" height="8" viewBox="0 0 8 8" fill="none" className="text-slate-400">
                <path d="M1 2.5l3 3 3-3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </button>
            <div className="absolute left-0 top-full mt-1 w-44 bg-white dark:bg-[#0f1219] border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden z-40 hidden group-hover:block">
              <div className="px-3 py-2 text-[10px] font-semibold text-slate-400 uppercase tracking-widest border-b border-slate-100 dark:border-slate-800">Tools</div>
              <button
                onClick={() => setB64Modal({ mode: 'general' })}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors text-left">
                <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="text-violet-500 shrink-0">
                  <path d="M3 2.5h4a2 2 0 010 4H3v-4zM3 6.5h4.5a2.5 2.5 0 010 5H3v-5z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
                </svg>
                Base64 Encode / Decode
              </button>
            </div>
          </div>

          {/* Search */}
          <button onClick={() => setSearchOpen(true)} className={hdrBtnCls} title="Search (⌘K)">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <circle cx="5.5" cy="5.5" r="3.5" stroke="currentColor" strokeWidth="1.2"/>
              <path d="M8.5 8.5l2 2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
            </svg>
            <span className="hidden sm:inline">Search</span>
            <kbd className="hidden lg:block text-[9px] font-mono text-slate-400 dark:text-slate-600 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-1 py-0.5 leading-none">⌘K</kbd>
          </button>

          <button onClick={() => setPasteOpen(true)} className={hdrBtnCls}>
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><rect x="1" y="3" width="7" height="8.5" rx="1" stroke="currentColor" strokeWidth="1.2"/><path d="M3.5 3V2a1 1 0 011-1h3a1 1 0 011 1v1" stroke="currentColor" strokeWidth="1.2"/><path d="M9.5 4.5H11v6H4.5V9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>
            <span className="hidden sm:inline">Paste curl</span>
          </button>

          <button onClick={reset} className={hdrBtnCls + " hover:border-red-400 hover:text-red-500 dark:hover:text-red-400"}>
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2 6a4 4 0 104 -4H4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/><path d="M2 2v4h4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/></svg>
            <span className="hidden sm:inline">Reset</span>
          </button>

          {presets.length > 0 && (
            <div className="relative">
              <select value={selectedPreset} onChange={e => loadPreset(e.target.value)}
                className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg pl-3 pr-7 py-1.5 text-xs text-slate-600 dark:text-slate-300 focus:outline-none focus:border-violet-500 transition-colors appearance-none cursor-pointer">
                <option value="">Load preset…</option>
                {presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <svg className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-slate-400" width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M1.5 3.5l3.5 3 3.5-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>
            </div>
          )}
          {presets.length > 0 && (
            <div className="relative group">
              <button className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <svg width="13" height="13" viewBox="0 0 13 13" fill="none"><circle cx="2" cy="6.5" r="1" fill="currentColor"/><circle cx="6.5" cy="6.5" r="1" fill="currentColor"/><circle cx="11" cy="6.5" r="1" fill="currentColor"/></svg>
              </button>
              <div className="absolute right-0 top-full mt-1 w-52 bg-white dark:bg-[#0f1219] border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden z-40 hidden group-hover:block">
                <div className="px-3 py-2 text-[10px] font-semibold text-slate-400 uppercase tracking-widest border-b border-slate-100 dark:border-slate-800">Manage presets</div>
                {presets.map(p => (
                  <div key={p.id} className="flex items-center px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 group/item">
                    <span className="flex-1 text-xs text-slate-700 dark:text-slate-300 truncate">{p.name}</span>
                    <button onClick={e => deletePreset(p.id, e)} className="text-slate-300 dark:text-slate-600 hover:text-red-500 transition-colors ml-2 opacity-0 group-hover/item:opacity-100">
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <button onClick={savePreset} className={hdrBtnCls}>
            <svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M5.5 1v9M1 5.5h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
            <span className="hidden sm:inline">Save preset</span>
          </button>

          <button onClick={share}
            className={`${hdrBtnCls} ${shared ? '!border-emerald-400 !text-emerald-600 dark:!text-emerald-400' : ''}`}>
            {shared ? (
              <><svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M1.5 5.5l3 3 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg><span className="hidden sm:inline">Link copied!</span></>
            ) : (
              <><svg width="12" height="12" viewBox="0 0 12 12" fill="none"><circle cx="9.5" cy="2.5" r="1.5" stroke="currentColor" strokeWidth="1.2"/><circle cx="9.5" cy="9.5" r="1.5" stroke="currentColor" strokeWidth="1.2"/><circle cx="2.5" cy="6" r="1.5" stroke="currentColor" strokeWidth="1.2"/><path d="M3.9 6.7l4.3 2.1M8.2 3.3L3.9 5.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg><span className="hidden sm:inline">Share</span></>
            )}
          </button>

          {/* Collections */}
          <button onClick={() => setCollectionsOpen(true)}
            className={`${hdrBtnCls} ${collections.length > 0 ? '!border-amber-400 !text-amber-600 dark:!text-amber-400' : ''}`}
            title="Collections">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M1 3a1 1 0 011-1h2.59a1 1 0 01.7.29l.83.83A1 1 0 006.83 3.4H10a1 1 0 011 1V9a1 1 0 01-1 1H2a1 1 0 01-1-1V3z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
            </svg>
            <span className="hidden sm:inline">Collections</span>
            {collections.length > 0 && (
              <span className="text-[10px] font-bold">{collections.reduce((s, c) => s + c.requests.length, 0) || ''}</span>
            )}
          </button>

          {/* Webhook Test */}
          <button
            onClick={() => setWebhookMode(w => !w)}
            className={`${hdrBtnCls} ${webhookMode ? '!border-emerald-400 !text-emerald-600 dark:!text-emerald-400 !bg-emerald-50 dark:!bg-emerald-900/20' : ''}`}
            title="Webhook Test — fire requests and watch payloads arrive live">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M6 1a5 5 0 100 10A5 5 0 006 1z" stroke="currentColor" strokeWidth="1.2"/>
              <path d="M6 4v4M4 6h4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
            </svg>
            <span className="hidden sm:inline">Webhook</span>
            {webhookMode && (
              <span className="relative flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"/>
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500"/>
              </span>
            )}
          </button>

          {/* Debug */}
          <button onClick={() => setDebugOpen(true)} className={hdrBtnCls} title="Debug curl errors">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M6 1L11 10H1L6 1z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
              <path d="M6 5v2.5M6 9v.3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
            </svg>
            <span className="hidden sm:inline">Debug</span>
          </button>

          <button onClick={() => setHistoryOpen(true)}
            className={`${hdrBtnCls} relative`}>
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.2"/><path d="M6 3.5V6l2 1.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>
            <span className="hidden sm:inline">History</span>
            {history.length > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-violet-600 text-white text-[9px] flex items-center justify-center font-bold leading-none">{history.length}</span>
            )}
          </button>

          {/* Environments */}
          <button onClick={() => setEnvPanelOpen(true)}
            className={`${hdrBtnCls} ${activeEnvId ? '!border-violet-400 !text-violet-600 dark:!text-violet-300' : ''}`}
            title="Manage environments">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <rect x="1" y="2.5" width="10" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.2"/>
              <path d="M1 5h10" stroke="currentColor" strokeWidth="1.2"/>
              <path d="M3.5 7.5h2M7.5 7.5h1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
            </svg>
            <span className="hidden sm:inline">Environments</span>
            {activeEnv && (
              <span className="flex items-center gap-1 text-[10px] font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-violet-500 shrink-0" />
                <span className="hidden md:inline truncate max-w-[80px]">{activeEnv.name}</span>
              </span>
            )}
          </button>

          {/* Active env quick-selector (shown only when envs exist) */}
          {environments.length > 0 && (
            <div className="relative">
              <select
                value={activeEnvId}
                onChange={e => handleSetActiveEnv(e.target.value)}
                className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg pl-3 pr-7 py-1.5 text-xs text-slate-600 dark:text-slate-300 focus:outline-none focus:border-violet-500 transition-colors appearance-none cursor-pointer">
                <option value="">No environment</option>
                {environments.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
              <svg className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-slate-400" width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M1.5 3.5l3.5 3 3.5-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>
            </div>
          )}

          {/* Bulk Run toggle */}
          <button onClick={toggleBulkMode}
            className={`${hdrBtnCls} ${bulkMode ? '!border-violet-500 !text-violet-600 dark:!text-violet-300 !bg-violet-50 dark:!bg-violet-900/20' : ''}`}
            title="Toggle Bulk Run mode">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M1 2.5h4M1 6h10M1 9.5h4M7 9.5h4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
            </svg>
            <span className="hidden sm:inline">Bulk Run</span>
            {bulkMode && <span className="w-1.5 h-1.5 rounded-full bg-violet-500 shrink-0" />}
          </button>

          {/* Dark / light toggle */}
          <button onClick={toggleDark}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300 transition-all bg-white dark:bg-slate-800/50"
            title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}>
            {isDark ? (
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="3" stroke="currentColor" strokeWidth="1.3"/><path d="M7 1v1.5M7 11.5V13M1 7h1.5M11.5 7H13M2.93 2.93l1.06 1.06M9.01 9.01l1.06 1.06M11.07 2.93l-1.06 1.06M4.99 9.01l-1.06 1.06" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M12 7.5A5.5 5.5 0 016.5 2a5.5 5.5 0 100 11A5.5 5.5 0 0012 7.5z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/></svg>
            )}
          </button>
        </div>
      </header>

      {/* ── Body: responsive flex ── */}
      <div className="flex flex-col lg:flex-row flex-1 overflow-hidden">

        {/* ── Left panel ── */}
        <div className="w-full lg:w-[480px] lg:shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 overflow-y-auto p-4 space-y-3">

          <Section title={bulkMode ? 'Bulk Request' : 'Request'} action={
            !bulkMode && (
              <button
                onClick={() => setSaveToCollOpen(true)}
                title="Save to collection"
                className="flex items-center gap-1 text-[10px] px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-400 hover:border-amber-400 hover:text-amber-600 dark:hover:text-amber-400 transition-all">
                <svg width="9" height="9" viewBox="0 0 9 9" fill="none">
                  <path d="M1 3a1 1 0 011-1h1.59a1 1 0 01.7.29l.83.83A1 1 0 005.83 3.4H7a1 1 0 011 1V7a1 1 0 01-1 1H2a1 1 0 01-1-1V3z" stroke="currentColor" strokeWidth="1" strokeLinejoin="round"/>
                </svg>
                Save
              </button>
            )
          }>
            {bulkMode ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <select className={`w-32 shrink-0 ${selectCls} ${METHOD_COLORS[form.method]} font-semibold`}
                    value={form.method} onChange={e => set('method', e.target.value as HttpMethod)}>
                    {(['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'] as HttpMethod[]).map(m => (
                      <option key={m} className="text-slate-900 dark:text-slate-200 font-normal">{m}</option>
                    ))}
                  </select>
                  <div className="flex-1 text-xs text-slate-400 dark:text-slate-500 flex items-center">
                    applied to all URLs
                  </div>
                </div>
                <textarea
                  className={`${inputCls} font-mono text-sm resize-none h-36 leading-relaxed`}
                  placeholder={"https://api.example.com/v1/users\nhttps://api.example.com/v1/posts\nhttps://api.example.com/v1/comments"}
                  value={bulkUrls}
                  onChange={e => { setBulkUrls(e.target.value); setBulkResults([]) }}
                  spellCheck={false}
                />
                <div className="flex items-center justify-between">
                  <span className={`text-xs font-medium ${parsedUrls.length >= 50 ? 'text-amber-500' : 'text-slate-400'}`}>
                    {parsedUrls.length}/50 URLs{parsedUrls.length >= 50 ? ' · capped' : ''}
                  </span>
                  <span className="text-xs text-slate-400">One URL per line</span>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <select
                    style={{ width: '8rem', flexShrink: 0 }}
                    className={`${selectCls} ${METHOD_COLORS[form.method]} font-semibold`}
                    value={form.method} onChange={e => set('method', e.target.value as HttpMethod)}>
                    {(['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'] as HttpMethod[]).map(m => (
                      <option key={m} className="text-slate-900 dark:text-slate-200 font-normal">{m}</option>
                    ))}
                  </select>

                  {/* URL input / preview — toggle button is inset on the right */}
                  <div className="relative flex-1 min-w-0">
                    {urlBuilderMode ? (
                      <div
                        className="w-full font-mono text-xs px-3 pr-9 py-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden cursor-default h-[38px] flex items-center"
                        title={urlPreview}>
                        {urlPreview
                          ? <span className="block truncate text-slate-600 dark:text-slate-300">{urlPreview}</span>
                          : <span className="text-slate-300 dark:text-slate-600">protocol://host/path</span>
                        }
                      </div>
                    ) : (
                      <input
                        className={`${inputCls} w-full pr-9 ${urlError ? 'border-red-500 dark:border-red-500 ring-2 ring-red-500/20' : warnCls(form.url)}`}
                        placeholder="https://api.example.com/v1/resource"
                        value={form.url}
                        onChange={e => { set('url', e.target.value); if (urlError) setUrlError(false) }}
                      />
                    )}
                    {/* URL Builder toggle — always visible, inset in the input */}
                    <button
                      onClick={toggleUrlBuilder}
                      title={urlBuilderMode ? 'Close URL builder' : 'Open URL builder'}
                      className={`absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded transition-all ${
                        urlBuilderMode
                          ? 'text-violet-600 dark:text-violet-400'
                          : 'text-slate-400 hover:text-violet-600 dark:hover:text-violet-300'
                      }`}>
                      <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                        <rect x="1" y="1" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.2"/>
                        <rect x="7" y="1" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.2"/>
                        <rect x="1" y="7" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.2"/>
                        <path d="M7 9.5h5M9.5 7v5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
                      </svg>
                    </button>
                  </div>
                </div>

                {/* Structured URL fields */}
                {urlBuilderMode && (
                  <div ref={urlBuilderRef} className="rounded-lg border border-violet-200 dark:border-violet-800/50 bg-violet-50/40 dark:bg-violet-900/10 p-3 space-y-2">
                    {/* Labels row */}
                    <div className="flex items-center gap-1.5">
                      <span className="w-[72px] shrink-0 text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Protocol</span>
                      <span className="w-3 shrink-0" />
                      <span className="flex-[3] min-w-[120px] text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Host</span>
                      <span className="w-3 shrink-0" />
                      <span className="w-16 shrink-0 text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Port</span>
                      <span className="flex-[2] min-w-[80px] text-[10px] font-semibold text-slate-400 uppercase tracking-wider pl-1.5">Path</span>
                    </div>
                    {/* Inputs row */}
                    <div className="flex items-center gap-1.5">
                      <div className="relative w-[72px] shrink-0">
                        <select
                          value={urlProto}
                          onChange={e => setUrlProto(e.target.value as UrlProto)}
                          className="w-full appearance-none bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-2 pr-5 py-1.5 text-sm text-slate-900 dark:text-slate-200 focus:outline-none focus:border-violet-500 transition-colors cursor-pointer">
                          {URL_PROTOS.map(p => <option key={p}>{p}</option>)}
                        </select>
                        <svg className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-slate-400" width="9" height="9" viewBox="0 0 9 9" fill="none"><path d="M1 3l3.5 3L8 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>
                      </div>
                      <span className="text-xs text-slate-400 dark:text-slate-500 shrink-0 select-none font-mono">://</span>
                      <input
                        className="flex-[3] min-w-[120px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-2.5 py-1.5 text-sm text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors font-mono"
                        placeholder="api.example.com"
                        value={urlHost}
                        onChange={e => setUrlHost(e.target.value)}
                        spellCheck={false}
                        autoFocus
                      />
                      <span className="text-xs text-slate-400 dark:text-slate-500 shrink-0 select-none font-mono">:</span>
                      <input
                        type="number" min="1" max="65535"
                        className="w-16 shrink-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-2 py-1.5 text-sm text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors font-mono"
                        placeholder="443"
                        value={urlPort}
                        onChange={e => setUrlPort(e.target.value)}
                      />
                      <input
                        className="flex-[2] min-w-[80px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-2.5 py-1.5 text-sm text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors font-mono"
                        placeholder="/v1/resource"
                        value={urlPath}
                        onChange={e => setUrlPath(e.target.value)}
                        spellCheck={false}
                      />
                    </div>
                  </div>
                )}

                {urlError && !urlBuilderMode && (
                  <p className="text-xs text-red-500">Please enter a valid URL before copying.</p>
                )}
              </div>
            )}
          </Section>

          <Section title="Query Parameters">
            <KVRows rows={form.queryParams}
              onChange={(id, f, v) => updateKV('queryParams', id, f, v)}
              onRemove={id => removeKV('queryParams', id)}
              keyPlaceholder="param" valuePlaceholder="value" />
            <button className={addBtnCls} onClick={addParam}>+ Add Query Param</button>
          </Section>

          <Section title="Headers">
            <HeaderKVRows rows={form.headers}
              onChange={(id, f, v) => updateKV('headers', id, f, v)}
              onRemove={id => removeKV('headers', id)} />
            <button className={addBtnCls} onClick={addHeader}>+ Add Header</button>
          </Section>

          <Section title="Authentication">
            <div><Label>Type</Label>
              <select className={selectCls} value={form.authType} onChange={e => set('authType', e.target.value as AuthType)}>
                <option value="none">None</option>
                <option value="bearer">Bearer Token</option>
                <option value="basic">Basic Auth</option>
                <option value="apikey">API Key</option>
              </select>
            </div>
            {form.authType === 'bearer' && (
              <>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <Label>Token</Label>
                    <button
                      onClick={() => setB64Modal({ mode: 'bearer', initialB64: form.bearerToken })}
                      title="Open Base64 tool"
                      className="flex items-center gap-1 text-[10px] text-slate-400 dark:text-slate-600 hover:text-violet-600 dark:hover:text-violet-400 transition-colors">
                      <svg width="10" height="10" viewBox="0 0 13 13" fill="none">
                        <path d="M3 2.5h4a2 2 0 010 4H3v-4zM3 6.5h4.5a2.5 2.5 0 010 5H3v-5z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/>
                      </svg>
                      B64
                    </button>
                  </div>
                  <input className={`${inputCls} ${warnCls(form.bearerToken)}`} placeholder="eyJhbGci..." value={form.bearerToken} onChange={e => set('bearerToken', e.target.value)} />
                </div>
                {isJwtLike(form.bearerToken) && <JwtInspector token={form.bearerToken} />}
              </>
            )}
            {form.authType === 'basic' && (
              <div className="space-y-2">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <Label>Username</Label>
                    <button
                      onClick={() => setB64Modal({ mode: 'basic', initialPlain: form.basicUser && form.basicPass ? `${form.basicUser}:${form.basicPass}` : form.basicUser ? `${form.basicUser}:` : '' })}
                      title="Open Base64 tool"
                      className="flex items-center gap-1 text-[10px] text-slate-400 dark:text-slate-600 hover:text-violet-600 dark:hover:text-violet-400 transition-colors">
                      <svg width="10" height="10" viewBox="0 0 13 13" fill="none">
                        <path d="M3 2.5h4a2 2 0 010 4H3v-4zM3 6.5h4.5a2.5 2.5 0 010 5H3v-5z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/>
                      </svg>
                      B64
                    </button>
                  </div>
                  <input className={`${inputCls} ${warnCls(form.basicUser)}`} placeholder="username" value={form.basicUser} onChange={e => set('basicUser', e.target.value)} />
                </div>
                <div><Label>Password</Label>
                  <input className={`${inputCls} ${warnCls(form.basicPass)}`} type="password" placeholder="••••••••" value={form.basicPass} onChange={e => set('basicPass', e.target.value)} /></div>
              </div>
            )}
            {form.authType === 'apikey' && (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <div className="flex-1"><Label>Key Name</Label>
                    <input className={`${inputCls} ${warnCls(form.apiKeyName)}`} placeholder="X-API-Key" value={form.apiKeyName} onChange={e => set('apiKeyName', e.target.value)} /></div>
                  <div className="flex-1"><Label>Value</Label>
                    <input className={`${inputCls} ${warnCls(form.apiKeyValue)}`} placeholder="your-key" value={form.apiKeyValue} onChange={e => set('apiKeyValue', e.target.value)} /></div>
                </div>
                <div><Label>Add to</Label>
                  <select className={selectCls} value={form.apiKeyLocation} onChange={e => set('apiKeyLocation', e.target.value as ApiKeyLocation)}>
                    <option value="header">Header</option>
                    <option value="query">Query Parameter</option>
                  </select></div>
              </div>
            )}
          </Section>

          {hasBody && (
            <Section title="Request Body">
              <div><Label>Content Type</Label>
                <select className={selectCls} value={form.contentType} onChange={e => set('contentType', e.target.value as ContentType)}>
                  <option value="application/json">application/json</option>
                  <option value="application/x-www-form-urlencoded">application/x-www-form-urlencoded</option>
                  <option value="multipart/form-data">multipart/form-data</option>
                  <option value="text/plain">text/plain</option>
                </select></div>

              {/* Multipart structured builder */}
              {form.contentType === 'multipart/form-data' && (
                <div>
                  <Label>Fields</Label>
                  <MultipartBuilder
                    fields={form.multipartFields ?? []}
                    onChange={fields => set('multipartFields', fields)}
                    nextId={() => nextId++}
                  />
                </div>
              )}

              {/* URL-encoded structured builder */}
              {form.contentType === 'application/x-www-form-urlencoded' && (
                <div>
                  <Label>Fields</Label>
                  <UrlEncodeBuilder
                    fields={form.urlEncodeFields ?? []}
                    onChange={fields => set('urlEncodeFields', fields)}
                    nextId={() => nextId++}
                  />
                </div>
              )}

              {/* Raw body textarea (JSON / text/plain) */}
              {(form.contentType === 'application/json' || form.contentType === 'text/plain') && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Body</span>
                      {form.contentType === 'application/json' && form.body.trim() && (
                        jsonError
                          ? <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="text-red-500 shrink-0"><circle cx="6.5" cy="6.5" r="5.5" stroke="currentColor" strokeWidth="1.2"/><path d="M4.5 4.5l4 4M8.5 4.5l-4 4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>
                          : <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="text-emerald-500 shrink-0"><circle cx="6.5" cy="6.5" r="5.5" stroke="currentColor" strokeWidth="1.2"/><path d="M4 6.5l2 2 3.5-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>
                      )}
                    </div>
                    {form.contentType === 'application/json' && (
                      <div className="flex items-center gap-1">
                        <button
                          onClick={formatJson}
                          disabled={!form.body.trim() || !!jsonError}
                          className="text-[10px] px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300 transition-all disabled:opacity-30 disabled:cursor-not-allowed font-medium">
                          Format
                        </button>
                        <button
                          onClick={minifyJson}
                          disabled={!form.body.trim() || !!jsonError}
                          className="text-[10px] px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300 transition-all disabled:opacity-30 disabled:cursor-not-allowed font-medium">
                          Minify
                        </button>
                      </div>
                    )}
                  </div>
                  <textarea
                    className={`${inputCls} font-mono resize-y min-h-[120px] leading-relaxed ${
                      form.contentType === 'application/json' && form.body.trim()
                        ? jsonError
                          ? '!border-red-400 dark:!border-red-500 ring-1 ring-red-400/30'
                          : '!border-emerald-400 dark:!border-emerald-600'
                        : warnCls(form.body)
                    }`}
                    placeholder={form.contentType === 'application/json' ? '{\n  "key": "value"\n}' : ''}
                    value={form.body}
                    onChange={e => set('body', e.target.value)}
                    spellCheck={false}
                  />
                  {form.contentType === 'application/json' && jsonError && (
                    <p className="mt-1 text-xs text-red-500 dark:text-red-400 font-mono leading-snug">
                      {jsonError}
                    </p>
                  )}
                </div>
              )}
            </Section>
          )}

          {/* Options collapsible */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900/40">
            <button className="w-full flex items-center justify-between px-4 py-3 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-widest hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
              onClick={() => setOptionsOpen(o => !o)}>
              <span>Options</span>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none"
                className={`transition-transform duration-200 ${optionsOpen ? 'rotate-180' : ''}`}>
                <path d="M2.5 5l4.5 4 4.5-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </button>
            {optionsOpen && (
              <div className="border-t border-slate-200 dark:border-slate-800 p-4 space-y-4">
                <div className="grid grid-cols-2 gap-2">
                  {([
                    ['followRedirects', 'Follow redirects (-L)'],
                    ['verbose', 'Verbose (-v)'],
                    ['silent', 'Silent (-s)'],
                    ['insecure', 'Insecure / skip SSL (-k)'],
                    ['compressed', 'Compressed (--compressed)'],
                    ['includeHeaders', 'Include response headers (-i)'],
                  ] as [keyof Options, string][]).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2 cursor-pointer group">
                      <div className={`w-8 h-4 rounded-full transition-colors relative shrink-0 ${form.options[key] ? 'bg-violet-600' : 'bg-slate-200 dark:bg-slate-700'}`}
                        onClick={() => setOpt(key, !form.options[key] as Options[typeof key])}>
                        <div className={`absolute top-0.5 w-3 h-3 rounded-full bg-white shadow transition-transform ${form.options[key] ? 'translate-x-4' : 'translate-x-0.5'}`} />
                      </div>
                      <span className="text-xs text-slate-500 group-hover:text-slate-700 dark:group-hover:text-slate-300 transition-colors leading-tight">{label}</span>
                    </label>
                  ))}
                </div>
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <div className="flex-1"><Label>Timeout (s)</Label>
                      <input type="number" min="0" className={inputCls} placeholder="e.g. 30"
                        value={form.options.timeout} onChange={e => setOpt('timeout', e.target.value)} /></div>
                    <div className="flex-1"><Label>Max redirects</Label>
                      <input type="number" min="0" className={inputCls} placeholder="e.g. 10"
                        value={form.options.maxRedirs} onChange={e => setOpt('maxRedirs', e.target.value)} /></div>
                  </div>
                  <div><Label>Output file (-o)</Label>
                    <input className={inputCls} placeholder="output.json"
                      value={form.options.outputFile} onChange={e => setOpt('outputFile', e.target.value)} /></div>
                  <div><Label>User agent</Label>
                    <input className={inputCls} placeholder="MyApp/1.0"
                      value={form.options.userAgent} onChange={e => setOpt('userAgent', e.target.value)} /></div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ── Right panel ── */}
        <div className="flex-1 flex flex-col min-h-[300px] lg:min-h-0 overflow-hidden">

        {webhookMode ? (
          /* ── Webhook Test panel ── */
          <WebhookPanel onSetUrl={url => { set('url', url); set('method', 'POST') }} />
        ) : bulkMode ? (
          /* ── Bulk results panel ── */
          <>
            {/* Bulk header */}
            <div className="flex items-center justify-between px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0 gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-400 uppercase tracking-widest">Bulk Results</span>
                {bulkResults.length > 0 && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300 font-medium">
                    {bulkResults.length} generated
                  </span>
                )}
                {bulkResults.length === 0 && parsedUrls.length > 0 && (
                  <span className="text-xs text-slate-400">{parsedUrls.length} URL{parsedUrls.length !== 1 ? 's' : ''} ready</span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {/* Copy as Bash Script */}
                <button
                  onClick={copyBashScript}
                  disabled={bulkResults.length === 0}
                  className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg font-medium transition-all border ${
                    bulkBashCopied
                      ? 'bg-emerald-50 dark:bg-emerald-600/20 text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-600/30'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300 disabled:opacity-40 disabled:cursor-not-allowed'
                  }`}>
                  {bulkBashCopied
                    ? <><svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M1.5 5.5l3 3 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>Copied!</>
                    : <><svg width="11" height="11" viewBox="0 0 11 11" fill="none"><rect x="0.5" y="0.5" width="10" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.1"/><path d="M3 3.5h5M3 5.5h3" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/></svg>Bash Script</>
                  }
                </button>
                {/* Copy All */}
                <button
                  onClick={copyAllCurls}
                  disabled={bulkResults.length === 0}
                  className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg font-medium transition-all border ${
                    bulkAllCopied
                      ? 'bg-emerald-50 dark:bg-emerald-600/20 text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-600/30'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300 disabled:opacity-40 disabled:cursor-not-allowed'
                  }`}>
                  {bulkAllCopied
                    ? <><svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M1.5 5.5l3 3 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>Copied!</>
                    : <><svg width="11" height="11" viewBox="0 0 11 11" fill="none"><rect x="3.5" y="0.5" width="7" height="7.5" rx="1" stroke="currentColor" strokeWidth="1.2"/><path d="M0.5 3.5v7h7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>Copy All</>
                  }
                </button>
                {/* Generate All */}
                <button
                  onClick={generateAll}
                  disabled={parsedUrls.length === 0}
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg font-medium transition-all bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-40 disabled:cursor-not-allowed">
                  <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
                    <path d="M2 2l7 3.5L2 9V2z" fill="currentColor"/>
                  </svg>
                  {bulkResults.length > 0 ? 'Regenerate' : 'Generate All'}
                </button>
              </div>
            </div>

            {/* Bulk results body */}
            <div className="flex-1 overflow-auto p-5">
              {highlightedBulkResults.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-400 dark:text-slate-600">
                  {parsedUrls.length === 0 ? (
                    <>
                      <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
                        <rect x="4" y="8" width="22" height="5" rx="2" stroke="currentColor" strokeWidth="1.5"/>
                        <rect x="4" y="17.5" width="32" height="5" rx="2" stroke="currentColor" strokeWidth="1.5"/>
                        <rect x="4" y="27" width="22" height="5" rx="2" stroke="currentColor" strokeWidth="1.5"/>
                      </svg>
                      <div className="text-center">
                        <div className="text-sm font-medium mb-1">Paste URLs in the left panel</div>
                        <div className="text-xs">One URL per line · up to 50</div>
                      </div>
                    </>
                  ) : (
                    <>
                      <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
                        <circle cx="20" cy="20" r="14" stroke="currentColor" strokeWidth="1.5"/>
                        <path d="M14 20l10 0M20 14l6 6-6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                      <div className="text-center">
                        <div className="text-sm font-medium mb-1">{parsedUrls.length} URL{parsedUrls.length !== 1 ? 's' : ''} ready</div>
                        <div className="text-xs mb-3">Click Generate All to build commands</div>
                      </div>
                      <button onClick={generateAll}
                        className="flex items-center gap-2 text-sm px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-medium transition-colors">
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2.5 2l7 4-7 4V2z" fill="currentColor"/></svg>
                        Generate All
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-5">
                  {highlightedBulkResults.map(({ url, html }, i) => (
                    <div key={i}>
                      <div className="flex items-center gap-2 mb-2">
                        <span className="text-[10px] font-bold text-slate-400 dark:text-slate-600 shrink-0">[{i + 1}/{bulkResults.length}]</span>
                        <span className="text-xs font-mono text-slate-600 dark:text-slate-400 truncate">{url}</span>
                      </div>
                      <pre
                        className="text-sm font-mono leading-relaxed whitespace-pre-wrap break-all p-4 bg-[#f6f8fa] dark:bg-[#0d1117] text-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-xl"
                        dangerouslySetInnerHTML={{ __html: html }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Bulk footer */}
            <div className="border-t border-slate-200 dark:border-slate-800 px-5 py-2.5 text-xs text-slate-400 dark:text-slate-600 shrink-0">
              {bulkResults.length > 0
                ? `${bulkResults.length} command${bulkResults.length !== 1 ? 's' : ''} · method, headers, auth, body & options shared across all URLs`
                : 'Method, headers, auth, body, and options are shared across all URLs · capped at 50'
              }
            </div>
          </>
        ) : (
          /* ── Normal curl / code export panel ── */
          <>
          {/* Tab bar + method badge + copy button */}
          <div className="flex items-center justify-between px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0 gap-3">
            {/* Tabs */}
            <div className="flex items-center gap-1">
              {(['curl', 'code'] as const).map(tab => (
                <button key={tab} onClick={() => { setRightTab(tab); setCopied(false) }}
                  className={`text-xs px-3 py-1.5 rounded-lg font-medium transition-all ${
                    rightTab === tab
                      ? 'bg-violet-600 text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}>
                  {tab === 'curl' ? 'curl' : 'Code Export'}
                </button>
              ))}
              <span className={`ml-1 text-xs font-bold px-1.5 py-0.5 rounded ${METHOD_COLORS[form.method]} ${METHOD_BG[form.method]}`}>{form.method}</span>
              {/* Raw/Resolved toggle — only shown when an env is active */}
              {activeEnvId && rightTab === 'curl' && (
                <button
                  onClick={() => setShowRaw(r => !r)}
                  className={`ml-1 text-[10px] px-2 py-1 rounded-md border font-medium transition-all ${
                    showRaw
                      ? 'border-amber-400 text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20'
                      : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-slate-400'
                  }`}
                  title={showRaw ? 'Show resolved values' : 'Show raw {{VAR}} syntax'}>
                  {showRaw ? 'raw' : 'resolved'}
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Send & Preview button (curl tab only) */}
              {rightTab === 'curl' && (
                <button
                  onClick={sendRequest}
                  disabled={isFetching || !resolvedForm.url.trim()}
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg font-medium transition-all border bg-violet-600 hover:bg-violet-500 text-white border-violet-600 hover:border-violet-500 disabled:opacity-40 disabled:cursor-not-allowed">
                  {isFetching ? (
                    <><svg className="animate-spin" width="11" height="11" viewBox="0 0 11 11" fill="none"><circle cx="5.5" cy="5.5" r="4" stroke="currentColor" strokeWidth="1.5" strokeDasharray="6 6" strokeLinecap="round"/></svg>Sending…</>
                  ) : (
                    <><svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M1.5 5.5h8M6.5 2l3.5 3.5L6.5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>Send</>
                  )}
                </button>
              )}
              {/* Copy button */}
              <button onClick={copy}
                className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg font-medium transition-all border ${
                  copied   ? 'bg-emerald-50 dark:bg-emerald-600/20 text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-600/30'
                  : urlError ? 'bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 border-red-300 dark:border-red-600/30'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300'
                }`}>
                {copied
                  ? <><svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M1.5 5.5l3 3 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>Copied!</>
                  : urlError
                  ? <><svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M5.5 1L10 10H1L5.5 1z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/><path d="M5.5 4.5v2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>Invalid URL</>
                  : <><svg width="11" height="11" viewBox="0 0 11 11" fill="none"><rect x="3.5" y="0.5" width="7" height="7.5" rx="1" stroke="currentColor" strokeWidth="1.2"/><path d="M0.5 3.5v7h7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>Copy</>
                }
              </button>
            </div>
          </div>

          {/* Language selector (code tab only) */}
          {rightTab === 'code' && (
            <div className="flex items-center gap-1.5 px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0 flex-wrap">
              {LANGUAGES.map(lang => (
                <button key={lang.id} onClick={() => setExportLang(lang.id)}
                  className={`text-xs px-2.5 py-1 rounded-md font-medium transition-all border ${
                    exportLang === lang.id
                      ? 'bg-slate-800 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-800 dark:border-slate-100'
                      : 'text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}>
                  {lang.label}
                </button>
              ))}
            </div>
          )}

          {/* Unresolved vars warning */}
          {rightTab === 'curl' && unresolvedVars.length > 0 && (
            <div className="flex items-center gap-2 px-5 py-2 bg-orange-50 dark:bg-orange-900/20 border-b border-orange-200 dark:border-orange-800/40 shrink-0">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="text-orange-500 shrink-0"><path d="M6 1L11 10H1L6 1z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/><path d="M6 4.5v2.5M6 8.5v.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>
              <span className="text-xs text-orange-700 dark:text-orange-400">
                Unresolved: {unresolvedVars.map(v => `{{${v}}}`).join(', ')}
              </span>
            </div>
          )}

          {/* Code content */}
          <div className="flex-1 overflow-auto p-5">
            {rightTab === 'curl' ? (
              <>
                <pre className="text-sm font-mono leading-relaxed whitespace-pre-wrap break-all p-5 bg-[#f6f8fa] dark:bg-[#0d1117] text-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-xl"
                  dangerouslySetInnerHTML={{ __html: highlightedCurl }} />

                {/* CORS / network error */}
                {fetchError === 'cors' && (
                  <div className="mt-4 flex items-start gap-3 p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 rounded-xl">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" className="text-amber-500 shrink-0 mt-0.5"><path d="M8 1.5L14.5 13H1.5L8 1.5z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/><path d="M8 6v3.5M8 11v.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>
                    <div>
                      <div className="text-sm font-semibold text-amber-800 dark:text-amber-300 mb-0.5">CORS blocked</div>
                      <div className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
                        The browser blocked this request due to CORS restrictions (or a network failure). Copy the curl command and run it in your terminal to bypass browser security policies.
                      </div>
                    </div>
                  </div>
                )}
                {fetchError && fetchError !== 'cors' && (
                  <div className="mt-4 flex items-start gap-3 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/40 rounded-xl">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" className="text-red-500 shrink-0 mt-0.5"><circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.3"/><path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>
                    <div>
                      <div className="text-sm font-semibold text-red-700 dark:text-red-400 mb-0.5">Request failed</div>
                      <div className="text-xs text-red-600 dark:text-red-400 font-mono">{fetchError}</div>
                    </div>
                  </div>
                )}

                {/* Response panel */}
                {responseData && (
                  <ResponsePanel
                    data={responseData}
                    onClear={() => { setResponseData(null); setFetchError(null) }}
                  />
                )}
              </>
            ) : (
              <pre className="text-sm font-mono leading-relaxed whitespace-pre-wrap break-words p-5 bg-[#f6f8fa] dark:bg-[#0d1117] text-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-xl min-h-full"
                dangerouslySetInnerHTML={{ __html: highlightedExport }} />
            )}
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 px-5 py-2.5 flex gap-4 text-xs text-slate-400 dark:text-slate-600 shrink-0">
            {rightTab === 'curl' ? (
              <>
                <span>Line continuations (<code className="bg-slate-100 dark:bg-slate-800 text-slate-500 px-1 rounded">\</code>) added automatically</span>
                <span>·</span>
                <span>Query params URL-encoded</span>
              </>
            ) : (
              <span>Code reflects current form state · Updates live as you type</span>
            )}
          </div>
          </>
        )}
        </div>
      </div>
    </div>
  )
}
