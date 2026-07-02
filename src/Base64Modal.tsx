import { useState, useEffect } from 'react'

// ── Safe encode / decode ──────────────────────────────────────────────────────

function encodeB64(text: string): string {
  try { return btoa(unescape(encodeURIComponent(text))) } catch { return btoa(text) }
}

function decodeB64(b64: string): { ok: true; text: string } | { ok: false; error: string } {
  try {
    const raw = atob(b64.trim().replace(/\s/g, ''))
    try { return { ok: true, text: decodeURIComponent(escape(raw)) } } catch { return { ok: true, text: raw } }
  } catch (e) {
    return { ok: false, error: 'Invalid Base64 — cannot decode' }
  }
}

function isBasicCredentials(text: string): { user: string; pass: string } | null {
  const idx = text.indexOf(':')
  if (idx < 1) return null
  return { user: text.slice(0, idx), pass: text.slice(idx + 1) }
}

// ── Copy button ───────────────────────────────────────────────────────────────

function CopyBtn({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800) })
  }
  return (
    <button onClick={copy} title="Copy to clipboard"
      className={`p-1.5 rounded-lg border text-xs transition-all ${
        copied
          ? 'border-emerald-400 text-emerald-600 dark:text-emerald-400'
          : 'border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500 hover:border-violet-400 hover:text-violet-600 dark:hover:text-violet-300'
      }`}>
      {copied
        ? <svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M1.5 5.5l3 3 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
        : <svg width="11" height="11" viewBox="0 0 11 11" fill="none"><rect x="1" y="2.5" width="5.5" height="7" rx=".8" stroke="currentColor" strokeWidth="1.1"/><path d="M3.5 2.5V2a.8.8 0 01.8-.8h3.2a.8.8 0 01.8.8v5.2a.8.8 0 01-.8.8H7" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/></svg>
      }
    </button>
  )
}

// ── Pill action button ────────────────────────────────────────────────────────

function ActionBtn({ onClick, disabled, variant, children }: {
  onClick: () => void; disabled?: boolean
  variant?: 'primary' | 'emerald' | 'amber' | 'blue'
  children: React.ReactNode
}) {
  const color =
    variant === 'primary' ? 'bg-violet-600 hover:bg-violet-500 text-white border-transparent shadow shadow-violet-500/20' :
    variant === 'emerald' ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-transparent shadow shadow-emerald-500/20' :
    variant === 'amber'   ? 'bg-amber-500  hover:bg-amber-400  text-white border-transparent shadow shadow-amber-500/20' :
    variant === 'blue'    ? 'bg-blue-600   hover:bg-blue-500   text-white border-transparent shadow shadow-blue-500/20' :
    'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-violet-400 hover:text-violet-600 dark:hover:text-violet-300'
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all disabled:opacity-40 disabled:cursor-not-allowed ${color}`}>
      {children}
    </button>
  )
}

// ── Types ─────────────────────────────────────────────────────────────────────

export type Base64ModalMode = 'bearer' | 'basic' | 'general'

export interface Base64ModalCallbacks {
  onUseAsBearerToken: (token: string) => void
  onUseAsBasicAuth: (user: string, pass: string) => void
  onClose: () => void
}

interface Props extends Base64ModalCallbacks {
  /** Pre-filled plain text (e.g. "user:pass" for basic, JWT for bearer) */
  initialPlain?: string
  /** Pre-filled base64 (when opening from a bearer token field) */
  initialB64?: string
  /** Hint to show which auth context opened the modal */
  mode?: Base64ModalMode
}

// ── Component ─────────────────────────────────────────────────────────────────

export function Base64Modal({
  initialPlain = '',
  initialB64 = '',
  mode = 'general',
  onUseAsBearerToken,
  onUseAsBasicAuth,
  onClose,
}: Props) {
  const [plain, setPlain]     = useState(initialPlain)
  const [b64, setB64]         = useState(initialB64)
  const [decodeErr, setDecodeErr] = useState<string | null>(null)

  // Auto-encode if plain was pre-filled and b64 wasn't
  useEffect(() => {
    if (initialPlain && !initialB64) {
      setB64(encodeB64(initialPlain))
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleEncode = () => {
    setDecodeErr(null)
    setB64(encodeB64(plain))
  }

  const handleDecode = () => {
    const result = decodeB64(b64)
    if (result.ok) {
      setDecodeErr(null)
      setPlain(result.text)
    } else {
      setDecodeErr(result.error)
    }
  }

  const handleUseBearerToken = () => {
    onUseAsBearerToken(b64)
    onClose()
  }

  const handleUseBasicAuth = () => {
    const creds = isBasicCredentials(plain)
    if (!creds) return
    onUseAsBasicAuth(creds.user, creds.pass)
    onClose()
  }

  const basicCreds = isBasicCredentials(plain)
  const canUseBearerToken = b64.trim().length > 0
  const canUseBasicAuth   = basicCreds !== null

  const TA_CLS = "w-full h-40 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-xs font-mono text-slate-800 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors resize-none leading-relaxed"

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />

      <div className="relative w-full max-w-2xl bg-white dark:bg-[#0f1219] rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col">

        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="w-7 h-7 rounded-lg bg-violet-600 flex items-center justify-center shrink-0">
            {/* Base64 "B" icon */}
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
              <path d="M3 2.5h4a2 2 0 010 4H3v-4zM3 6.5h4.5a2.5 2.5 0 010 5H3v-5z" stroke="white" strokeWidth="1.2" strokeLinejoin="round"/>
            </svg>
          </div>
          <div className="flex-1 min-w-0">
            <span className="font-semibold text-slate-900 dark:text-white text-sm">Base64</span>
            <span className="text-xs text-slate-500 dark:text-slate-500 ml-2">encode · decode</span>
            {mode !== 'general' && (
              <span className={`ml-2 text-[10px] font-semibold uppercase tracking-widest px-1.5 py-0.5 rounded-full ${
                mode === 'bearer' ? 'bg-violet-100 dark:bg-violet-900/30 text-violet-600 dark:text-violet-400' :
                                    'bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400'
              }`}>
                {mode === 'bearer' ? 'Bearer Token' : 'Basic Auth'}
              </span>
            )}
          </div>
          <button onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-lg leading-none">
            ×
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">

          {/* Textareas */}
          <div className="flex gap-4 items-start">
            {/* Left: plain */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-widest">
                  Plain Text
                </label>
                {plain && <CopyBtn text={plain} />}
              </div>
              <textarea
                value={plain}
                onChange={e => setPlain(e.target.value)}
                placeholder={mode === 'basic' ? 'username:password' : 'Enter text to encode…'}
                className={TA_CLS}
                spellCheck={false}
              />
              {mode === 'basic' && plain && !basicCreds && (
                <p className="text-[10px] text-amber-500 dark:text-amber-400 mt-1">
                  Expected format: <span className="font-mono">username:password</span>
                </p>
              )}
              {mode === 'basic' && basicCreds && (
                <p className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-1 font-mono">
                  user: "{basicCreds.user}" · pass: "{basicCreds.pass}"
                </p>
              )}
            </div>

            {/* Center arrows */}
            <div className="flex flex-col items-center justify-center gap-2 pt-10 shrink-0">
              <button onClick={handleEncode} title="Encode →"
                className="flex flex-col items-center gap-0.5 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300 transition-all text-[10px] font-semibold">
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <path d="M2 7h10M8 3l4 4-4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
                Encode
              </button>
              <button onClick={handleDecode} title="← Decode"
                className="flex flex-col items-center gap-0.5 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300 transition-all text-[10px] font-semibold">
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <path d="M12 7H2M6 3L2 7l4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
                Decode
              </button>
            </div>

            {/* Right: base64 */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-widest">
                  Base64
                </label>
                {b64 && <CopyBtn text={b64} />}
              </div>
              <textarea
                value={b64}
                onChange={e => { setB64(e.target.value); setDecodeErr(null) }}
                placeholder="Base64 encoded value…"
                className={`${TA_CLS} ${decodeErr ? 'border-red-400 dark:border-red-600' : ''}`}
                spellCheck={false}
              />
              {decodeErr && (
                <p className="text-[10px] text-red-500 dark:text-red-400 mt-1">{decodeErr}</p>
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="border-t border-slate-100 dark:border-slate-800" />

          {/* Action buttons */}
          <div className="flex flex-wrap gap-2 items-center">
            <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-widest mr-1">
              Use as
            </span>
            <ActionBtn
              variant="primary"
              onClick={handleUseBearerToken}
              disabled={!canUseBearerToken}>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                <rect x="1" y="4.5" width="8" height="5" rx=".8" stroke="currentColor" strokeWidth="1.1"/>
                <path d="M3 4.5V3.5a2 2 0 014 0v1" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
              </svg>
              Bearer Token
            </ActionBtn>
            <ActionBtn
              variant="blue"
              onClick={handleUseBasicAuth}
              disabled={!canUseBasicAuth}>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                <circle cx="5" cy="3.5" r="2" stroke="currentColor" strokeWidth="1.1"/>
                <path d="M1 9c0-2.2 1.8-4 4-4s4 1.8 4 4" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
              </svg>
              Basic Auth
            </ActionBtn>
            {!canUseBasicAuth && plain.trim() && (
              <span className="text-[10px] text-slate-400 dark:text-slate-500">
                Basic Auth needs <span className="font-mono">user:pass</span> in plain text
              </span>
            )}
            <button onClick={onClose}
              className="ml-auto text-xs text-slate-400 dark:text-slate-600 hover:text-slate-600 dark:hover:text-slate-400 transition-colors px-2">
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
