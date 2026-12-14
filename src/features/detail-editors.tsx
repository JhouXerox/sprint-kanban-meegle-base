import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ChevronDown, Pencil, Plus, Search, UserRound, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useSection } from './use-section'
import { StageBadge } from './work-status'
import type { ItemRef } from '../api'
import type { DetailEdit, ItemField, NodeInfo, RoleMembers } from '../item-detail'
import type { Owner } from '../model'

export interface EditorProps {
  target: ItemRef
  busy: boolean
  save: (operation: DetailEdit) => Promise<void>
}

export function MemberPicker({ target, selected, change, single = false }: {
  target: ItemRef; selected: Owner[]; change: (value: Owner[]) => void; single?: boolean
}) {
  const [input, setInput] = useState('')
  const [term, setTerm] = useState('')
  const search = useSection(target, 'people', 0, term, 1, Boolean(term))
  function find() { setTerm(input.trim()) }
  return <div className="wi-members">
    {selected.length ? <div className="wi-tags">{selected.map(person =>
      <button key={person.id} type="button" onClick={() => change(selected.filter(entry => entry.id !== person.id))}
        aria-label={'移除已选成员 ' + person.name}>{person.name}<X size={12} /></button>)}</div> : null}
    <div className="wi-inline">
      <Input value={input} aria-label="搜索人员" autoComplete="off" placeholder="输入姓名或邮箱"
        onChange={event => setInput(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); find() }
        }} />
      <Button type="button" variant="outline" onClick={find} disabled={!input.trim()}><Search size={14} />搜索</Button>
    </div>
    {search.feedback}
    {term && search.data ? <div className="wi-results">
      {!search.data.length ? <p>未找到匹配成员</p> : search.data.map(person =>
        <button key={person.id} type="button" disabled={selected.some(owner => owner.id === person.id)}
          onClick={() => { change(single ? [person] : [...selected, person]); setTerm(''); setInput('') }}>
          <UserRound size={14} />{person.name}<small>尾号 {person.id.slice(-5)}</small><Plus size={14} />
        </button>)}
    </div> : null}
  </div>
}

export function SubmitRow({ busy, cancel, disabled, title = '保存到飞书' }: {
  busy: boolean; cancel: () => void; disabled?: boolean; title?: string
}) {
  return <div className="wi-save">
    <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>取消</Button>
    <Button type="submit" className="btn-primary" disabled={busy || disabled}>{busy ? '正在保存…' : title}</Button>
  </div>
}

function FieldInput({ field, target, values, change }: {
  field: ItemField; target: ItemRef; values: string[]; change: (values: string[]) => void
}) {
  const first = values[0] ?? ''
  const [members, setMembers] = useState(() => {
    const names = field.display.split('、')
    return field.value.map((id, i) => ({ id, name: names[i] || id }))
  })
  const multiple = ['multi-select', 'tree-multi-select'].includes(field.type)
  const attrs = { 'aria-label': field.name, value: first }
  if (field.type === 'user' || field.type === 'multi-user') {
    return <MemberPicker target={target} selected={members} single={field.type === 'user'}
      change={next => { setMembers(next); change(next.map(member => member.id)) }} />
  }
  if (field.type === 'bool' || field.type === 'signal') return <select {...attrs} onChange={event => change([event.target.value])}>
    <option value="" disabled>请选择</option><option value="true">是</option><option value="false">否</option>
    {field.type === 'signal' ? <option value="null">未设置</option> : null}
  </select>
  if (multiple) return <div className="wi-checks">{field.options.map(option => <label key={option.id}>
    <input type="checkbox" checked={values.includes(option.id)} onChange={event => change(event.target.checked
      ? [...values, option.id] : values.filter(id => id !== option.id))} />{option.name}</label>)}</div>
  if (field.options.length) return <select {...attrs} onChange={event => change([event.target.value])}>
    <option value="" disabled>请选择{field.name}</option>
    {field.options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
  </select>
  if (field.type.includes('workitem_related')) {
    return <Input aria-label={field.name} placeholder="输入工作项编号，多个编号用逗号分隔" value={values.join(',')}
      onChange={event => change(event.target.value.split(/[,，]/).map(value => value.trim()))} />
  }
  if (field.type.includes('text') || field.key === 'note') return <textarea {...attrs}
    rows={field.key === 'description' ? 10 : 4} onChange={event => change([event.target.value])} />
  const type = field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : field.type === 'link' ? 'url' : 'text'
  return <Input {...attrs} type={type} step={type === 'number' ? 'any' : undefined} onChange={event => change([event.target.value])} />
}

function readable(field: ItemField) {
  if (field.type === 'bool') return field.display === 'true' ? '是' : field.display === 'false' ? '否' : '未填写'
  return field.display || '未填写'
}

export function FieldRow({ field, node, ...editor }: EditorProps & { field: ItemField; node?: string }) {
  const [editing, setEditing] = useState(false)
  const [values, setValues] = useState(field.value)
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState('')
  const long = field.display.length > 130 || field.display.includes('\n')
  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    try {
      const next = field.type.startsWith('workitem_related_') ? values.filter(Boolean) : values
      await editor.save({ type: 'field', key: field.key, version: field.version, values: next, node })
      setEditing(false)
    } catch (failure) { setError((failure as Error).message) }
  }
  const unchanged = JSON.stringify(field.value) === JSON.stringify(values)
  return <div className={'wi-field' + (editing || long ? ' wi-wide' : '')} data-field={field.key}>
    <div className="wi-label">{field.name}{field.required ? ' *' : ''}</div>
    {editing ? <form className="wi-edit" onSubmit={submit}>
      <FieldInput target={editor.target} field={field} values={values} change={setValues} />
      {field.type === 'multi-text' ? <small>支持 Markdown</small> : null}
      {error ? <p role="alert" className="wi-alert">{error}</p> : null}
      <SubmitRow busy={editor.busy} disabled={unchanged} cancel={() => setEditing(false)} />
    </form> : <>
      <div className="wi-value">
        <span className={long && !expanded ? 'wi-clamp' : ''}>{readable(field)}</span>
        {long ? <button type="button" className="wi-text" onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '展开全文'}</button> : null}
      </div>
      {field.editable ? <button type="button" className="wi-icon" disabled={editor.busy} title={'编辑' + field.name}
        aria-label={'编辑' + field.name} onClick={() => { setValues(field.value); setError(''); setEditing(true) }}><Pencil size={14} /></button> : null}
    </>}
  </div>
}

export function Properties({ fields, ...editor }: EditorProps & { fields: ItemField[] }) {
  const [query, setQuery] = useState('')
  const [all, setAll] = useState(false)
  const [remote, setRemote] = useState('')
  const more = useSection(editor.target, 'discover', 0, remote, 1, Boolean(remote))
  const combined = [...fields, ...(more.data ?? []).filter(row => !fields.some(field => field.key === row.key))]
  const visible = combined.filter(field => (all || field.editable) && field.name.includes(query.trim()))
  return <div className="wi-section">
    <div className="wi-inline"><Input type="search" aria-label="搜索工作项字段" placeholder="按字段名查找" value={query}
      onKeyDown={event => { if (event.key === 'Enter') setRemote(query.trim()) }}
      onChange={e => { setQuery(e.target.value); setRemote('') }} />
      <Button type="button" variant="outline" onClick={() => setAll(!all)} aria-pressed={all}>{all ? '只看可编辑' : '显示全部字段'}</Button></div>
    {query.trim() ? <button type="button" className="wi-text" onClick={() => setRemote(query.trim())}><Search size={14} />从空间查找更多字段</button> : null}
    {more.feedback}
    <div className="wi-list">{visible.map(field => <FieldRow {...editor} key={field.key + field.version} field={field} />)}
      {!visible.length ? <p className="wi-empty">当前没有匹配字段</p> : null}
    </div>
  </div>
}

function Role({ role, target, save, busy }: EditorProps & { role: RoleMembers }) {
  const [edit, setEdit] = useState<'add' | Owner>()
  const [picked, setPicked] = useState<Owner[]>([])
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!edit) return
    const add = edit === 'add'
    const member = add ? picked[0] : edit
    if (!member) return
    try {
      await save({ type: 'role', key: role.key, member: member.id, operation: add ? 'add' : 'remove' })
      setEdit(undefined)
    } catch (failure) { setError((failure as Error).message) }
  }
  return <section className="wi-role">
    <header><h3>{role.name}</h3><button type="button" className="wi-text" disabled={busy}
      onClick={() => { setPicked([]); setError(''); setEdit('add') }}><Plus size={14} />添加成员</button></header>
    <div className="wi-tags">{role.members.length ? role.members.map(person => <button type="button" key={person.id}
      aria-label={'从' + role.name + '移除' + person.name} disabled={busy} onClick={() => { setError(''); setEdit(person) }}>{person.name}<X size={12} /></button>)
      : <span className="wi-muted">未分配</span>}</div>
    {edit ? <form onSubmit={submit} className="wi-edit">
      {edit === 'add' ? <MemberPicker target={target} selected={picked} single change={setPicked} /> : <p>确认从「{role.name}」移除 {edit.name}？</p>}
      {error ? <p className="wi-alert" role="alert">{error}</p> : null}
      <SubmitRow busy={busy} cancel={() => setEdit(undefined)} disabled={edit === 'add' && !picked.length} title={edit === 'add' ? '确认添加' : '确认移除'} />
    </form> : null}
  </section>
}

export function Members({ roles, ...editor }: EditorProps & { roles: RoleMembers[] }) {
  return <div className="wi-section">{roles.map(role => <Role key={role.key} role={role} {...editor} />)}
    {!roles.length ? <p className="wi-empty">当前工作项没有可用角色</p> : null}</div>
}

export function Disclosure({ label, children, initial = false }: { label: ReactNode; children: ReactNode; initial?: boolean }) {
  return <details className="wi-disclosure" open={initial || undefined}>
    <summary>{label}<ChevronDown size={15} /></summary>{children}
  </details>
}

export function NodeCard({ node, tasks, transition, ...editor }: EditorProps & {
  node: NodeInfo; tasks: ReactNode; transition: (action: 'confirm' | 'rollback', reason: string) => Promise<void>
}) {
  const [mode, setMode] = useState<'owners' | 'plan' | 'transition'>()
  const [owners, setOwners] = useState(node.owners)
  const [error, setError] = useState('')
  const [inspect, setInspect] = useState(false)
  const required = useSection(editor.target, 'required', 0, node.key, 1, inspect)
  const status = node.status === 'finished' ? '已完成' : node.status === 'doing' ? '进行中' : '待开始'
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    try {
      if (mode === 'transition') {
        await transition(node.status === 'finished' ? 'rollback' : 'confirm', String(form.get('reason') ?? '').trim())
      } else if (mode === 'plan') {
        await editor.save({ type: 'node-plan', node: node.key, version: node.version, start: String(form.get('start')),
          end: String(form.get('end')), points: String(form.get('points')) })
      } else {
        await editor.save({ type: 'node-owners', node: node.key, version: node.version, owners: owners.map(owner => owner.id) })
      }
      setMode(undefined)
    } catch (failure) { setError((failure as Error).message) }
  }
  return <Disclosure initial={node.status === 'doing'} label={<><span className="wi-node-title">{node.name}</span>
    <StageBadge stage={node.delayed && node.status !== 'finished' ? '已延期' : status} /></>}>
    <div className="wi-node">
      <div className="wi-meta"><span>负责人</span><strong>{node.owners.map(owner => owner.name).join('、') || '未分配'}</strong></div>
      <div className="wi-meta"><span>计划日期</span><strong>{node.dates.start || '—'} 至 {node.dates.end || '—'}</strong></div>
      <div className="wi-meta"><span>估分</span><strong>{node.points ?? '—'}</strong></div>
      <div className="wi-inline">
        <Button variant="outline" disabled={editor.busy} onClick={() => { setOwners(node.owners); setError(''); setMode('owners') }}>调整负责人</Button>
        <Button variant="outline" disabled={editor.busy} onClick={() => { setError(''); setMode('plan') }}>排期与估分</Button>
        {node.status === 'doing' || node.status === 'finished' ? <Button variant="outline" disabled={editor.busy}
          onClick={() => { setError(''); setMode('transition') }}>{node.status === 'doing' ? '完成节点' : '回滚节点'}</Button> : null}
        <button className="wi-text" aria-expanded={inspect} onClick={() => setInspect(!inspect)}>检查必填项</button>
      </div>
      {inspect ? required.feedback ?? <p className="wi-muted">{required.data?.join('、') || '当前没有未完成的必填项'}</p> : null}
      {mode ? <form className="wi-edit" onSubmit={submit}>
        {mode === 'transition' ? <div>
          <p>确认{node.status === 'doing' ? '完成' : '回滚'}「{node.name}」节点？</p>
          {node.status === 'finished' ? <label>回滚原因<Input required name="reason" placeholder="填写回滚原因" /></label> : null}
        </div> : mode === 'owners' ? <MemberPicker target={editor.target} selected={owners} change={setOwners} /> : <>
          <div className="wi-dates">
            <label>节点开始日<Input required name="start" type="date" defaultValue={node.dates.start ?? ''} /></label>
            <label>节点结束日<Input required name="end" type="date" defaultValue={node.dates.end ?? ''} /></label>
          </div>
          <label>节点估分<Input type="number" min="0" step="any" name="points" defaultValue={node.points ?? ''} /></label>
        </>}
        {error ? <p className="wi-alert" role="alert">{error}</p> : null}
        <SubmitRow busy={editor.busy} cancel={() => setMode(undefined)} />
      </form> : null}
      {node.fields.map(field => <FieldRow {...editor} key={field.key} field={field} node={node.key} />)}
      {tasks}
    </div>
  </Disclosure>
}
