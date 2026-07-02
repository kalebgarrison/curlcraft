import { useState, useRef } from 'react'
import type { Collection, FormState } from './types'
import { exportToPostman, importCollection } from './collections'

const METHOD_BADGE: Record<string, string> = {
  GET:     'text-emerald-600 dark:text-emerald-400',
  POST:    'text-blue-600 dark:text-blue-400',
  PUT:     'text-amber-600 dark:text-amber-400',
  PATCH:   'text-orange-600 dark:text-orange-400',
  DELETE:  'text-red-600 dark:text-red-400',
  HEAD:    'text-purple-600 dark:text-purple-400',
  OPTIONS: 'text-cyan-600 dark:text-cyan-400',
}

interface Props {
  collections: Collection[]
  onChange: (cols: Collection[]) => void
  onLoad: (form: FormState) => void
  onClose: () => void
}

export function CollectionsSidebar({ collections, onChange, onLoad, onClose }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(collections.slice(0, 1).map(c => c.id)))
  const [renamingCol, setRenamingCol] = useState<string | null>(null)
  const [renamingReq, setRenamingReq] = useState<{ colId: string; reqId: string } | null>(null)
  const [renameVal, setRenameVal] = useState('')
  const [dragSrc, setDragSrc] = useState<{ colId: string; reqIdx: number } | null>(null)
  const [dragOver, setDragOver] = useState<{ colId: string; reqIdx: number } | null>(null)
  const importRef = useRef<HTMLInputElement>(null)

  const toggle = (id: string) =>
    setExpanded(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s })

  const createCollection = () => {
    const name = `Collection ${collections.length + 1}`
    const col: Collection = {
      id: `col-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name, requests: [], createdAt: Date.now(),
    }
    onChange([...collections, col])
    setExpanded(prev => new Set([...prev, col.id]))
    setRenamingCol(col.id)
    setRenameVal(name)
  }

  const commitRenameCol = (id: string) => {
    onChange(collections.map(c => c.id === id ? { ...c, name: renameVal.trim() || c.name } : c))
    setRenamingCol(null)
  }

  const commitRenameReq = (colId: string, reqId: string) => {
    onChange(collections.map(c => c.id !== colId ? c : {
      ...c, requests: c.requests.map(r => r.id !== reqId ? r : { ...r, name: renameVal.trim() || r.name })
    }))
    setRenamingReq(null)
  }

  const deleteCollection = (id: string) => onChange(collections.filter(c => c.id !== id))

  const deleteRequest = (colId: string, reqId: string) =>
    onChange(collections.map(c => c.id !== colId ? c : { ...c, requests: c.requests.filter(r => r.id !== reqId) }))

  const doExport = (col: Collection) => {
    const blob = new Blob([exportToPostman(col)], { type: 'application/json' })
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(blob),
      download: `${col.name.replace(/[^a-z0-9]/gi, '_')}.postman_collection.json`,
    })
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = ev => {
      const col = importCollection(ev.target?.result as string)
      if (!col) return
      const id = collections.some(c => c.id === col.id)
        ? `col-${Date.now()}-${Math.random().toString(36).slice(2)}` : col.id
      const imported = { ...col, id }
      onChange([...collections, imported])
      setExpanded(prev => new Set([...prev, id]))
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  const handleDrop = (colId: string, targetIdx: number) => {
    if (!dragSrc || dragSrc.colId !== colId) return
    const col = collections.find(c => c.id === colId)
    if (!col) return
    const reqs = [...col.requests]
    const [moved] = reqs.splice(dragSrc.reqIdx, 1)
    reqs.splice(targetIdx, 0, moved)
    onChange(collections.map(c => c.id !== colId ? c : { ...c, requests: reqs }))
    setDragSrc(null); setDragOver(null)
  }

  return (
    <div className="fixed inset-0 z-50 flex">
      {/* Panel */}
      <div className="w-full max-w-[280px] bg-white dark:bg-[#0f1219] border-r border-slate-200 dark:border-slate-700 flex flex-col shadow-2xl overflow-hidden">

        {/* Header */}
        <div className="flex items-center gap-2 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="text-violet-500 shrink-0">
            <path d="M1 3.5a1 1 0 011-1h3.17a1 1 0 01.71.29l.83.83A1 1 0 007.42 4H12a1 1 0 011 1v6a1 1 0 01-1 1H2a1 1 0 01-1-1V3.5z"
              stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
          </svg>
          <span className="font-semibold text-sm text-slate-900 dark:text-white flex-1">Collections</span>

          {/* Import */}
          <button onClick={() => importRef.current?.click()} title="Import collection"
            className="p-1.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
              <path d="M6.5 1.5v7M3.5 6l3 3 3-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
              <path d="M1.5 10.5h10" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
            </svg>
          </button>

          {/* New collection */}
          <button onClick={createCollection} title="New collection"
            className="p-1.5 rounded text-slate-400 hover:text-violet-600 dark:hover:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-900/20 transition-colors">
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
              <path d="M6.5 1.5v10M1.5 6.5h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </button>

          {/* Close */}
          <button onClick={onClose}
            className="p-1.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-lg leading-none">
            ×
          </button>
        </div>

        <input ref={importRef} type="file" accept=".json" className="hidden" onChange={handleImport} />

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {collections.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-52 gap-3 text-slate-400 dark:text-slate-600 px-4 text-center">
              <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
                <path d="M4 10a2 2 0 012-2h9.17a2 2 0 011.42.59l1.65 1.65A2 2 0 0019.66 11H34a2 2 0 012 2v18a2 2 0 01-2 2H6a2 2 0 01-2-2V10z"
                  stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
              </svg>
              <div>
                <div className="text-sm font-medium mb-1 text-slate-500 dark:text-slate-400">No collections yet</div>
                <div className="text-xs mb-3">Save requests to organize your API calls</div>
                <button onClick={createCollection}
                  className="text-xs px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-medium transition-colors">
                  New collection
                </button>
              </div>
            </div>
          ) : (
            <div className="py-1">
              {collections.map(col => {
                const isExp = expanded.has(col.id)
                const isRenCol = renamingCol === col.id
                return (
                  <div key={col.id} className="border-b border-slate-100 dark:border-slate-800/60 last:border-0">

                    {/* Collection row */}
                    <div className="group flex items-center gap-1.5 px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer select-none"
                      onClick={() => { if (!isRenCol) toggle(col.id) }}>
                      <svg width="9" height="9" viewBox="0 0 9 9" fill="none"
                        className={`text-slate-400 shrink-0 transition-transform duration-150 ${isExp ? 'rotate-90' : ''}`}>
                        <path d="M2.5 1.5l4 3-4 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                      <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0">
                        <path d="M1 3a1 1 0 011-1h2.59a1 1 0 01.7.29l.83.83A1 1 0 006.83 3.4H11a1 1 0 011 1V10a1 1 0 01-1 1H2a1 1 0 01-1-1V3z"
                          fill="#f59e0b" fillOpacity=".25" stroke="#f59e0b" strokeWidth="1.1"/>
                      </svg>

                      {isRenCol ? (
                        <input autoFocus
                          className="flex-1 min-w-0 text-xs font-medium bg-white dark:bg-slate-800 border border-violet-400 rounded px-1.5 py-0.5 text-slate-900 dark:text-slate-100 focus:outline-none"
                          value={renameVal}
                          onChange={e => setRenameVal(e.target.value)}
                          onBlur={() => commitRenameCol(col.id)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') commitRenameCol(col.id)
                            if (e.key === 'Escape') setRenamingCol(null)
                          }}
                          onClick={e => e.stopPropagation()}
                        />
                      ) : (
                        <span className="flex-1 min-w-0 text-xs font-semibold text-slate-700 dark:text-slate-300 truncate">{col.name}</span>
                      )}

                      {col.requests.length > 0 && !isRenCol && (
                        <span className="text-[10px] text-slate-400 dark:text-slate-600 shrink-0">{col.requests.length}</span>
                      )}

                      {!isRenCol && (
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                          onClick={e => e.stopPropagation()}>
                          <Btn title="Export" onClick={() => doExport(col)}>
                            <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M5 1v5.5M2.5 4l2.5 3 2.5-3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/><path d="M1 8.5h8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>
                          </Btn>
                          <Btn title="Rename" onClick={() => { setRenamingCol(col.id); setRenameVal(col.name) }}>
                            <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M7 1l2 2-5.5 5.5H1V7L7 1z" stroke="currentColor" strokeWidth="1" strokeLinejoin="round"/></svg>
                          </Btn>
                          <Btn title="Delete" danger onClick={() => deleteCollection(col.id)}>
                            <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M1.5 2.5h7M3.5 2.5V1.5h3v1M7.5 2.5l-.5 6h-4l-.5-6" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round"/></svg>
                          </Btn>
                        </div>
                      )}
                    </div>

                    {/* Requests */}
                    {isExp && (
                      <div className="bg-slate-50/50 dark:bg-slate-900/20">
                        {col.requests.length === 0 && (
                          <p className="pl-9 pr-3 py-2 text-[11px] text-slate-400 dark:text-slate-600">No requests yet</p>
                        )}
                        {col.requests.map((req, idx) => {
                          const isRenReq = renamingReq?.colId === col.id && renamingReq.reqId === req.id
                          const isDragOver = dragOver?.colId === col.id && dragOver.reqIdx === idx
                          const isDragging = dragSrc?.colId === col.id && dragSrc.reqIdx === idx
                          return (
                            <div key={req.id}
                              draggable
                              onDragStart={() => setDragSrc({ colId: col.id, reqIdx: idx })}
                              onDragOver={e => { e.preventDefault(); setDragOver({ colId: col.id, reqIdx: idx }) }}
                              onDragLeave={() => setDragOver(null)}
                              onDrop={e => { e.preventDefault(); handleDrop(col.id, idx) }}
                              onDragEnd={() => { setDragSrc(null); setDragOver(null) }}
                              onClick={() => { if (!isRenReq) onLoad(req.form) }}
                              className={`group flex items-center gap-1.5 pl-6 pr-2 py-1.5 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/50 transition-colors select-none
                                ${isDragOver ? 'border-t-2 border-violet-500' : 'border-t border-transparent'}
                                ${isDragging ? 'opacity-40' : ''}`}>
                              {/* Drag handle */}
                              <span className="opacity-0 group-hover:opacity-100 text-slate-300 dark:text-slate-700 cursor-grab shrink-0 text-base leading-none">
                                ⠿
                              </span>
                              {/* Method */}
                              <span className={`text-[9px] font-bold font-mono shrink-0 w-[38px] ${METHOD_BADGE[req.form.method] ?? 'text-slate-500'}`}>
                                {req.form.method}
                              </span>
                              {/* Name */}
                              {isRenReq ? (
                                <input autoFocus
                                  className="flex-1 min-w-0 text-xs bg-white dark:bg-slate-800 border border-violet-400 rounded px-1.5 py-0.5 text-slate-900 dark:text-slate-100 focus:outline-none"
                                  value={renameVal}
                                  onChange={e => setRenameVal(e.target.value)}
                                  onBlur={() => commitRenameReq(col.id, req.id)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') commitRenameReq(col.id, req.id)
                                    if (e.key === 'Escape') setRenamingReq(null)
                                  }}
                                  onClick={e => e.stopPropagation()}
                                />
                              ) : (
                                <span className="flex-1 min-w-0 text-xs text-slate-600 dark:text-slate-400 truncate">{req.name}</span>
                              )}
                              {!isRenReq && (
                                <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                                  onClick={e => e.stopPropagation()}>
                                  <Btn title="Rename" onClick={() => { setRenamingReq({ colId: col.id, reqId: req.id }); setRenameVal(req.name) }}>
                                    <svg width="9" height="9" viewBox="0 0 9 9" fill="none"><path d="M6.5 1l1.5 1.5L3.5 7H2V5.5L6.5 1z" stroke="currentColor" strokeWidth="1" strokeLinejoin="round"/></svg>
                                  </Btn>
                                  <Btn title="Delete" danger onClick={() => deleteRequest(col.id, req.id)}>
                                    <svg width="9" height="9" viewBox="0 0 9 9" fill="none"><path d="M1 1l7 7M8 1L1 8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>
                                  </Btn>
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-200 dark:border-slate-800 px-4 py-3 shrink-0">
          <p className="text-[11px] text-slate-400 dark:text-slate-600">
            Click a request to load it · drag to reorder
          </p>
        </div>
      </div>

      {/* Backdrop */}
      <div className="flex-1 bg-black/30 backdrop-blur-sm" onClick={onClose} />
    </div>
  )
}

// Small icon button used in the sidebar
function Btn({ title, danger, onClick, children }: {
  title: string; danger?: boolean; onClick: () => void; children: React.ReactNode
}) {
  return (
    <button title={title} onClick={onClick}
      className={`p-1 rounded transition-colors ${
        danger
          ? 'text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20'
          : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
      }`}>
      {children}
    </button>
  )
}
