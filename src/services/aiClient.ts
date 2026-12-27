import { getEndpoint, type AppSettings } from './settings'

export interface ConnectionResult {
  ok: boolean
  latencyMs: number
  reply?: string
  error?: string
}

export function normalizeBaseUrl(input: string) {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw new Error('请输入完整的 Base URL，包含 https:// 或 http://。')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('请使用 HTTP(S) 地址，去掉账号、查询参数和锚点。')
  }
  const path = url.pathname.replace(/\/+$/, '').replace(/(?:\/+chat\/completions)+$/i, '').replace(/\/+$/, '')
  return url.origin + path
}

const hints: Record<number, string> = {
  400: '请检查模型名称及接口参数',
  401: '认证失败，请检查 API Key',
  402: '余额不足，请检查服务平台的 API 余额',
  403: '访问受限，请检查密钥权限',
  404: '未找到接口或模型，请检查 Base URL 及模型名称',
  429: '请求过于频繁或额度不足',
}

function responseError(raw: string, key: string) {
  let data
  try { data = JSON.parse(raw) } catch { /* 有些网关仅返回文本。 */ }
  const detail = data?.error?.message ?? data?.message ?? data?.error ?? (data ? '' : raw)
  if (typeof detail !== 'string') return ''
  return (key ? detail.replaceAll(key, '••••') : detail).trim().slice(0, 350)
}

function httpError(response: Response, raw: string, key: string) {
  const hint = hints[response.status] ?? response.statusText
  return new Error([`HTTP ${response.status}`, hint, responseError(raw, key)].filter(Boolean).join(' · '))
}

const networkError = '请求失败，浏览器无法读取响应。请检查网络、地址、HTTPS 证书及服务端跨域（CORS）设置。'

export async function testApiConnection(settings: AppSettings, signal?: AbortSignal): Promise<ConnectionResult> {
  const start = performance.now()
  const elapsed = () => Math.round(performance.now() - start)
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, 20000)
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort)
  const key = settings.apiKey.trim()
  const redact = (s: string) => key ? s.replaceAll(key, '••••') : s
  try {
    const base = normalizeBaseUrl(settings.apiBaseUrl)
    const model = settings.chatModel.trim()
    if (!model) throw new Error('请填写解析模型名称。')
    const response = await fetch(base + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { Authorization: 'Bearer ' + key } : {}),
      },
      body: JSON.stringify({
        model, messages: [{ role: 'user', content: 'Reply with OK.' }], max_tokens: 16,
        // 仅在官方 Flash 连通性测试时关闭思考，避免 16 个 token 用完仍没有正文。
        ...((base === 'https://api.deepseek.com' || base === 'https://api.deepseek.com/v1') && model === 'deepseek-flash'
          ? { thinking: { type: 'disabled' } } : {}),
      }),
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    })
    const raw = await response.text()
    if (!response.ok) throw httpError(response, raw, key)
    let data
    try { data = JSON.parse(raw) } catch { /* 下面统一报告异常响应。 */ }
    const reply = data?.choices?.[0]?.message?.content
    if (typeof reply !== 'string' || !reply.trim()) {
      throw new Error(responseError(raw, key) || '服务未返回有效的 choices[0].message.content，请检查接口与模型兼容性。')
    }
    return { ok: true, latencyMs: elapsed(), reply: redact(reply.trim()) }
  } catch (error) {
    const message = controller.signal.aborted
      ? (signal?.aborted ? '测试已取消。' : '等待超过 20 秒，请检查网络或服务状态。')
      : error instanceof TypeError
        ? networkError
        : error instanceof Error ? error.message : '未知的连接错误。'
    return { ok: false, latencyMs: elapsed(), error: redact(message) }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface StreamCallbacks {
  onChunk: (deltaContent: string, deltaReasoning?: string) => void
  onDone: (fullContent: string, fullReasoning?: string) => void
  onError: (err: Error) => void
}

export async function streamChatCompletion(
  settings: AppSettings, messages: ChatMessage[], callbacks: StreamCallbacks, signal?: AbortSignal,
): Promise<void> {
  const key = settings.apiKey.trim()
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let content = ''
  let reasoning = ''
  let finished = false

  function consume(line: string) {
    if (!line.startsWith('data:')) return false
    const payload = line.slice(5).trim()
    if (!payload) return false
    if (payload === '[DONE]') return true

    let event
    try { event = JSON.parse(payload) }
    catch { throw new Error('流式响应中的 JSON 不完整或格式错误，请重试。') }
    if (event?.error) throw new Error(responseError(payload, key) || '模型服务返回错误。')
    const choice = event?.choices?.[0]
    if (!choice) return false
    const { content: token, reasoning_content: thought } = choice.delta ?? {}
    const text = typeof token === 'string' ? token : ''
    const extra = typeof thought === 'string' ? thought : ''
    if (text || extra) {
      content += text
      reasoning += extra
      callbacks.onChunk(text, extra || undefined)
    }
    if (choice.finish_reason === 'length') throw new Error('模型输出超过长度限制，未保存不完整的内容。')
    if (choice.finish_reason === 'content_filter') throw new Error('服务端过滤了本次回复。')
    if (choice.finish_reason === 'stop') finished = true
    return false
  }

  try {
    if (signal?.aborted) return
    if (!key) throw new Error('请先在设置中填写 API Key。')
    const model = settings.chatModel.trim()
    if (!model) throw new Error('请先填写解析模型名称。')
    const response = await fetch(normalizeBaseUrl(settings.apiBaseUrl) + '/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({ model, messages, stream: true }),
      signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
    })
    if (!response.ok) throw httpError(response, await response.text(), key)
    if (!response.body) throw new Error('服务未返回可读取的数据流。')

    reader = response.body.getReader()
    const decoder = new TextDecoder()
    let pending = ''
    // TextDecoder 保留分包的 UTF-8 字符，pending 保留跨包的 SSE 行。
    read: while (!signal?.aborted) {
      const { value, done } = await reader.read()
      if (signal?.aborted) return
      pending += decoder.decode(value, { stream: !done })
      const lines = pending.split(/\r\n|[\r\n]/)
      pending = done ? '' : lines.pop()!
      for (const line of lines) {
        if (signal?.aborted) return
        if (consume(line)) {
          finished = true
          break read
        }
      }
      if (done) break
    }
    if (signal?.aborted) return
    if (!finished) throw new Error('未收到流式结束标记，请检查接口是否支持 SSE，或重试。')
    if (!content.trim()) throw new Error('模型没有返回正文，请重试或更换模型。')
    callbacks.onDone(content, reasoning || undefined)
  } catch (cause) {
    if (signal?.aborted || (cause instanceof Error && cause.name === 'AbortError')) return
    callbacks.onError(cause instanceof TypeError ? new Error(networkError)
      : cause instanceof Error ? cause : new Error('读取流式回复失败。'))
  } finally {
    if (reader) {
      void reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  }
}

type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
export type CompletionMessage = ChatMessage | { role: 'user'; content: ContentPart[] }

export async function requestChatCompletion(
  settings: AppSettings, messages: CompletionMessage[], kind: 'chat' | 'vision' = 'chat', signal?: AbortSignal,
): Promise<string> {
  const { base, key, model } = getEndpoint(settings, kind)
  if (!model) throw new Error('请先填写模型名称。')
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.throwIfAborted()
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, 120000)
  try {
    const response = await fetch(normalizeBaseUrl(base) + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key && { Authorization: 'Bearer ' + key }) },
      body: JSON.stringify({ model, messages, stream: false }),
      signal: controller.signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
    })
    const raw = await response.text()
    if (!response.ok) throw httpError(response, raw, key)
    let data
    try { data = JSON.parse(raw) } catch { throw new Error('接口未返回有效 JSON，请检查服务地址。') }
    const choice = data?.choices?.[0]
    if (choice?.finish_reason === 'length') throw new Error('模型输出被截断，请缩小每批内容或更换模型。')
    const content = choice?.message?.content
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error(responseError(raw, key) || '模型没有返回可用正文。')
    }
    return content.trim()
  } catch (cause) {
    signal?.throwIfAborted()
    if (controller.signal.aborted) throw new Error('请求超过 120 秒，请重试。')
    if (cause instanceof TypeError) throw new Error(networkError)
    throw cause
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

export function imageMessage(url: string, text: string): CompletionMessage {
  return { role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url } }] }
}

export async function testVisionConnection(settings: AppSettings, signal?: AbortSignal): Promise<ConnectionResult> {
  const start = performance.now()
  const latencyMs = () => Math.round(performance.now() - start)
  const { key } = getEndpoint(settings, 'vision')
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const context = canvas.getContext('2d')!
    const color = Math.random() < 0.5 ? '红色' : '蓝色'
    context.fillStyle = color === '红色' ? '#ff0000' : '#0000ff'
    context.fillRect(0, 0, 128, 128)
    const reply = await requestChatCompletion(settings, [
      imageMessage(canvas.toDataURL('image/png'), '请只用中文回答这张纯色图片是什么颜色。'),
    ], 'vision', signal)
    const safe = key ? reply.replaceAll(key, '••••') : reply
    if (!reply.includes(color[0])) {
      return { ok: false, latencyMs: latencyMs(), error: '视觉测试未通过。测试图为' + color + '，模型回复为「' + safe + '」。' }
    }
    return { ok: true, latencyMs: latencyMs(), reply: '测试图为' + color + '，模型回复为「' + safe + '」。' }
  } catch (e) {
    return { ok: false, latencyMs: latencyMs(), error: e instanceof Error ? e.message : '视觉测试失败。' }
  }
}
