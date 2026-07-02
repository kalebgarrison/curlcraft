import { useEffect, useMemo } from 'react'
import { diffLines } from 'diff'
import type { FormState } from './types'
import { buildCurl } from './curlBuilder'

export interface CompareItem {
  label: string
  form: FormState
}

// ── Field-level comparison helpers ───────────────────────────────────────────

interface FieldRow {
  label: string
  a: string
  b: string
  aDisplay?: string
  bDisplay?: string
}

interface DiffSection {
  title: string
  rows: FieldRow[]
}

function dash(v: string | undefined): string {
  return v?.trim() || '—'
}

function boolStr(v: boolean): string {
  return v ? '✓' : '—'
}

function fmtHeaders(f: FormState): string {
  const rows = f.headers.filter(h => h.key)
  return rows.length ? rows.map(h => `${h.key}: ${h.value}`).sort().join('\n') : '—'
}

function fmtParams(f: FormState): string {
  const rows = f.queryParams.filter(p => p.key)
  return rows.length ? rows.map(p => `${p.key}=${p.value}`).sort().join('\n') : '—'
}

function buildSections(a: FormState, b: FormState): DiffSection[] {
  const hasBodyA = ['POST', 'PUT', 'PATCH'].includes(a.method)
  const hasBodyB = ['POST', 'PUT', 'PATCH'].includes(b.method)
  const eitherHasBody = hasBodyA || hasBodyB

  const usesBearer = a.authType === 'bearer'  || b.authType === 'bearer'
  const usesBasic  = a.authType === 'basic'   || b.authType === 'basic'
  const usesApiKey = a.authType === 'apikey'  || b.authType === 'apikey'

  const authRows: FieldRow[] = [
    { label: 'Type', a: a.authType, b: b.authType },
  ]
  if (usesBearer)
    authRows.push({ label: 'Bearer token', a: dash(a.bearerToken), b: dash(b.bearerToken) })
  if (usesBasic) {
    authRows.push({ label: 'Username', a: dash(a.basicUser), b: dash(b.basicUser) })
    authRows.push({
      label: 'Password',
      a: a.basicPass, b: b.basicPass,
      aDisplay: a.basicPass ? `${a.basicPass.length} chars` : '—',
      bDisplay: b.basicPass ? `${b.basicPass.length} chars` : '—',
    })
  }
  if (usesApiKey) {
    authRows.push({ label: 'Key name',     a: dash(a.apiKeyName),     b: dash(b.apiKeyName) })
    authRows.push({ label: 'Key value',    a: dash(a.apiKeyValue),    b: dash(b.apiKeyValue) })
    authRows.push({ label: 'Key location', a: a.apiKeyLocation,       b: b.apiKeyLocation })
  }

  const sections: DiffSection[] = [
    {
      title: 'Request',
      rows: [
        { label: 'Method', a: a.method, b: b.method },
        { label: 'URL',    a: dash(a.url), b: dash(b.url) },
      ],
    },
    { title: 'Authentication', rows: authRows },
  ]

  if (eitherHasBody) {
    sections.push({
      title: 'Body',
      rows: [
        { label: 'Content-Type', a: hasBodyA ? a.contentType : '—', b: hasBodyB ? b.contentType : '—' },
        { label: 'Body',         a: hasBodyA ? dash(a.body)  : '—', b: hasBodyB ? dash(b.body)  : '—' },
      ],
    })
  }

  sections.push(
    { title: 'Headers',          rows: [{ label: 'Headers',      a: fmtHeaders(a), b: fmtHeaders(b) }] },
    { title: 'Query Parameters', rows: [{ label: 'Query params', a: fmtParams(a),  b: fmtParams(b)  }] },
    {
      title: 'Options',
      rows: [
        { label: 'Follow redirects', a: boolStr(a.options.followRedirects), b: boolStr(b.options.followRedirects) },
        { label: 'Verbose',          a: boolStr(a.options.verbose),         b: boolStr(b.options.verbose)         },
        { label: 'Silent',           a: boolStr(a.options.silent),          b: boolStr(b.options.silent)          },
        { label: 'Insecure',         a: boolStr(a.options.insecure),        b: boolStr(b.options.insecure)        },
        { label: 'Compressed',       a: boolStr(a.options.compressed),      b: boolStr(b.options.compressed)      },
        { label: 'Include headers',  a: boolStr(a.options.includeHeaders),  b: boolStr(b.options.includeHeaders)  },
        { label: 'Timeout (s)',      a: dash(a.options.timeout),    b: dash(b.options.timeout)    },
        { label: 'Max redirects',    a: dash(a.options.maxRedirs),  b: dash(b.options.maxRedirs)  },
        { label: 'Output file',      a: dash(a.options.outputFile), b: dash(b.options.outputFile) },
        { label: 'User agent',       a: dash(a.options.userAgent),  b: dash(b.options.userAgent)  },
      ],
    },
  )

  return sections
}

// ── Component ─────────────────────────────────────────────────────────────────

export function DiffModal({ a, b, onClose }: {
  a: CompareItem
  b: CompareItem
  onClose: () => void
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  const sections = useMemo(() => buildSections(a.form, b.form), [a.form, b.form])

  const curlA = useMemo(() => buildCurl(a.form), [a.form])
  const curlB = useMemo(() => buildCurl(b.form), [b.form])

  const curlDiffLines = useMemo(() => {
    const changes = diffLines(curlA, curlB)
    const out: { text: string; type: 'added' | 'removed' | 'unchanged' }[] = []
    changes.forEach(ch => {
      const lines = ch.value.split('\n')
      if (lines[lines.length - 1] === '') lines.pop()
      const type = ch.added ? 'added' : ch.removed ? 'removed' : 'unchanged'
      lines.forEach(text => out.push({ text, type }))
    })
    return out
  }, [curlA, curlB])

  const totalDiffs = useMemo(
    () => sections.reduce((acc, s) => acc + s.rows.filter(r => r.a !== r.b).length, 0),
    [sections]
  )

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-50 dark:bg-[#0b0d14] text-slate-900 dark:text-slate-200 overflow-hidden">

      {/* ── Top bar ── */}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1219] shrink-0">
        <div className="flex items-center gap-3">
          <button onClick={onClose}
            className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 transition-colors px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M8 2L4 6l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            Back
          </button>
          <div className="h-4 w-px bg-slate-200 dark:bg-slate-700" />
          <span className="text-sm font-semibold text-slate-900 dark:text-white">Request Diff</span>
          {totalDiffs > 0 && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300 font-medium">
              {totalDiffs} difference{totalDiffs !== 1 ? 's' : ''}
            </span>
          )}
          {totalDiffs === 0 && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-400 font-medium">
              Identical
            </span>
          )}
        </div>
        <button onClick={onClose}
          className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-lg leading-none transition-colors">
          ×
        </button>
      </div>

      {/* ── A vs B labels ── */}
      <div className="grid grid-cols-[theme(spacing.40)_1fr_1fr] border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1219] shrink-0">
        <div className="px-5 py-2.5 border-r border-slate-200 dark:border-slate-800" />
        <div className="px-5 py-2.5 border-r border-slate-200 dark:border-slate-800 flex items-center gap-2 min-w-0">
          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400 shrink-0">A</span>
          <span className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate">{a.label}</span>
        </div>
        <div className="px-5 py-2.5 flex items-center gap-2 min-w-0">
          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-green-100 dark:bg-green-900/40 text-green-600 dark:text-green-400 shrink-0">B</span>
          <span className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate">{b.label}</span>
        </div>
      </div>

      {/* ── Scrollable body ── */}
      <div className="flex-1 overflow-y-auto">

        {/* Field sections */}
        {sections.map(section => (
          <div key={section.title}>
            <div className="grid grid-cols-[theme(spacing.40)_1fr_1fr] border-b border-slate-200 dark:border-slate-800">
              <div className="col-span-3 px-5 py-1.5 bg-slate-100 dark:bg-slate-800/60 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">
                {section.title}
              </div>
            </div>
            {section.rows.map(row => {
              const same    = row.a === row.b
              const dispA   = row.aDisplay ?? row.a
              const dispB   = row.bDisplay ?? row.b
              return (
                <div
                  key={row.label}
                  className={`grid grid-cols-[theme(spacing.40)_1fr_1fr] border-b border-slate-100 dark:border-slate-800/60 ${same ? 'opacity-35' : ''}`}
                >
                  <div className="px-5 py-2.5 text-xs font-medium text-slate-400 dark:text-slate-500 border-r border-slate-200 dark:border-slate-800 flex items-start">
                    {row.label}
                  </div>
                  <div className={`px-5 py-2.5 text-xs font-mono whitespace-pre-wrap break-words border-r border-slate-200 dark:border-slate-800 ${
                    !same ? 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300' : 'text-slate-700 dark:text-slate-300'
                  }`}>
                    {!same && dispA !== '—' && <span className="text-red-400 dark:text-red-500 select-none mr-1">−</span>}
                    {dispA}
                  </div>
                  <div className={`px-5 py-2.5 text-xs font-mono whitespace-pre-wrap break-words ${
                    !same ? 'bg-green-50 dark:bg-green-950/30 text-green-700 dark:text-green-300' : 'text-slate-700 dark:text-slate-300'
                  }`}>
                    {!same && dispB !== '—' && <span className="text-green-400 dark:text-green-500 select-none mr-1">+</span>}
                    {dispB}
                  </div>
                </div>
              )
            })}
          </div>
        ))}

        {/* ── curl diff ── */}
        <div>
          <div className="px-5 py-1.5 bg-slate-100 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">
            curl diff
          </div>
          <div className="p-5">
            <pre className="text-xs font-mono leading-relaxed bg-[#f6f8fa] dark:bg-[#0d1117] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto p-4">
              {curlDiffLines.map((dl, i) => (
                <div key={i} className={
                  dl.type === 'added'   ? 'bg-green-500/10 text-green-700 dark:text-green-400 -mx-4 px-4' :
                  dl.type === 'removed' ? 'bg-red-500/10 text-red-700 dark:text-red-400 -mx-4 px-4' :
                  'text-slate-600 dark:text-slate-400'
                }>
                  <span className="select-none mr-2 w-3 inline-block text-center opacity-70">
                    {dl.type === 'added' ? '+' : dl.type === 'removed' ? '−' : ' '}
                  </span>
                  {dl.text}
                </div>
              ))}
            </pre>
          </div>
        </div>

      </div>
    </div>
  )
}
