import { useState, useEffect, useRef } from 'react'
import type { Environment, EnvVar } from './types'

let nextVarId = 10000
const newVar = (): EnvVar => ({ id: nextVarId++, key: '', value: '' })

function EnvRow({ v, onChange, onRemove }: {
  v: EnvVar
  onChange: (id: number, field: 'key' | 'value', val: string) => void
  onRemove: (id: number) => void
}) {
  return (
    <div className="flex gap-2 items-center">
      <input
        className="flex-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors"
        placeholder="VARIABLE_NAME"
        value={v.key}
        onChange={e => onChange(v.id, 'key', e.target.value)}
      />
      <input
        className="flex-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-500 transition-colors"
        placeholder="value"
        value={v.value}
        onChange={e => onChange(v.id, 'value', e.target.value)}
      />
      <button
        onClick={() => onRemove(v.id)}
        className="w-6 h-6 shrink-0 flex items-center justify-center text-slate-300 dark:text-slate-600 hover:text-red-500 transition-colors rounded hover:bg-red-500/10 text-base leading-none">
        ×
      </button>
    </div>
  )
}

export function EnvPanel({ environments, activeEnvId, onSetActive, onChange, onClose }: {
  environments: Environment[]
  activeEnvId: string
  onSetActive: (id: string) => void
  onChange: (envs: Environment[]) => void
  onClose: () => void
}) {
  const [expanded, setExpanded] = useState<string>(() => {
    return activeEnvId || environments[0]?.id || ''
  })
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameVal, setRenameVal] = useState('')
  const renameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  useEffect(() => {
    if (renamingId && renameRef.current) renameRef.current.focus()
  }, [renamingId])

  const createEnv = () => {
    const id = `env-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const env: Environment = { id, name: 'New Environment', vars: [] }
    onChange([...environments, env])
    setExpanded(id)
    setRenamingId(id)
    setRenameVal('New Environment')
  }

  const deleteEnv = (id: string) => {
    const next = environments.filter(e => e.id !== id)
    onChange(next)
    if (activeEnvId === id) onSetActive('')
    if (expanded === id) setExpanded(next[0]?.id || '')
  }

  const commitRename = () => {
    if (!renamingId) return
    onChange(environments.map(e => e.id === renamingId ? { ...e, name: renameVal.trim() || e.name } : e))
    setRenamingId(null)
  }

  const updateVar = (envId: string, varId: number, field: 'key' | 'value', val: string) => {
    onChange(environments.map(e => e.id !== envId ? e : {
      ...e, vars: e.vars.map(v => v.id === varId ? { ...v, [field]: val } : v)
    }))
  }

  const removeVar = (envId: string, varId: number) => {
    onChange(environments.map(e => e.id !== envId ? e : { ...e, vars: e.vars.filter(v => v.id !== varId) }))
  }

  const addVar = (envId: string) => {
    onChange(environments.map(e => e.id !== envId ? e : { ...e, vars: [...e.vars, newVar()] }))
  }

  return (
    <div className="fixed inset-0 z-50 flex">
      <div className="flex-1 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="w-full max-w-[500px] bg-white dark:bg-[#0f1219] border-l border-slate-200 dark:border-slate-700 flex flex-col shadow-2xl">

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div>
            <div className="font-semibold text-slate-900 dark:text-white text-sm">Environments</div>
            <div className="text-xs text-slate-500 mt-0.5">Manage variable sets for different environments</div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={createEnv}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-violet-500 hover:text-violet-600 dark:hover:text-violet-300 transition-all bg-white dark:bg-slate-800/50">
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M5 1v8M1 5h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
              New
            </button>
            <button
              onClick={onClose}
              className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-lg leading-none transition-colors">
              ×
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {environments.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 gap-3 text-slate-400 dark:text-slate-600">
              <svg width="36" height="36" viewBox="0 0 36 36" fill="none">
                <rect x="4" y="8" width="28" height="20" rx="3" stroke="currentColor" strokeWidth="1.5"/>
                <path d="M4 13h28" stroke="currentColor" strokeWidth="1.5"/>
                <path d="M10 19h6M10 23h10" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
              </svg>
              <div className="text-center">
                <div className="text-sm font-medium mb-1">No environments yet</div>
                <div className="text-xs mb-3">Create one to start using variables</div>
                <button
                  onClick={createEnv}
                  className="text-xs px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-medium transition-colors">
                  Create environment
                </button>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {environments.map(env => {
                const isActive = env.id === activeEnvId
                const isExpanded = env.id === expanded
                const isRenaming = renamingId === env.id
                return (
                  <div key={env.id}>
                    {/* Accordion header */}
                    <div
                      className={`flex items-center gap-3 px-5 py-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${isExpanded ? 'bg-slate-50 dark:bg-slate-800/40' : ''}`}
                      onClick={() => setExpanded(isExpanded ? '' : env.id)}>
                      {/* Active dot */}
                      <div className={`w-2 h-2 rounded-full shrink-0 transition-colors ${isActive ? 'bg-violet-500' : 'bg-slate-300 dark:bg-slate-600'}`} />

                      {/* Name / rename input */}
                      {isRenaming ? (
                        <input
                          ref={renameRef}
                          className="flex-1 text-sm font-medium bg-white dark:bg-slate-800 border border-violet-400 rounded px-2 py-0.5 text-slate-900 dark:text-slate-100 focus:outline-none"
                          value={renameVal}
                          onChange={e => setRenameVal(e.target.value)}
                          onBlur={commitRename}
                          onKeyDown={e => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') setRenamingId(null) }}
                          onClick={e => e.stopPropagation()}
                        />
                      ) : (
                        <span className="flex-1 text-sm font-medium text-slate-800 dark:text-slate-200 truncate">{env.name}</span>
                      )}

                      {/* Var count badge */}
                      {env.vars.filter(v => v.key.trim()).length > 0 && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 font-medium shrink-0">
                          {env.vars.filter(v => v.key.trim()).length} vars
                        </span>
                      )}

                      {/* Active badge / Use button */}
                      {isActive ? (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300 font-medium shrink-0">
                          Active
                        </span>
                      ) : (
                        <button
                          onClick={e => { e.stopPropagation(); onSetActive(env.id) }}
                          className="text-[10px] px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-violet-400 hover:text-violet-600 dark:hover:text-violet-300 transition-all font-medium shrink-0">
                          Use
                        </button>
                      )}

                      {/* Rename button */}
                      <button
                        onClick={e => { e.stopPropagation(); setRenamingId(env.id); setRenameVal(env.name) }}
                        className="w-6 h-6 flex items-center justify-center text-slate-300 dark:text-slate-600 hover:text-slate-500 dark:hover:text-slate-400 transition-colors rounded hover:bg-slate-100 dark:hover:bg-slate-700 shrink-0"
                        title="Rename">
                        <svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M7.5 1.5l2 2L3 10H1V8L7.5 1.5z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round"/></svg>
                      </button>

                      {/* Delete */}
                      <button
                        onClick={e => { e.stopPropagation(); deleteEnv(env.id) }}
                        className="w-6 h-6 flex items-center justify-center text-slate-300 dark:text-slate-600 hover:text-red-500 transition-colors rounded hover:bg-red-500/10 shrink-0"
                        title="Delete environment">
                        <svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M1 2.5h9M4 2.5V1.5h3v1M8.5 2.5l-.5 7h-5l-.5-7" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"/></svg>
                      </button>

                      {/* Chevron */}
                      <svg
                        width="12" height="12" viewBox="0 0 12 12" fill="none"
                        className={`text-slate-400 transition-transform duration-150 shrink-0 ${isExpanded ? 'rotate-180' : ''}`}>
                        <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                    </div>

                    {/* Accordion body */}
                    {isExpanded && (
                      <div className="px-5 pb-4 pt-2 bg-slate-50/50 dark:bg-slate-800/20 border-t border-slate-100 dark:border-slate-800/60">
                        {/* Column headers */}
                        {env.vars.length > 0 && (
                          <div className="flex gap-2 mb-1.5 px-0.5">
                            <div className="flex-1 text-[10px] font-semibold text-slate-400 uppercase tracking-widest">Variable</div>
                            <div className="flex-1 text-[10px] font-semibold text-slate-400 uppercase tracking-widest">Value</div>
                            <div className="w-6" />
                          </div>
                        )}
                        <div className="space-y-1.5">
                          {env.vars.map(v => (
                            <EnvRow
                              key={v.id}
                              v={v}
                              onChange={(id, field, val) => updateVar(env.id, id, field, val)}
                              onRemove={id => removeVar(env.id, id)}
                            />
                          ))}
                        </div>
                        <button
                          onClick={() => addVar(env.id)}
                          className="mt-2.5 text-xs px-3 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-slate-400 dark:text-slate-500 hover:border-violet-500 hover:text-violet-500 transition-all">
                          + Add Variable
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Footer hint */}
        <div className="border-t border-slate-200 dark:border-slate-800 px-5 py-3 shrink-0">
          <p className="text-xs text-slate-400 dark:text-slate-600">
            Use <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1 rounded text-slate-500 dark:text-slate-400">{'{{VAR_NAME}}'}</code> in any field to reference a variable
          </p>
        </div>
      </div>
    </div>
  )
}
