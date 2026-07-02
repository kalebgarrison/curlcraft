export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'
export type ContentType = 'application/json' | 'application/x-www-form-urlencoded' | 'multipart/form-data' | 'text/plain'
export type AuthType = 'none' | 'bearer' | 'basic' | 'apikey'
export type ApiKeyLocation = 'header' | 'query'

export interface Options {
  followRedirects: boolean
  verbose: boolean
  silent: boolean
  insecure: boolean
  timeout: string
  maxRedirs: string
  outputFile: string
  userAgent: string
  compressed: boolean
  includeHeaders: boolean
}

export interface KeyValue {
  id: number
  key: string
  value: string
}

export type MultipartFieldType = 'text' | 'file'

export interface MultipartField {
  id: number
  name: string
  type: MultipartFieldType
  // text fields
  value: string
  // file fields
  filename: string
  mimeType: string
}

export interface UrlEncodeField {
  id: number
  key: string
  value: string
}

export interface FormState {
  method: HttpMethod
  url: string
  headers: KeyValue[]
  queryParams: KeyValue[]
  body: string
  contentType: ContentType
  multipartFields: MultipartField[]
  urlEncodeFields: UrlEncodeField[]
  authType: AuthType
  bearerToken: string
  basicUser: string
  basicPass: string
  apiKeyName: string
  apiKeyValue: string
  apiKeyLocation: ApiKeyLocation
  options: Options
}

export interface HistoryEntry {
  id: string
  timestamp: number
  url: string
  method: HttpMethod
  curl: string
  form: FormState
}

export interface Preset {
  id: string
  name: string
  form: FormState
}

export interface EnvVar {
  id: number
  key: string
  value: string
}

export interface Environment {
  id: string
  name: string
  vars: EnvVar[]
}

export interface CollectionRequest {
  id: string
  name: string
  form: FormState
  createdAt: number
}

export interface Collection {
  id: string
  name: string
  requests: CollectionRequest[]
  createdAt: number
}
