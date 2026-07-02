import type { FormState, EnvVar } from './types'

const VAR_RE = /\{\{([^}]+)\}\}/g

export function interpolate(text: string, vars: Record<string, string>): string {
  if (!text.includes('{{')) return text
  return text.replace(VAR_RE, (_, key) => {
    const k = key.trim()
    return k in vars ? vars[k] : `{{${key}}}`
  })
}

export function hasUnresolved(text: string, vars: Record<string, string>): boolean {
  if (!text.includes('{{')) return false
  VAR_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = VAR_RE.exec(text)) !== null) {
    if (!(m[1].trim() in vars)) return true
  }
  return false
}

export function envToRecord(vars: EnvVar[]): Record<string, string> {
  return Object.fromEntries(vars.filter(v => v.key.trim()).map(v => [v.key.trim(), v.value]))
}

export function resolveForm(form: FormState, vars: Record<string, string>): FormState {
  if (Object.keys(vars).length === 0) return form
  const i = (s: string) => interpolate(s, vars)
  return {
    ...form,
    url: i(form.url),
    bearerToken: i(form.bearerToken),
    basicUser: i(form.basicUser),
    basicPass: i(form.basicPass),
    apiKeyName: i(form.apiKeyName),
    apiKeyValue: i(form.apiKeyValue),
    body: i(form.body),
    headers: form.headers.map(h => ({ ...h, key: i(h.key), value: i(h.value) })),
    queryParams: form.queryParams.map(p => ({ ...p, key: i(p.key), value: i(p.value) })),
    options: { ...form.options, userAgent: i(form.options.userAgent), outputFile: i(form.options.outputFile) },
  }
}

export function collectUnresolved(form: FormState, vars: Record<string, string>): string[] {
  const unresolved = new Set<string>()
  const check = (text: string) => {
    if (!text.includes('{{')) return
    VAR_RE.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = VAR_RE.exec(text)) !== null) {
      const k = m[1].trim()
      if (!(k in vars)) unresolved.add(k)
    }
  }
  check(form.url)
  check(form.bearerToken); check(form.basicUser); check(form.basicPass)
  check(form.apiKeyName); check(form.apiKeyValue)
  check(form.body)
  check(form.options.userAgent); check(form.options.outputFile)
  form.headers.forEach(h => { check(h.key); check(h.value) })
  form.queryParams.forEach(p => { check(p.key); check(p.value) })
  return [...unresolved]
}
