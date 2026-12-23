// The one place that talks HTTP to the Bam server. Written for Chromium 53: no AbortController
// (it does not exist there and fetch ignores `signal`), so a timeout is a race, not a cancel.
import type { StreamRef } from './types'

let base = ''

/**
 * Pages are served by the Bam server itself, so paths are used as they are. Only a page that
 * lives somewhere else (a packaged television app) sets the server's address here.
 */
export function setServer(address: string): void {
  base = address.replace(/\/+$/, '')
}

/** A path from the API ("/img?u=...", "/live/c/...") as an address this page can load. "" stays "". */
export function serverUrl(path: string): string {
  if (!path) return ''
  return /^https?:\/\//.test(path) ? path : base + path
}

/** The server answered with an error. `message` is its Turkish sentence, ready to show. */
export class ApiError extends Error {
  readonly status: number
  readonly body: unknown
  constructor(status: number, message: string, body: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

/**
 * 409 with code "taken": another screen has the provider connection. Stop retrying, say so
 * ("{by.name} başka ekranda açıldı") and offer "Burada devam et", which starts with a new token.
 */
export class TakenError extends ApiError {
  readonly by: StreamRef | null
  constructor(message: string, body: unknown, by: StreamRef | null) {
    super(409, message, body)
    this.name = 'TakenError'
    this.by = by
  }
}

/** The server did not answer at all: "Sunucuya ulaşılamıyor". */
export class OfflineError extends Error {
  constructor() {
    super('Sunucuya ulaşılamıyor')
    this.name = 'OfflineError'
  }
}

/** Turns an error answer into the right error object. Also used by players that fetch streams themselves. */
export function errorFromAnswer(status: number, body: unknown): ApiError {
  const record = (body && typeof body === 'object' ? body : {}) as { error?: unknown; code?: unknown; by?: unknown }
  const message = typeof record.error === 'string' && record.error ? record.error : `Sunucu hatası (${status})`
  // /api/tv/install also answers 409, for another reason: only the code says "taken".
  if (status === 409 && record.code === 'taken') {
    return new TakenError(message, body, record.by && typeof record.by === 'object' ? (record.by as StreamRef) : null)
  }
  return new ApiError(status, message, body)
}

export interface RequestOptions {
  /** Milliseconds before the request counts as failed. Default 15 s; setup and sync pass more. */
  timeout?: number
}

type Query = Record<string, string | number | boolean | undefined | null>

function withQuery(path: string, query?: Query): string {
  if (!query) return path
  const parts: string[] = []
  for (const key of Object.keys(query)) {
    const value = query[key]
    if (value === undefined || value === null || value === false || value === '') continue
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value === true ? '1' : String(value))}`)
  }
  return parts.length ? `${path}${path.indexOf('?') < 0 ? '?' : '&'}${parts.join('&')}` : path
}

function request<T>(method: 'GET' | 'POST', path: string, body: unknown, options?: RequestOptions): Promise<T> {
  const init: RequestInit = { method, cache: 'no-store' }
  if (method === 'POST') {
    init.headers = { 'content-type': 'application/json' }
    init.body = JSON.stringify(body ?? {})
  }
  const timeout = options?.timeout ?? 15000
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new OfflineError())
    }, timeout)
    const finish = (run: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      run()
    }
    fetch(base + path, init)
      .then((res) =>
        res.text().then((text) => {
          let data: unknown = null
          try {
            data = text ? JSON.parse(text) : null
          } catch {
            data = null
          }
          if (res.ok) finish(() => resolve(data as T))
          else finish(() => reject(errorFromAnswer(res.status, data)))
        }),
      )
      .catch(() => finish(() => reject(new OfflineError())))
  })
}

export function get<T>(path: string, query?: Query, options?: RequestOptions): Promise<T> {
  return request<T>('GET', withQuery(path, query), undefined, options)
}

export function post<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
  return request<T>('POST', path, body, options)
}
