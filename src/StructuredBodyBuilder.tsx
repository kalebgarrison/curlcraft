import type { MultipartField, MultipartFieldType, UrlEncodeField } from './types'

// ── Shared style atoms ────────────────────────────────────────────────────────

const INPUT = "w-full bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors"
const TEXTAREA = `${INPUT} resize-none leading-relaxed`

function RemoveBtn({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title="Remove"
      className="shrink-0 p-1.5 rounded-md text-slate-300 dark:text-slate-600 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors">
      <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
        <path d="M1.5 1.5l8 8M9.5 1.5l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
      </svg>
    </button>
  )
}

function AddRowBtn({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-violet-600 dark:hover:text-violet-400 transition-colors py-1 px-1">
      <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
        <path d="M5.5 1v9M1 5.5h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
      </svg>
      {label}
    </button>
  )
}

// ── Multipart builder ─────────────────────────────────────────────────────────

interface MultipartProps {
  fields: MultipartField[]
  onChange: (fields: MultipartField[]) => void
  nextId: () => number
}

export function MultipartBuilder({ fields, onChange, nextId }: MultipartProps) {
  const update = (id: number, patch: Partial<MultipartField>) =>
    onChange(fields.map(f => f.id === id ? { ...f, ...patch } : f))

  const remove = (id: number) => onChange(fields.filter(f => f.id !== id))

  const add = () => onChange([...fields, {
    id: nextId(), name: '', type: 'text', value: '', filename: '', mimeType: '',
  }])

  return (
    <div className="space-y-2">
      {fields.map(field => (
        <div key={field.id} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/30 p-3 space-y-2">
          {/* Row 1: name + type toggle + remove */}
          <div className="flex items-center gap-2">
            <input
              className={`${INPUT} flex-1`}
              placeholder="field name"
              value={field.name}
              onChange={e => update(field.id, { name: e.target.value })}
            />
            {/* Type toggle */}
            <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0">
              {(['text', 'file'] as MultipartFieldType[]).map(t => (
                <button
                  key={t}
                  onClick={() => update(field.id, { type: t })}
                  className={`px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider transition-colors ${
                    field.type === t
                      ? 'bg-violet-600 text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}>
                  {t}
                </button>
              ))}
            </div>
            <RemoveBtn onClick={() => remove(field.id)} />
          </div>

          {/* Row 2: value / file inputs */}
          {field.type === 'text' ? (
            <textarea
              className={`${TEXTAREA} min-h-[56px]`}
              placeholder="field value"
              value={field.value}
              onChange={e => update(field.id, { value: e.target.value })}
              rows={2}
              spellCheck={false}
            />
          ) : (
            <div className="flex gap-2">
              <input
                className={`${INPUT} flex-1`}
                placeholder="filename.pdf"
                value={field.filename}
                onChange={e => update(field.id, { filename: e.target.value })}
              />
              <input
                className={`${INPUT} w-36`}
                placeholder="MIME type (optional)"
                value={field.mimeType}
                onChange={e => update(field.id, { mimeType: e.target.value })}
              />
            </div>
          )}

          {/* Preview of generated flag */}
          <div className="font-mono text-[10px] text-slate-400 dark:text-slate-600 truncate">
            {field.name.trim()
              ? field.type === 'file'
                ? `--form '${field.name}=@${field.filename || '<filename>'}${field.mimeType ? `;type=${field.mimeType}` : ''}'`
                : `--form '${field.name}=${field.value || '<value>'}'`
              : <span className="italic">enter a field name</span>
            }
          </div>
        </div>
      ))}

      <AddRowBtn onClick={add} label="Add field" />

      {/* File field note */}
      {fields.some(f => f.type === 'file') && (
        <p className="text-[10px] text-amber-600 dark:text-amber-500 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 rounded-lg px-3 py-2 leading-relaxed">
          File fields use the filename you enter — run curl from the directory containing that file.
        </p>
      )}
    </div>
  )
}

// ── URL-encode builder ────────────────────────────────────────────────────────

interface UrlEncodeProps {
  fields: UrlEncodeField[]
  onChange: (fields: UrlEncodeField[]) => void
  nextId: () => number
}

export function UrlEncodeBuilder({ fields, onChange, nextId }: UrlEncodeProps) {
  const update = (id: number, patch: Partial<UrlEncodeField>) =>
    onChange(fields.map(f => f.id === id ? { ...f, ...patch } : f))

  const remove = (id: number) => onChange(fields.filter(f => f.id !== id))

  const add = () => onChange([...fields, { id: nextId(), key: '', value: '' }])

  return (
    <div className="space-y-2">
      {fields.map(field => (
        <div key={field.id} className="flex items-start gap-2">
          <input
            className={`${INPUT} flex-none w-28`}
            placeholder="key"
            value={field.key}
            onChange={e => update(field.id, { key: e.target.value })}
          />
          <input
            className={`${INPUT} flex-1`}
            placeholder="value"
            value={field.value}
            onChange={e => update(field.id, { value: e.target.value })}
          />
          {/* Preview */}
          {field.key.trim() && (
            <span className="font-mono text-[10px] text-slate-400 dark:text-slate-600 shrink-0 pt-1.5 hidden sm:block max-w-[120px] truncate">
              --data-urlencode '{field.key}=…'
            </span>
          )}
          <RemoveBtn onClick={() => remove(field.id)} />
        </div>
      ))}

      <AddRowBtn onClick={add} label="Add field" />
    </div>
  )
}
