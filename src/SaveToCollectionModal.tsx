import { useState } from 'react'
import type { Collection, CollectionRequest, FormState } from './types'

interface Props {
  form: FormState
  collections: Collection[]
  onSave: (updated: Collection[]) => void
  onClose: () => void
}

export function SaveToCollectionModal({ form, collections, onSave, onClose }: Props) {
  const [name, setName] = useState(() => {
    if (!form.url) return 'New Request'
    try {
      const u = new URL(form.url)
      const last = u.pathname.split('/').filter(Boolean).pop()
      return last || u.hostname || form.url
    } catch { return form.url }
  })
  const [colId, setColId] = useState(() => collections[0]?.id || '__new__')
  const [newColName, setNewColName] = useState('New Collection')

  const save = () => {
    const req: CollectionRequest = {
      id: `req-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name: name.trim() || 'Request',
      form,
      createdAt: Date.now(),
    }
    if (colId === '__new__') {
      const col: Collection = {
        id: `col-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        name: newColName.trim() || 'New Collection',
        requests: [req],
        createdAt: Date.now(),
      }
      onSave([...collections, col])
    } else {
      onSave(collections.map(c => c.id !== colId ? c : { ...c, requests: [...c.requests, req] }))
    }
    onClose()
  }

  const inputCls = "w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-slate-200 focus:outline-none focus:border-violet-500 transition-colors"

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white dark:bg-[#0f1219] rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl p-6 w-full max-w-sm space-y-4">
        <div>
          <h3 className="font-semibold text-slate-900 dark:text-white text-sm">Save to Collection</h3>
          <p className="text-xs text-slate-500 dark:text-slate-500 mt-0.5">Save this request for reuse</p>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Request name</label>
            <input autoFocus className={inputCls} value={name} onChange={e => setName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') onClose() }} />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Collection</label>
            <div className="relative">
              <select className={inputCls + ' appearance-none pr-8 cursor-pointer'} value={colId} onChange={e => setColId(e.target.value)}>
                {collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                <option value="__new__">+ New Collection…</option>
              </select>
              <svg className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" width="10" height="10" viewBox="0 0 10 10" fill="none">
                <path d="M1.5 3.5l3.5 3 3.5-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
          </div>

          {colId === '__new__' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Collection name</label>
              <input className={inputCls} value={newColName} onChange={e => setNewColName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') onClose() }} />
            </div>
          )}
        </div>

        <div className="flex gap-2 pt-1">
          <button onClick={onClose}
            className="flex-1 px-4 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">
            Cancel
          </button>
          <button onClick={save}
            className="flex-1 px-4 py-2 text-sm bg-violet-600 hover:bg-violet-500 text-white rounded-lg font-medium transition-colors">
            Save
          </button>
        </div>
      </div>
    </div>
  )
}
