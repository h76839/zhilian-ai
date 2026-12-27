import { useEffect, useRef, useState, type FormEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import guide from '../../docs/deepseek.md?raw'
import settingsExample from '../../docs/screenshots/deepseek-settings.png'
import { Modal } from '../components/Modal'
import { BookOpen, Palette } from 'lucide-react'
import { ReadingControls } from '../components/ReadingControls'
import { BackupCard } from '../components/BackupControls'
import { AlertCircle, Bot, Check, CircleCheck, Eye, EyeOff, Info, LoaderCircle, Plug, Save, SlidersHorizontal } from 'lucide-react'
import { normalizeBaseUrl, testApiConnection, testVisionConnection, type ConnectionResult } from '../services/aiClient'
import { getVisionModel, loadSettings, saveSettings, type AppSettings } from '../services/settings'

const modes = [
  ['manual', '手动点击解析'],
  ['on_wrong', '仅答错自动解析'],
  ['always', '每题自动解析'],
] as const

export function Settings() {
  const [values, setValues] = useState(loadSettings)
  const [threshold, setThreshold] = useState(String(values.removeWrongAfterCorrect))
  const [guideOpen, setGuideOpen] = useState(false)
  const [visible, setVisible] = useState(false)
  const [visionVisible, setVisionVisible] = useState(false)
  const [testing, setTesting] = useState<'chat' | 'vision'>()
  const [target, setTarget] = useState<'chat' | 'vision'>('chat')
  const [result, setResult] = useState<ConnectionResult>()
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])

  function edit(change: Partial<AppSettings>) {
    if (pending.current) {
      pending.current.abort()
      pending.current = null
      setTesting(undefined)
    }
    setResult(undefined)
    setSaved(false)
    setError('')
    setValues(old => ({ ...old, ...change }))
  }

  function save(event: FormEvent) {
    event.preventDefault()
    setSaved(false)
    setError('')
    const count = Number(threshold)
    if (!Number.isSafeInteger(count) || count < 1) return setError('移出阈值必须是正整数。')
    if (!values.chatModel.trim()) return setError('请填写解析模型名称。')
    let apiBaseUrl: string
    let visionBaseUrl = ''
    try {
      apiBaseUrl = normalizeBaseUrl(values.apiBaseUrl)
      if (values.visionBaseUrl?.trim()) visionBaseUrl = normalizeBaseUrl(values.visionBaseUrl)
    }
    catch (e) { return setError((e as Error).message) }
    const settings = {
      ...values, apiBaseUrl, apiKey: values.apiKey.trim(), chatModel: values.chatModel.trim(),
      visionBaseUrl, visionApiKey: values.visionApiKey?.trim() ?? '',
      visionModel: values.visionModel.trim(), removeWrongAfterCorrect: count,
    }
    try {
      saveSettings(settings)
      setValues(settings)
      setThreshold(String(count))
      setSaved(true)
    } catch {
      setError('无法保存设置，请检查浏览器本地存储权限和剩余空间。')
    }
  }

  async function test(kind: 'chat' | 'vision') {
    const controller = new AbortController()
    pending.current = controller
    setResult(undefined)
    setTesting(kind)
    setTarget(kind)
    setError('')
    const response = await (kind === 'vision' ? testVisionConnection : testApiConnection)(values, controller.signal)
    if (controller.signal.aborted) return
    pending.current = null
    setResult(response)
    setTesting(undefined)
  }

  return <>
  <form onSubmit={save} className="settings-form" autoComplete="off">
    <section className="panel">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-heading mb-0"><Bot/>AI 接口配置</h2>
        <button type="button" className="flex items-center gap-2 rounded-xl bg-ai-bg px-3 py-2 text-sm font-semibold text-ai-text"
          onClick={() => setGuideOpen(true)}>
          <BookOpen size={16}/>DeepSeek 新手教程
        </button>
      </div>
      <div className="field-grid">
        <label>Base URL
          <input required inputMode="url" spellCheck={false} autoCapitalize="none" value={values.apiBaseUrl}
            onChange={e => edit({ apiBaseUrl: e.target.value })} placeholder="https://api.openai.com/v1"/>
        </label>
        <div>
          <label htmlFor="api-key">API Key</label>
          <div className="relative">
            <input id="api-key" type={visible ? 'text' : 'password'} className="pr-12" value={values.apiKey}
              autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="输入 API Key"
              onChange={e => edit({ apiKey: e.target.value })}/>
            <button type="button" className="eye" aria-label={visible ? '隐藏密钥' : '显示密钥'}
              onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
          </div>
        </div>
        <label>解析模型 <span>Chat Model</span>
          <input required value={values.chatModel} autoCapitalize="none" spellCheck={false}
            onChange={e => edit({ chatModel: e.target.value })} placeholder="gpt-4o-mini"/>
        </label>
        <label>识图 / 拆题模型 <span>Vision Model · 可选</span>
          <input value={values.visionModel} spellCheck={false} autoCapitalize="none"
            onChange={e => edit({ visionModel: e.target.value })}
            placeholder={'留空使用 ' + (getVisionModel(values) || '解析模型')}/>
        </label>
      </div>
      <details className="mt-5 rounded-xl border border-line bg-canvas p-4">
        <summary className="cursor-pointer text-sm font-semibold text-brand">独立视觉接口（可选）</summary>
        <p className="mt-2 text-[13px] leading-6 text-muted">地址、密钥和模型留空时分别复用主接口设置。单独填写视觉地址而留空密钥时，主密钥也会发给视觉服务。</p>
        <div className="field-grid mt-4">
          <label>视觉 Base URL
            <input value={values.visionBaseUrl ?? ''} inputMode="url" spellCheck={false} autoCapitalize="none"
              placeholder="留空复用主接口地址" onChange={e => edit({ visionBaseUrl: e.target.value })}/>
          </label>
          <div>
            <label htmlFor="vision-key">视觉 API Key</label>
            <div className="relative">
              <input id="vision-key" type={visionVisible ? 'text' : 'password'} className="pr-12"
                value={values.visionApiKey ?? ''} autoComplete="off" autoCapitalize="none" spellCheck={false}
                placeholder="留空复用主接口密钥" onChange={e => edit({ visionApiKey: e.target.value })}/>
              <button type="button" className="eye" aria-label={visionVisible ? '隐藏视觉密钥' : '显示视觉密钥'}
                onClick={() => setVisionVisible(!visionVisible)}>{visionVisible ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
            </div>
          </div>
        </div>
      </details>
      <p className="mt-4 flex gap-2 text-[13px] leading-5 text-muted">
        <Info size={15} className="mt-0.5 shrink-0"/>密钥以明文保存在当前浏览器。解析和追问会把题目、作答或本题对话发给所填服务，请确认地址可信。
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button className="btn secondary" type="button" onClick={() => test('chat')} disabled={!!testing}>
          {testing === 'chat' ? <LoaderCircle className="animate-spin" size={17}/> : <Plug size={17}/>}
          {testing === 'chat' ? '正在测试…' : '测试 API 连通性'}
        </button>
        <button className="btn secondary" type="button" onClick={() => test('vision')} disabled={!!testing}>
          {testing === 'vision' ? <LoaderCircle className="animate-spin" size={17}/> : <Plug size={17}/>}
          {testing === 'vision' ? '正在识图…' : '测试视觉接口'}
        </button>
        <span className="text-[13px] text-muted">视觉测试发送一张本地生成的纯色小图</span>
      </div>
      <div aria-live="polite">
        {result && <div role="status" className={'feedback mt-4 ' + (result.ok ? 'success' : 'failure')}>
          <strong className="flex items-center gap-2">{result.ok ? <CircleCheck size={17}/> : <AlertCircle size={17}/>}
            {target === 'vision' && '视觉接口 · '}{result.ok ? '连接成功' : '连接失败'} · {result.latencyMs} ms
          </strong>
          <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{result.ok ? result.reply : result.error}</p>
        </div>}
      </div>
    </section>
    <section className="panel preferences">
      <h2 className="section-heading"><SlidersHorizontal/>练习偏好</h2>
      <fieldset>
        <legend className="mb-2.5 text-sm font-medium">AI 解析触发方式</legend>
        <div className="grid gap-3">
          {modes.map(([value, label]) => <label key={value} className="mode">
            <input type="radio" name="mode" checked={values.aiExplainTrigger === value}
              onChange={() => edit({ aiExplainTrigger: value })}/>{label}
          </label>)}
        </div>
      </fieldset>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
        <div>
          <label htmlFor="threshold" className="text-sm font-medium">错题自动移出阈值</label>
          <p className="mt-1 text-[13px] text-muted">连续答对指定次数后移出错题本</p>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-sm">
          <input type="number" id="threshold" inputMode="numeric" className="w-20 text-center" min="1" step="1" required
            value={threshold} onChange={e => { setThreshold(e.target.value); edit({}) }}/> 次
        </div>
      </div>
    </section>
    <div className="save-row">
      {saved && <span role="status" className="flex items-center gap-1.5 text-sm text-brand"><Check size={18}/>设置已保存</span>}
      {error && <p role="alert" className="feedback failure">{error}</p>}
      <button type="submit" className="btn primary w-full md:w-auto min-[1088px]:w-full"><Save size={17}/>保存设置</button>
    </div>
  </form>
  {guideOpen && <Modal title="DeepSeek 新手教程" onClose={() => setGuideOpen(false)}>
    <article className="markdown text-sm [&_h2]:mt-6 [&_h2]:text-base [&_h2]:text-brand [&_li]:my-2 [&_code]:select-all [&_code]:font-semibold">
      <ReactMarkdown components={{
        h1: () => null,
        a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
        img: ({ alt }) => <img src={settingsExample} alt={alt} className="rounded-lg"/>,
      }}>{guide}</ReactMarkdown>
    </article>
    <button className="btn primary mt-5 w-full" type="button" onClick={() => setGuideOpen(false)}>返回设置</button>
  </Modal>}
  <div className="mt-5 grid items-start gap-5 xl:grid-cols-2">
    <section className="panel min-w-0">
      <h2 className="section-heading"><Palette/>外观与阅读</h2>
      <ReadingControls key={values.theme + values.fontSize} onChange={next => setValues(old => ({ ...old, ...next }))}/>
    </section>
    <BackupCard onRestored={() => {
      const restored = loadSettings()
      edit(restored)
      setThreshold(String(restored.removeWrongAfterCorrect))
      setVisible(false)
      setVisionVisible(false)
    }}/>
  </div>
  </>
}
