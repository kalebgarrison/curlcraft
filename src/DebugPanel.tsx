import { useState, useRef } from 'react'
import type { FormState } from './types'
import { parseCurl } from './parseCurl'
import { analyzeDebug, type AnalysisResult, type ErrorCategory, type IssueSeverity } from './debugAnalyzer'

// ── Severity / category styling ───────────────────────────────────────────────

const SEVERITY_BADGE: Record<string, { bg: string; text: string; dot: string }> = {
  critical: { bg: 'bg-red-100 dark:bg-red-900/30',    text: 'text-red-700 dark:text-red-300',    dot: 'bg-red-500' },
  high:     { bg: 'bg-orange-100 dark:bg-orange-900/30', text: 'text-orange-700 dark:text-orange-300', dot: 'bg-orange-500' },
  medium:   { bg: 'bg-amber-100 dark:bg-amber-900/30',  text: 'text-amber-700 dark:text-amber-300',  dot: 'bg-amber-500' },
  low:      { bg: 'bg-slate-100 dark:bg-slate-800',     text: 'text-slate-600 dark:text-slate-400',  dot: 'bg-slate-400' },
}

const ISSUE_ICON: Record<IssueSeverity, { cls: string; path: string }> = {
  error:   { cls: 'text-red-500',    path: 'M7 1L13 12H1L7 1z M7 5v3 M7 10v.5' },
  warning: { cls: 'text-amber-500',  path: 'M7 1L13 12H1L7 1z M7 5v3 M7 10v.5' },
  info:    { cls: 'text-blue-500',   path: 'M7 1a6 6 0 100 12A6 6 0 007 1z M7 5v4 M7 10v.5' },
}

const CATEGORY_COLOR: Partial<Record<ErrorCategory, string>> = {
  connection: 'text-slate-600 dark:text-slate-400',
  ssl:        'text-purple-600 dark:text-purple-400',
  auth_401:   'text-orange-600 dark:text-orange-400',
  auth_403:   'text-red-600 dark:text-red-400',
  client_400: 'text-amber-600 dark:text-amber-400',
  client_404: 'text-amber-600 dark:text-amber-400',
  client_405: 'text-amber-600 dark:text-amber-400',
  client_422: 'text-amber-600 dark:text-amber-400',
  server_5xx: 'text-red-600 dark:text-red-400',
  curl_flag:  'text-violet-600 dark:text-violet-400',
  timeout:    'text-blue-600 dark:text-blue-400',
  redirect:   'text-cyan-600 dark:text-cyan-400',
  unknown:    'text-slate-500 dark:text-slate-500',
}

// ── Small helper components ───────────────────────────────────────────────────

function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden ${className}`}>
      {children}
    </div>
  )
}

function CardSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 last:border-0">
      <div className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">{label}</div>
      {children}
    </div>
  )
}

function CopyButton({ text }: { text: string }) {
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
      }`}>
      {copied
        ? <><svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M1.5 5l3 3 4-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>Copied</>
        : <><svg width="10" height="10" viewBox="0 0 10 10" fill="none"><rect x="1" y="2.5" width="5.5" height="6.5" rx=".8" stroke="currentColor" strokeWidth="1.1"/><path d="M3.5 2.5V2a.8.8 0 01.8-.8h3.2a.8.8 0 01.8.8v5.2a.8.8 0 01-.8.8H7" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/></svg>Copy</>
      }
    </button>
  )
}

// ── Textarea with label ───────────────────────────────────────────────────────

function DebugTextarea({ label, placeholder, value, onChange, rows = 6, mono = true }: {
  label: string; placeholder: string; value: string
  onChange: (v: string) => void; rows?: number; mono?: boolean
}) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-widest mb-1.5">{label}</label>
      <textarea
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        spellCheck={false}
        className={`w-full bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-xs text-slate-800 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors resize-none ${mono ? 'font-mono' : ''}`}
      />
    </div>
  )
}

// ── Analysis result display ───────────────────────────────────────────────────

function ResultPanel({ result, onLoad }: { result: AnalysisResult; onLoad: (f: FormState) => void }) {
  const badge = SEVERITY_BADGE[result.severityLevel]
  const catColor = CATEGORY_COLOR[result.category] ?? 'text-slate-500'

  return (
    <div className="space-y-4">
      {/* Category badge */}
      <div className={`flex items-center gap-2.5 px-4 py-3 rounded-xl border ${badge.bg} ${
        result.severityLevel === 'critical' ? 'border-red-200 dark:border-red-800/40' :
        result.severityLevel === 'high'     ? 'border-orange-200 dark:border-orange-800/40' :
        result.severityLevel === 'medium'   ? 'border-amber-200 dark:border-amber-800/40' :
                                              'border-slate-200 dark:border-slate-700'
      }`}>
        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${badge.dot}`} />
        <span className={`text-xs font-bold uppercase tracking-widest ${badge.text}`}>{result.severityLevel}</span>
        <span className="text-slate-300 dark:text-slate-600">·</span>
        <span className={`text-sm font-semibold ${catColor}`}>{result.categoryLabel}</span>
        {result.curlExitCode !== null && (
          <span className="ml-auto font-mono text-xs text-slate-400 dark:text-slate-600">exit ({result.curlExitCode})</span>
        )}
      </div>

      {/* Parse warnings */}
      {result.parseWarnings.length > 0 && (
        <div className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 rounded-lg px-3 py-2 space-y-0.5">
          {result.parseWarnings.map((w, i) => <div key={i}>⚠ {w}</div>)}
        </div>
      )}

      <Card>
        {/* Most likely cause */}
        <CardSection label="Most likely cause">
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1">{result.primaryCause}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{result.primaryDetail}</p>
        </CardSection>

        {/* Other issues */}
        {result.otherIssues.length > 0 && (
          <CardSection label="Checklist findings">
            <div className="space-y-2.5">
              {result.otherIssues.map((issue, i) => {
                const icon = ISSUE_ICON[issue.severity]
                return (
                  <div key={i} className="flex gap-2.5">
                    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" className={`shrink-0 mt-0.5 ${icon.cls}`}>
                      {issue.severity === 'info'
                        ? <><circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.2"/><path d="M7 5.5v4M7 4v.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></>
                        : <><path d="M7 1.5L13 12H1L7 1.5z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/><path d="M7 6v2.5M7 10.5v.3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></>
                      }
                    </svg>
                    <div>
                      <div className="text-xs font-medium text-slate-700 dark:text-slate-300">{issue.message}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-500 mt-0.5 leading-relaxed">{issue.detail}</div>
                    </div>
                  </div>
                )
              })}
            </div>
          </CardSection>
        )}

        {/* Suggested fix */}
        {result.suggestedFix && (
          <CardSection label="Suggested fix">
            {result.suggestedFix.description && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">{result.suggestedFix.description}</p>
            )}
            <div className="relative">
              <pre className="bg-slate-900 dark:bg-black/40 text-emerald-400 dark:text-emerald-300 rounded-lg px-4 py-3 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">
                {result.suggestedFix.curl}
              </pre>
              <div className="absolute top-2 right-2">
                <CopyButton text={result.suggestedFix.curl} />
              </div>
            </div>
          </CardSection>
        )}

        {/* What to try next */}
        {result.nextSteps.length > 0 && (
          <CardSection label="What to try next">
            <ol className="space-y-1.5">
              {result.nextSteps.map((step, i) => (
                <li key={i} className="flex gap-2.5 text-xs text-slate-600 dark:text-slate-400">
                  <span className="shrink-0 w-4 h-4 rounded-full bg-violet-100 dark:bg-violet-900/30 text-violet-600 dark:text-violet-400 text-[10px] font-bold flex items-center justify-center mt-0.5">
                    {i + 1}
                  </span>
                  <span className="leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>
          </CardSection>
        )}
      </Card>

      {/* Load into builder */}
      {result.parsedForm && (
        <button
          onClick={() => onLoad(result.parsedForm!)}
          className="w-full flex items-center justify-center gap-2 py-2.5 text-sm font-medium bg-violet-600 hover:bg-violet-500 text-white rounded-xl transition-colors">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <path d="M1 13h12M7 1v9M3.5 6.5L7 10l3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          Load into Builder
        </button>
      )}

      {/* Disclaimer */}
      <p className="text-[10px] text-slate-400 dark:text-slate-600 text-center px-4">
        Analysis is fully client-side — no data leaves your browser.
      </p>
    </div>
  )
}

// ── Empty / placeholder states ────────────────────────────────────────────────

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center h-full py-16 gap-4 text-slate-400 dark:text-slate-600">
      <svg width="48" height="48" viewBox="0 0 48 48" fill="none">
        <circle cx="24" cy="24" r="20" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 3"/>
        <path d="M24 14v12M24 32v2" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
      </svg>
      <div className="text-center">
        <div className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">No analysis yet</div>
        <div className="text-xs max-w-xs">Paste a curl command and the error you received, then click Analyze</div>
      </div>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

interface Props {
  onLoad: (form: FormState) => void
  onClose: () => void
}

export function DebugPanel({ onLoad, onClose }: Props) {
  const [curlText, setCurlText] = useState('')
  const [errorText, setErrorText] = useState('')
  const [result, setResult] = useState<AnalysisResult | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const resultRef = useRef<HTMLDivElement>(null)

  const analyze = () => {
    setAnalyzing(true)
    // Brief delay for perceived "thinking" — analysis is synchronous
    setTimeout(() => {
      setResult(analyzeDebug(curlText, errorText))
      setAnalyzing(false)
      setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
    }, 180)
  }

  const loadParsed = () => {
    const { form } = parseCurl(curlText.trim())
    if (form) { onLoad(form as FormState); return }
  }

  const handleLoad = (form: FormState) => { onLoad(form); onClose() }

  const canAnalyze = curlText.trim().length > 4 || errorText.trim().length > 0

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-50 dark:bg-[#0b0d14]">
      {/* Header */}
      <div className="flex items-center gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1219] shrink-0">
        <div className="w-7 h-7 rounded-lg bg-red-500 flex items-center justify-center shadow-md shadow-red-500/20 shrink-0">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <path d="M7 1.5L13 12.5H1L7 1.5z" stroke="white" strokeWidth="1.4" strokeLinejoin="round"/>
            <path d="M7 6v3M7 10.5v.5" stroke="white" strokeWidth="1.4" strokeLinecap="round"/>
          </svg>
        </div>
        <div className="flex-1 min-w-0">
          <span className="font-semibold text-slate-900 dark:text-white text-sm">Debug Mode</span>
          <span className="text-xs text-slate-500 dark:text-slate-500 ml-2">diagnose curl errors</span>
        </div>
        {curlText.trim() && (
          <button
            onClick={loadParsed}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300 bg-white dark:bg-slate-800/50 transition-all">
            <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
              <rect x="1" y="1" width="9" height="9" rx="1.2" stroke="currentColor" strokeWidth="1.1"/>
              <path d="M3.5 5.5h4M5.5 3.5v4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
            </svg>
            Load into Builder
          </button>
        )}
        <button onClick={onClose}
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-lg leading-none">
          ×
        </button>
      </div>

      {/* Body */}
      <div className="flex flex-1 overflow-hidden flex-col lg:flex-row">

        {/* Left: inputs */}
        <div className="w-full lg:w-[380px] lg:shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 p-5 flex flex-col gap-4 overflow-y-auto bg-white dark:bg-[#0f1219]/60">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-500 leading-relaxed mb-4">
              Paste the failing curl command and the error you received. The analyzer will classify the error, inspect the command, and suggest concrete fixes — all client-side.
            </p>
          </div>

          <DebugTextarea
            label="curl command"
            placeholder={`curl -X POST 'https://api.example.com/v1/users' \\
  -H 'Authorization: Bearer eyJ...' \\
  -H 'Content-Type: application/json' \\
  -d '{"name":"Alice"}'`}
            value={curlText}
            onChange={setCurlText}
            rows={8}
          />

          <DebugTextarea
            label="Error output / response"
            placeholder={`HTTP/1.1 401 Unauthorized
{"error":"token_expired","message":"JWT has expired"}

or

curl: (6) Could not resolve host: api.example.com

or just a status code: 401`}
            value={errorText}
            onChange={setErrorText}
            rows={7}
            mono={false}
          />

          <button
            onClick={analyze}
            disabled={!canAnalyze || analyzing}
            className={`flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold transition-all ${
              canAnalyze && !analyzing
                ? 'bg-red-500 hover:bg-red-400 text-white shadow-md shadow-red-500/20'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-600 cursor-not-allowed'
            }`}>
            {analyzing ? (
              <>
                <svg className="animate-spin" width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.5" strokeDasharray="8 6" strokeLinecap="round"/>
                </svg>
                Analyzing…
              </>
            ) : (
              <>
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.3"/>
                  <path d="M9.5 9.5l3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
                  <path d="M4 6h4M6 4v4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                </svg>
                Analyze
              </>
            )}
          </button>

          <div className="text-[10px] text-slate-400 dark:text-slate-600 text-center">
            Analysis runs entirely in your browser — no data is transmitted.
          </div>
        </div>

        {/* Right: results */}
        <div className="flex-1 overflow-y-auto p-5">
          <div ref={resultRef}>
            {result ? (
              <ResultPanel result={result} onLoad={handleLoad} />
            ) : (
              <EmptyState />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
