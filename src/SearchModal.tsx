import { useState, useEffect, useRef, useMemo } from 'react'
import type { HistoryEntry, Preset, Collection, FormState } from './types'

// ── Types ─────────────────────────────────────────────────────────────────────

type ResultKind = 'history' | 'preset' | 'collection'

interface SearchResult {
  id: string
  kind: ResultKind
  method: string
  url: string
  label: string          // preset/collection name, or URL for history
  sublabel?: string      // URL when label is a name; collection folder for collection items
  matchContext?: string  // "header: X-Api-Key" | "url" | "name" | etc.
  timestamp?: number
  form: FormState
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const METHOD_COLOR: Record<string, string> = {
  GET:     'text-emerald-600 dark:text-emerald-400',
  POST:    'text-blue-600 dark:text-blue-400',
  PUT:     'text-amber-600 dark:text-amber-400',
  PATCH:   'text-orange-600 dark:text-orange-400',
  DELETE:  'text-red-600 dark:text-red-400',
  HEAD:    'text-purple-600 dark:text-purple-400',
  OPTIONS: 'text-cyan-600 dark:text-cyan-400',
}

function formatRelative(ts: number): string {
  const d = Date.now() - ts
  if (d < 60_000)         return 'just now'
  if (d < 3_600_000)      return `${Math.floor(d / 60_000)}m ago`
  if (d < 86_400_000)     return `${Math.floor(d / 3_600_000)}h ago`
  if (d < 7 * 86_400_000) return `${Math.floor(d / 86_400_000)}d ago`
  return new Date(ts).toLocaleDateString()
}

function matchesQuery(text: string, q: string) { return text.toLowerCase().includes(q) }

function buildResults(
  query: string,
  history: HistoryEntry[],
  presets: Preset[],
  collections: Collection[],
): SearchResult[] {
  const q = query.trim().toLowerCase()

  if (!q) {
    // Recent 8 history entries as default suggestions
    return history.slice(0, 8).map(h => ({
      id: h.id,
      kind: 'history' as ResultKind,
      method: h.form.method,
      url: h.form.url,
      label: h.form.url,
      timestamp: h.timestamp,
      form: h.form,
    }))
  }

  const results: SearchResult[] = []

  // History — match URL or method
  for (const h of history) {
    const urlHit    = matchesQuery(h.form.url, q)
    const methodHit = matchesQuery(h.form.method, q)
    if (urlHit || methodHit) {
      results.push({
        id: h.id, kind: 'history',
        method: h.form.method, url: h.form.url,
        label: h.form.url,
        matchContext: methodHit && !urlHit ? 'method' : undefined,
        timestamp: h.timestamp,
        form: h.form,
      })
    }
  }

  // Presets — match name or URL
  for (const p of presets) {
    const nameHit = matchesQuery(p.name, q)
    const urlHit  = matchesQuery(p.form.url, q)
    if (nameHit || urlHit) {
      results.push({
        id: p.id, kind: 'preset',
        method: p.form.method, url: p.form.url,
        label: p.name,
        sublabel: p.form.url,
        matchContext: urlHit && !nameHit ? 'url' : undefined,
        form: p.form,
      })
    }
  }

  // Collections — match request name, URL, or header key/value
  for (const col of collections) {
    for (const req of col.requests) {
      const nameHit   = matchesQuery(req.name, q)
      const urlHit    = matchesQuery(req.form.url, q)
      const headerHit = req.form.headers.find(
        h => matchesQuery(h.key, q) || matchesQuery(h.value, q)
      )
      if (nameHit || urlHit || headerHit) {
        let matchContext: string | undefined
        if (!nameHit && !urlHit && headerHit) {
          const field = matchesQuery(headerHit.key, q) ? headerHit.key : headerHit.value
          matchContext = `header · ${field}`
        } else if (urlHit && !nameHit) {
          matchContext = 'url'
        }
        results.push({
          id: req.id, kind: 'collection',
          method: req.form.method, url: req.form.url,
          label: req.name,
          sublabel: col.name,
          matchContext,
          form: req.form,
        })
      }
    }
  }

  return results.slice(0, 24)
}

// ── Highlight ─────────────────────────────────────────────────────────────────

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <>{text}</>
  const lower = text.toLowerCase()
  const q     = query.toLowerCase()
  const idx   = lower.indexOf(q)
  if (idx < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, idx)}
      <span className="bg-violet-200 dark:bg-violet-700/60 text-violet-900 dark:text-violet-100 rounded-sm px-0.5 font-semibold">
        {text.slice(idx, idx + q.length)}
      </span>
      {text.slice(idx + q.length)}
    </>
  )
}

// ── Kind badge ────────────────────────────────────────────────────────────────

const KIND_LABEL: Record<ResultKind, string> = {
  history:    'HIST',
  preset:     'PRESET',
  collection: 'COLL',
}
const KIND_CLS: Record<ResultKind, string> = {
  history:    'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400',
  preset:     'bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400',
  collection: 'bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-500',
}

// ── Groups (for section headings when query is empty) ─────────────────────────

const EMPTY_HEADING = 'Recent'
const GROUP_HEADING: Record<ResultKind, string> = {
  history:    'History',
  preset:     'Presets',
  collection: 'Collections',
}

// ── Component ─────────────────────────────────────────────────────────────────

interface Props {
  history: HistoryEntry[]
  presets: Preset[]
  collections: Collection[]
  onLoad: (form: FormState) => void
  onClose: () => void
}

export function SearchModal({ history, presets, collections, onLoad, onClose }: Props) {
  const [query, setQuery]       = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const inputRef  = useRef<HTMLInputElement>(null)
  const listRef   = useRef<HTMLDivElement>(null)
  const activeRef = useRef<HTMLDivElement>(null)

  const results = useMemo(
    () => buildResults(query, history, presets, collections),
    [query, history, presets, collections],
  )

  // Reset selection when results change
  useEffect(() => setActiveIdx(0), [results])

  // Scroll active item into view
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [activeIdx])

  // Keyboard navigation
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onClose(); return }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIdx(i => Math.min(i + 1, results.length - 1))
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIdx(i => Math.max(i - 1, 0))
        return
      }
      if (e.key === 'Enter' && results[activeIdx]) {
        onLoad(results[activeIdx].form)
        onClose()
      }
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [results, activeIdx, onLoad, onClose])

  // Build groups for section headings
  const groups = useMemo(() => {
    if (!query.trim()) {
      return results.length ? [{ heading: EMPTY_HEADING, items: results, startIdx: 0 }] : []
    }
    const seen = new Set<ResultKind>()
    const grps: { heading: string; items: SearchResult[]; startIdx: number }[] = []
    let idx = 0
    for (const kind of ['history', 'preset', 'collection'] as ResultKind[]) {
      const items = results.filter(r => r.kind === kind)
      if (items.length) {
        seen.add(kind)
        grps.push({ heading: GROUP_HEADING[kind], items, startIdx: idx })
        idx += items.length
      }
    }
    return grps
  }, [query, results])

  const loadAndClose = (r: SearchResult) => { onLoad(r.form); onClose() }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />

      {/* Palette */}
      <div className="relative w-full max-w-[600px] bg-white dark:bg-[#0f1219] rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[70vh]">

        {/* Search input */}
        <div className="flex items-center gap-3 px-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" className="text-slate-400 shrink-0">
            <circle cx="6.5" cy="6.5" r="4.5" stroke="currentColor" strokeWidth="1.5"/>
            <path d="M10.5 10.5l3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
          </svg>
          <input
            ref={inputRef}
            autoFocus
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search history, presets, and collections…"
            className="flex-1 py-4 text-sm text-slate-900 dark:text-slate-100 bg-transparent border-none outline-none placeholder-slate-400 dark:placeholder-slate-600"
          />
          {query && (
            <button onClick={() => setQuery('')}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors text-lg leading-none">
              ×
            </button>
          )}
          <kbd className="hidden sm:block text-[10px] font-mono text-slate-400 dark:text-slate-600 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-1.5 py-0.5 shrink-0">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div ref={listRef} className="overflow-y-auto flex-1">
          {results.length === 0 && (
            <div className="flex flex-col items-center justify-center py-12 gap-2 text-slate-400 dark:text-slate-600">
              <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
                <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.5"/>
                <path d="M18 18l6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
              </svg>
              <span className="text-sm">{query ? 'No results found' : 'No history yet'}</span>
            </div>
          )}

          {groups.map(grp => (
            <div key={grp.heading}>
              {/* Section heading */}
              <div className="px-4 pt-3 pb-1 text-[10px] font-semibold text-slate-400 dark:text-slate-600 uppercase tracking-widest">
                {grp.heading}
              </div>
              {grp.items.map((r, localIdx) => {
                const flatIdx = grp.startIdx + localIdx
                const isActive = flatIdx === activeIdx
                return (
                  <div
                    key={r.id + flatIdx}
                    ref={isActive ? activeRef : undefined}
                    onMouseEnter={() => setActiveIdx(flatIdx)}
                    onClick={() => loadAndClose(r)}
                    className={`flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-violet-50 dark:bg-violet-900/20 border-l-2 border-violet-500'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40 border-l-2 border-transparent'
                    }`}
                  >
                    {/* Kind badge */}
                    <span className={`text-[9px] font-bold font-mono px-1.5 py-0.5 rounded shrink-0 ${KIND_CLS[r.kind]}`}>
                      {KIND_LABEL[r.kind]}
                    </span>

                    {/* Method badge */}
                    <span className={`text-[10px] font-bold font-mono shrink-0 w-[42px] ${METHOD_COLOR[r.method] ?? 'text-slate-500'}`}>
                      {r.method}
                    </span>

                    {/* Main content */}
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-slate-800 dark:text-slate-200 truncate leading-snug">
                        <Highlight text={r.label} query={query} />
                      </div>
                      {r.sublabel && (
                        <div className="text-xs text-slate-400 dark:text-slate-600 truncate leading-snug mt-0.5">
                          {r.kind === 'collection' ? (
                            <>
                              <span className="text-amber-500 dark:text-amber-600">{r.sublabel}</span>
                              {r.url && <> · <span className="font-mono"><Highlight text={r.url} query={query} /></span></>}
                            </>
                          ) : (
                            <span className="font-mono"><Highlight text={r.sublabel} query={query} /></span>
                          )}
                        </div>
                      )}
                      {r.matchContext && r.matchContext !== 'url' && r.matchContext !== 'method' && (
                        <div className="text-[10px] text-violet-500 dark:text-violet-400 mt-0.5 truncate">
                          ↳ matched in {r.matchContext}
                        </div>
                      )}
                    </div>

                    {/* Right meta */}
                    <div className="shrink-0 text-right">
                      {r.timestamp !== undefined && (
                        <span className="text-[11px] text-slate-400 dark:text-slate-600">
                          {formatRelative(r.timestamp)}
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          ))}
        </div>

        {/* Footer hints */}
        {results.length > 0 && (
          <div className="flex items-center gap-4 px-4 py-2 border-t border-slate-100 dark:border-slate-800 shrink-0">
            <Hint keys={['↑', '↓']} label="navigate" />
            <Hint keys={['↵']} label="load" />
            <Hint keys={['Esc']} label="close" />
            <span className="ml-auto text-[11px] text-slate-400 dark:text-slate-600">
              {results.length} result{results.length !== 1 ? 's' : ''}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

function Hint({ keys, label }: { keys: string[]; label: string }) {
  return (
    <div className="flex items-center gap-1">
      {keys.map(k => (
        <kbd key={k} className="text-[10px] font-mono text-slate-500 dark:text-slate-500 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-1 py-0.5">
          {k}
        </kbd>
      ))}
      <span className="text-[11px] text-slate-400 dark:text-slate-600 ml-0.5">{label}</span>
    </div>
  )
}
