import { useRef, useState } from 'react'
import { Archive, ArrowDownToLine, ArrowUpFromLine, Check, FileJson, LoaderCircle, ShieldAlert } from 'lucide-react'
import type { Bank } from '../types/quiz'
import type { PreparedBackup, RestoreMode } from '../services/backupService'
import { Modal } from './Modal'

function failure(error: unknown) {
  if (error instanceof Error && error.name === 'QuotaExceededError') return '可用存储空间不足，原题库已保留。'
  return error instanceof Error && error.name === 'Error' ? error.message : '操作失败，请检查文件和设备存储空间。'
}

export function ExportDialog({ bank, close }: { bank?: Bank; close: () => void }) {
  const [include, setInclude] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ink, setInk] = useState(false)
  async function save() {
    setBusy(true)
    setError('')
    try {
      const { downloadBackup } = await import('../services/backupService')
      await downloadBackup(bank?.name ?? '全部数据', bank ? { bankId:bank.id, keepProgress:include, includeAnnotations: ink } : { includeSettings:include })
      close()
    } catch (e) { setError(failure(e)); setBusy(false) }
  }
  return <Modal title={bank ? '导出题库' : '导出全量备份'} onClose={() => { if (!busy) close() }}>
    <div className="grid gap-4 text-sm leading-6">
      <div className="backup-summary">
        <b className="mb-1 flex items-center gap-2 text-brand"><FileJson size={18}/>{bank?.name || '全部题库与学习记录'}</b>
        {bank ? '包含题目、配图、原解析和已缓存的 AI 解析。默认移除个人进度和笔迹，不包含追问和 API 配置。' :
          '包含全部题库、配图、解析、错题、收藏、答题记录、批注、草稿与私人追问。请妥善保管文件。'}
      </div>
      <label className="backup-check"><input type="checkbox" checked={include} disabled={busy} onChange={e => setInclude(e.target.checked)}/>
        {bank ? '保留刷题进度、错题、收藏和答题记录' : '同时导出设置与 API 配置'}</label>
      {bank && <label className="backup-check">
        <input type="checkbox" checked={ink} disabled={busy} onChange={e => setInk(e.target.checked)}/>
        包含手写批注和草稿（分享前请检查个人内容）
      </label>}
      {include && !bank && <p className="feedback failure">主接口和视觉接口的 API Key 将以明文写入文件，请勿分享。</p>}
      {error && <p className="feedback failure" role="alert">{error}</p>}
      <div className="flex justify-end gap-2">
        <button className="btn secondary" disabled={busy} onClick={close}>取消</button>
        <button className="btn primary" disabled={busy} onClick={save}>
          {busy ? <LoaderCircle size={17} className="animate-spin"/> : <ArrowDownToLine size={17}/>}保存 JSON</button>
      </div>
    </div>
  </Modal>
}

export function BankExport({ bank }: { bank: Bank }) {
  const [open,setOpen] = useState(false)
  return <>
    <button className="flex min-h-10 shrink-0 items-center gap-1 self-start text-[13px] text-brand" title="导出题库"
      onClick={() => setOpen(true)}><ArrowDownToLine size={16}/>导出</button>
    {open && <ExportDialog bank={bank} close={() => setOpen(false)}/>}
  </>
}

export function BackupImport({ compact, onImported, onRestored }: {
  compact?: boolean; onImported?: () => void; onRestored?: () => void
}) {
  const picker = useRef<HTMLInputElement>(null)
  const [data,setData] = useState<PreparedBackup>()
  const [mode,setMode] = useState<RestoreMode>('merge')
  const [settings,setSettings] = useState(false)
  const [confirm,setConfirm] = useState(false)
  const [status,setStatus] = useState('')
  const [error,setError] = useState('')
  const [done,setDone] = useState('')
  function close() {
    if (status) return
    setData(undefined)
    setMode('merge')
    setSettings(false)
    setConfirm(false)
    setDone('')
    setError('')
  }
  async function read(file: File) {
    setStatus('正在校验文件和图片…')
    try {
      const { parseBackupJson } = await import('../services/backupService')
      setData(parseBackupJson(await file.text()))
    } catch (e) { setError(failure(e)) }
    finally { setStatus('') }
  }
  async function apply() {
    if (!data || status) return
    if (mode === 'overwrite' && !confirm) { setConfirm(true); return }
    setStatus('正在写入本地题库，请勿关闭页面…')
    setError('')
    try {
      const { restoreBackup } = await import('../services/backupService')
      const summary = await restoreBackup(data,mode,settings)
      if (settings && !summary.warning) onRestored?.()
      onImported?.()
      setDone('已导入 ' + summary.banks + ' 个题库、' + summary.questions + ' 道题、' + summary.images + ' 张图片。' + summary.warning)
      setData(undefined)
    } catch (e) { setError(failure(e)); setConfirm(false) }
    finally { setStatus('') }
  }
  return <>
    <input ref={picker} hidden type="file" accept=".json,application/json" aria-label="选择备份 JSON" onChange={e => {
      const file = e.target.files?.[0]
      e.target.value = ''
      if (file) void read(file)
    }}/>
    <button className={compact ? 'sample-button ml-auto' : 'btn secondary'} onClick={() => picker.current?.click()}
      aria-label="导入备份文件 (.json)" disabled={!!status}><ArrowUpFromLine size={16}/>{compact ? '导入备份' : '导入备份文件 (.json)'}</button>
    {(data || status || done || error) && <Modal title={done ? '导入完成' : confirm ? '确认覆盖本地数据？' : '导入备份'} onClose={close}>
      <div className="grid min-w-0 gap-4 text-sm leading-6">
        {status ? <p role="status" className="flex gap-2"><LoaderCircle className="animate-spin"/>{status}</p> :
          done ? <p role="status" className="feedback success">{done}</p> : data && <>
            <div className="backup-summary">
              <p className="font-semibold text-brand">{data.kind === 'full' ? '全量备份' : data.banks[0].name} · {new Date(data.exportedAt).toLocaleDateString('zh-CN')}</p>
              <p>{data.banks.length} 个题库 · {data.questions.length} 道题 · {data.images.length} 张图片</p>
              <p className="text-xs text-muted">{data.answerRecords.length} 条答题记录 · {data.aiChats.length} 组追问</p>
            </div>
            {confirm ? <p className="feedback failure"><ShieldAlert size={22} className="mb-1"/>
              这将删除设备上的全部题库、图片、学习记录、笔迹和追问，仅保留此文件中的数据。操作无法撤销，请先确认已有备份。</p> : <>
              <fieldset className="grid gap-2">
                <legend className="mb-1 font-semibold">导入方式</legend>
                <label className="mode"><input type="radio" name="restore" checked={mode === 'merge'} onChange={() => setMode('merge')}/>
                  合并导入 · 保留本地题库，重名自动改名</label>
                <label className="mode text-rose-600"><input type="radio" name="restore" checked={mode === 'overwrite'} onChange={() => setMode('overwrite')}/>
                  覆盖恢复 · 替换全部本地数据</label>
              </fieldset>
              {data.settings && <>
                <label className="backup-check"><input type="checkbox" checked={settings} onChange={e => setSettings(e.target.checked)}/>同时恢复设置与 API 配置</label>
                <p className="break-all text-xs text-muted">只恢复来自可信来源的配置。将使用 {data.settings.apiBaseUrl}
                  {data.settings.visionBaseUrl && ' 和 ' + data.settings.visionBaseUrl}。未勾选时保留本机设置。</p>
              </>}
            </>}
          </>}
        {error && <p role="alert" className="feedback failure">{error}</p>}
        {!status && <div className="flex flex-wrap justify-end gap-2">
          <button className="btn secondary" onClick={close}>{!data ? '关闭窗口' : '取消'}</button>
          {data && <button className={'btn ' + (confirm ? 'bg-rose-600 text-on-action hover:bg-rose-700' : 'primary')} onClick={apply}>
            <Check size={16}/>{confirm ? '确认清空并恢复' : mode === 'merge' ? '确认合并导入' : '继续覆盖'}</button>}
        </div>}
      </div>
    </Modal>}
  </>
}

export function BackupCard({ onRestored }: { onRestored: () => void }) {
  const [open,setOpen] = useState(false)
  return <section className="panel min-w-0">
    <h2 className="section-heading"><Archive/>数据管理与备份</h2>
    <p className="mb-5 text-sm leading-6 text-muted">将本机的题库和学习记录保存为 JSON 文件。换设备时，将文件传到新设备再导入。</p>
    <div className="backup-controls">
      <button className="btn primary" onClick={() => setOpen(true)}><ArrowDownToLine size={17}/>导出全量备份</button>
      <BackupImport onRestored={onRestored}/>
    </div>
    {open && <ExportDialog close={() => setOpen(false)}/>}
    <p className="mt-4 text-xs leading-5 text-muted">默认不导出设置和密钥。分享单个题库，请使用首页题库卡片上的「导出」。</p>
  </section>
}
