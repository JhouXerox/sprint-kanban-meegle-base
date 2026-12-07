import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { getRisks, shortDate, stages, workInProgress } from '../model'
import type { Risk, WorkItem } from '../model'
import { useState } from 'react'

interface ViewProps {
  items: WorkItem[]
  today: string
  open: (item: WorkItem) => void
}

export function People({ item }: { item: WorkItem }) {
  return <span className="owner-names" title={item.owners.map(owner => owner.name).join('、')}>
    {item.owners.length ? item.owners.map(owner => owner.name).join('、') : '未分配'}
  </span>
}

function Row({ item, open }: { item: WorkItem; open: ViewProps['open'] }) {
  return <button type="button" className="item-row" onClick={() => open(item)}>
    <span><strong>{item.title}</strong><small>#{item.id} · {item.kind} · {item.stage}</small></span>
    <span className="row-meta"><People item={item} /><small>{shortDate(item.schedule.end)}</small></span>
  </button>
}

export function Kanban({ items, today, open }: ViewProps) {
  const [metric, setMetric] = useState<string>('范围内')
  const buckets = [
    { label: '范围内', rows: items },
    { label: '在制', rows: items.filter(workInProgress) },
    { label: '已完成', rows: items.filter(item => item.stage === '已完成') },
    { label: '待跟进', rows: items.filter(item => getRisks(item, today).length) },
  ]
  const current = buckets.find(bucket => bucket.label === metric)?.rows ?? items
  const exceptions = current.filter(item => item.stage === '未映射' || item.stage === '已终止')
  return <>
    <div className="summary-strip">{buckets.map(bucket =>
      <button key={bucket.label} className="metric" aria-pressed={bucket.label === metric} onClick={() => setMetric(bucket.label)}>
        <span>{bucket.label}</span><strong>{bucket.rows.length}<small> 项</small></strong>
      </button>,
    )}</div>
    <section aria-label="工作项状态列" className="board-scroll" tabIndex={0}>
      <div className="lanes">{stages.map(stage => {
        const rows = current.filter(item => item.stage === stage)
        return <section className="lane" key={stage}>
          <h2><i data-stage={stage} />{stage}<span>{rows.length}</span></h2>
          {rows.length ? rows.map(item => {
            const risks = getRisks(item, today)
            return <Card key={item.id} size="sm" className="kanban-card">
              <CardContent>
                <button className="kanban-card-button" onClick={() => open(item)}>
                  <span className="card-meta"><span>#{item.id}</span><span>{item.kind}{item.priority ? ' · ' + item.priority : ''}</span></span>
                  <strong>{item.title}</strong>
                  <span className="card-meta"><People item={item} /><span>{shortDate(item.schedule.end)}</span></span>
                  {risks.length ? <small className="risk-text">{risks.join(' · ')}</small> : null}
                </button>
              </CardContent>
            </Card>
          }) : <p className="empty compact">无工作项</p>}
        </section>
      })}</div>
    </section>
    {exceptions.length ? <Card className="mt-4"><CardHeader><CardTitle>异常状态 · {exceptions.length} 项</CardTitle></CardHeader>
      <CardContent>{exceptions.map(item => <Row key={item.id} item={item} open={open} />)}</CardContent></Card> : null}
  </>
}

export function IterationProgress({ items, open }: ViewProps) {
  const active = items.filter(item => item.stage !== '已终止')
  const done = active.filter(item => item.stage === '已完成').length
  const percent = active.length ? Math.round(done / active.length * 100) : 0
  return <>
    <div className="progress-grid">
      <Card><CardHeader><CardTitle>当前范围完成情况</CardTitle></CardHeader>
        <CardContent><div className="completion"><strong>{done} / {active.length}</strong><span>{active.length ? percent + '%' : '—'}</span></div>
          <Progress value={percent} aria-label="当前范围完成比例" />
          <p className="caption mt-3">分母剔除已终止工作项。未映射工作项保留在分母。</p>
        </CardContent>
      </Card>
      <Card><CardHeader><CardTitle>阶段分布</CardTitle></CardHeader>
        <CardContent className="stage-counts">{[...stages, '未映射'].map(stage =>
          <div key={stage}><span>{stage}</span><strong>{active.filter(item => item.stage === stage).length}</strong></div>,
        )}</CardContent>
      </Card>
    </div>
    <Card className="mt-4"><CardHeader><CardTitle>范围明细 · {items.length} 项</CardTitle></CardHeader>
      <CardContent>{items.length ? items.map(item => <Row key={item.id} item={item} open={open} />) : <p className="empty">没有符合条件的工作项。</p>}</CardContent>
    </Card>
  </>
}

const riskOrder: Risk[] = ['阻塞', '逾期', '节点延期', '未映射', '排期不完整']

export function RiskQueue({ items, today, open }: ViewProps) {
  const [picked, setPicked] = useState<Risk | '全部'>('全部')
  const riskRows = items.map(item => ({ item, risks: getRisks(item, today) }))
    .filter(row => row.risks.length)
    .sort((a, b) => riskOrder.indexOf(a.risks[0]) - riskOrder.indexOf(b.risks[0]))
  const rows = picked === '全部' ? riskRows : riskRows.filter(row => row.risks.includes(picked))
  return <Card><CardHeader><CardTitle>待跟进工作项 · {rows.length} 项</CardTitle></CardHeader>
    <CardContent>
      <div className="flex flex-wrap gap-2 mb-3">{(['全部', ...riskOrder] as const).map(risk =>
        <Button key={risk} size="sm" variant={picked === risk ? 'default' : 'outline'}
          aria-pressed={picked === risk} onClick={() => setPicked(risk)}>
          {risk} {risk === '全部' ? riskRows.length : riskRows.filter(row => row.risks.includes(risk)).length}
        </Button>,
      )}</div>
      {rows.length ? rows.map(({ item, risks }) => <div className="risk-row" key={item.id}>
        <div className="risk-tags">{risks.map(risk => <Badge key={risk} variant={risk === '阻塞' || risk === '逾期' ? 'destructive' : 'secondary'}>{risk}</Badge>)}</div>
        <Row item={item} open={open} />
      </div>) : <p className="empty">没有符合条件的风险工作项。</p>}
    </CardContent>
  </Card>
}
