import { useState } from 'react'
import type { FormEvent } from 'react'
import { ChevronLeft, ChevronRight, MessageSquare, Paperclip, Pencil, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ItemRef } from '../api'
import type { Discussion } from '../item-detail'
import type { Owner, WorkItem } from '../model'
import { MemberPicker } from './detail-editors'
import { useSection } from './use-section'
import type { EditorProps } from './detail-editors'

function attachment(file: File) {
  if (file.size === 0 || file.size > 8 * 1024 * 1024) throw new Error('请选择 8 MB 以内的非空附件。')
  return new Promise<{ name: string; content: string }>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取附件失败。'))
    reader.onload = () => resolve({ name: file.name, content: String(reader.result).split(',')[1] })
    reader.readAsDataURL(file)
  })
}

function Paging({ page, more, change }: { page: number; more: boolean; change: (num: number) => void }) {
  if (page === 1 && !more) return null
  return <div className="wi-paging">
    <Button variant="outline" size="sm" disabled={page === 1} onClick={() => change(page - 1)}><ChevronLeft />上一页</Button>
    <span>第 {page} 页</span>
    <Button variant="outline" size="sm" disabled={!more} onClick={() => change(page + 1)}>下一页<ChevronRight /></Button>
  </div>
}

export function Comments({ target, save, busy, revision }: EditorProps & { revision: number }) {
  const [page, setPage] = useState(1)
  const { data, feedback } = useSection(target, 'comments', revision, '', page)
  const [editing, setEditing] = useState<Discussion>()
  const [content, setContent] = useState('')
  const [showNotify, setShowNotify] = useState(false)
  const [notify, setNotify] = useState<Owner[]>([])
  const [error, setError] = useState('')
  const [file, setFile] = useState<File>()
  function reset() { setEditing(undefined); setContent(''); setNotify([]); setFile(undefined); setShowNotify(false); setError('') }
  async function send(event: FormEvent) {
    event.preventDefault()
    try {
      await save({ type: 'comment', content, id: editing?.id, version: editing?.version, page, notify: notify.map(user => user.id),
        file: file ? await attachment(file) : undefined })
      reset()
      if (!editing) setPage(1)
    } catch (failure) { setError((failure as Error).message) }
  }
  return <div className="wi-section">
    <form className="wi-comment" onSubmit={send}>
      <textarea aria-label="评论内容" placeholder="写下进展或需要协助的事项，支持 Markdown" value={content} rows={4}
        onChange={event => setContent(event.target.value)} />
      <div className="wi-inline">
        <label className="wi-file"><Paperclip size={14} />{file ? file.name : '添加附件 · 最大 8 MB'}
          <input type="file" aria-label="选择评论附件" disabled={busy} onChange={e => { setFile(e.target.files?.[0]); e.target.value = '' }} />
        </label>
        {file ? <button className="wi-text" type="button" onClick={() => setFile(undefined)}>移除</button> : null}
      </div>
      {showNotify ? <MemberPicker target={target} selected={notify} change={setNotify} /> : null}
      <div className="wi-between"><button type="button" className="wi-text" onClick={() => setShowNotify(!showNotify)}>
        {showNotify ? '收起通知名单' : '通知成员'}{notify.length ? ' · ' + notify.length : ''}
      </button><div className="wi-inline">
        {editing ? <Button type="button" variant="ghost" onClick={reset}>取消</Button> : null}
        <Button type="submit" className="btn-primary" disabled={busy || !content.trim() || editing?.body === content}>
          <Send />{busy ? '正在提交…' : editing ? '保存评论' : '发布评论'}
        </Button>
      </div></div>
      {error ? <p className="wi-alert" role="alert">{error}</p> : null}
    </form>
    {feedback}
    {data?.entries.map(row => <article key={row.id} className="wi-comment-row">
      <header><MessageSquare size={15} /><strong>{row.author}</strong><small>{row.at}</small>
        <button className="wi-icon" aria-label="编辑评论" disabled={busy} onClick={event => {
          setEditing(row); setContent(row.body); setError('')
          event.currentTarget.closest('.drawer-body')?.scrollTo({ top: 0 })
        }}><Pencil size={14} /></button>
      </header>
      <p>{row.body}</p>
      {row.attachment ? <a className="wi-text" href={'/api/meegle/comment-file?' + new URLSearchParams({
        ...target, page: String(page), id: row.id,
      })} download><Paperclip size={14} />下载附件</a> : null}
    </article>)}
    {data && !data.entries.length ? <p className="wi-empty">还没有评论</p> : null}
    {data ? <Paging page={page} more={data.more} change={number => { reset(); setPage(number) }} /> : null}
  </div>
}

export function History({ target, revision }: { target: ItemRef; revision: number }) {
  const [pages, setPages] = useState([''])
  const { data, feedback } = useSection(target, 'history', revision, pages.at(-1))
  return <div className="wi-section">
    {feedback}
    {data?.entries.map((row, index) => <article key={index} className="wi-event">
      <div className="wi-between"><strong>{row.title}</strong><small>{/^\d{13}$/.test(row.at) ? new Date(Number(row.at)).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : row.at}</small></div>
      <p>{row.author}</p>
      {row.summary ? <div className="wi-event-body">{row.summary}</div> : null}
    </article>)}
    {data && !data.entries.length ? <p className="wi-empty">暂无操作记录</p> : null}
    {data ? <Paging page={pages.length} more={Boolean(data.cursor)} change={number => setPages(number > pages.length ? [...pages, data.cursor] : pages.slice(0, -1))} /> : null}
  </div>
}

export function Links({ target, revision, all, open }: {
  target: ItemRef; revision: number; all: WorkItem[]; open: (id: string) => void
}) {
  const types = useSection(target, 'relations', revision)
  const [relation, setRelation] = useState('')
  const [page, setPage] = useState(1)
  const key = relation || types.data?.[0]?.id || ''
  const linked = useSection(target, 'related', revision, key, page, Boolean(key))
  return <div className="wi-section">
    {types.feedback}
    {types.data?.length ? <select aria-label="关联关系" value={key} onChange={event => { setRelation(event.target.value); setPage(1) }}>
      {types.data.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}
    </select> : null}
    {types.data && !types.data.length ? <p className="wi-empty">当前类型没有可查询的关联关系</p> : null}
    {linked.feedback}
    {linked.data?.entries.map(row => <button type="button" className="wi-linked" key={row.id} onClick={() => open(row.id)}
      disabled={!all.some(item => item.id === row.id)}>
      <span>{row.name}<small>#{row.id}</small></span>{all.some(item => item.id === row.id) ? <ChevronRight size={14} /> : null}
    </button>)}
    {linked.data && !linked.data.entries.length ? <p className="wi-empty">这项关系下暂无关联工作项</p> : null}
    {linked.data ? <Paging page={page} more={linked.data.more} change={setPage} /> : null}
  </div>
}

export function Hours({ target, revision }: { target: ItemRef; revision: number }) {
  const [page, setPage] = useState(1)
  const { data, feedback } = useSection(target, 'hours', revision, '', page)
  return <div className="wi-section">
    {feedback}
    {data?.entries.map((row, i) => <p className="wi-event" key={i}>{row}</p>)}
    {data && !data.entries.length ? <p className="wi-empty">{data.message || '暂无工时记录'}</p> : null}
    {data ? <Paging page={page} more={data.more} change={setPage} /> : null}
  </div>
}
