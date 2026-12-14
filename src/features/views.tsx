import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { getRisks, needsSchedule, shortDate, stages, workInProgress } from '../model'
import { StageBadge, UnscheduledBadge } from './work-status'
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
    <span><strong>{item.title}</strong><small className="row-stage"><StageBadge stage={item.stage} />#{item.id} · {item.kind}</small></span>
    <span className="row-meta"><People item={item} /><small>{shortDate(item.schedule.end)}</small></span>
  </button>
}

export function Kanban({ items, today, open }: ViewProps) {
  const [metric, setMetric] = useState<string>('范围内')
  const buckets = [
    { label: '范围内', rows: items },
    { label: '在制', rows: items.filter(workInProgress) },
    { label: '已完成', rows: items.filter(item => item.stage === '已完成') },
    { label: '待处理风险', rows: items.filter(item => getRisks(item, today).length) },
  ]
  const current = buckets.find(bucket => bucket.label === metric)?.rows ?? items
  const exceptions = current.filter(item => item.stage === '未映射' || item.stage === '已终止')
  return <>
    <div className="stat-strip" role="group" aria-label="快捷状态筛选">{buckets.map(bucket =>
      <button type="button" key={bucket.label} className={'metric stat-cell' + (bucket.label === metric ? ' is-active' : '')}
        aria-pressed={bucket.label === metric} onClick={() => setMetric(bucket.label)}>
        <span className="stat-label">{bucket.label}</span>
        <span className="stat-value-row"><strong className={'stat-value' + (bucket.label === '待处理风险' ? ' is-danger' : '')}>{bucket.rows.length}</strong>
          <span className="stat-unit">项</span></span>
      </button>,
    )}</div>
    <section aria-label="工作项状态列" className="board-section" tabIndex={0}>
      <div className="board-grid">{stages.map(stage => {
        const rows = current.filter(item => item.stage === stage)
        const done = stage === '已完成'
        return <section className={'board-col' + (done ? ' is-done-col' : '')} key={stage}>
          <h2 className="col-header"><StageBadge stage={stage} /><span className="col-count">{rows.length}</span></h2>
          <div className="card-list">{rows.length ? rows.map(item => {
            const risks = getRisks(item, today).filter(risk => risk !== '排期不完整')
            return <button type="button" key={item.id} className="work-card" data-stage={stage} onClick={() => open(item)}>
              <span className="card-top"><span className="card-code">#{item.id}</span>
                <span className="card-meta">{item.kind}{item.priority ? ' · ' + item.priority : ''}</span></span>
              <span className="card-title block">{item.title}</span>
              {needsSchedule(item) ? <UnscheduledBadge /> : null}
              {risks.length ? <span className="risk-tag">{risks.join(' · ')}</span> : null}
              <span className="card-footer"><span className="owner-pill">
                <span className="avatar" aria-hidden>{Array.from(item.owners[0]?.name || '未')[0]}</span><People item={item} />
              </span>{item.schedule.end ? <span className="card-due">到期 {shortDate(item.schedule.end)}</span> : null}</span>
            </button>
          }) : <p className="col-empty">暂无工作项</p>}</div>
        </section>
      })}</div>
    </section>
    {exceptions.length ? <Card className="support-panel mt-4"><CardHeader><CardTitle>异常状态 · {exceptions.length} 项</CardTitle></CardHeader>
      <CardContent>{exceptions.map(item => <Row key={item.id} item={item} open={open} />)}</CardContent></Card> : null}
  </>
}

export function IterationProgress({ items, open }: ViewProps) {
  const active = items.filter(item => item.stage !== '已终止')
  const done = active.filter(item => item.stage === '已完成').length
  const percent = active.length ? Math.round(done / active.length * 100) : 0
  return <section className="support-view" aria-label="迭代跟踪">
    <div className="progress-grid">
      <Card className="support-panel"><CardHeader><CardTitle>当前范围完成情况</CardTitle></CardHeader>
        <CardContent><div className="completion"><strong>{done} / {active.length}</strong><span>{active.length ? percent + '%' : '—'}</span></div>
          <Progress value={percent} aria-label="当前范围完成比例" />
          <p className="caption mt-3">分母剔除已终止工作项。未映射工作项保留在分母。</p>
        </CardContent>
      </Card>
      <Card className="support-panel"><CardHeader><CardTitle>阶段分布</CardTitle></CardHeader>
        <CardContent className="stage-counts">{[...stages, '未映射'].map(stage =>
          <div key={stage}><span>{stage}</span><strong>{active.filter(item => item.stage === stage).length}</strong></div>,
        )}</CardContent>
      </Card>
    </div>
    <Card className="support-panel mt-4"><CardHeader><CardTitle>范围明细 · {items.length} 项</CardTitle></CardHeader>
      <CardContent>{items.length ? items.map(item => <Row key={item.id} item={item} open={open} />) : <p className="empty">没有符合条件的工作项。</p>}</CardContent>
    </Card>
  </section>
}

const riskOrder: Risk[] = ['阻塞', '逾期', '节点延期', '未映射', '排期不完整']

export function RiskQueue({ items, today, open }: ViewProps) {
  const [picked, setPicked] = useState<Risk | '全部'>('全部')
  const riskRows = items.map(item => ({ item, risks: getRisks(item, today) }))
    .filter(row => row.risks.length)
    .sort((a, b) => riskOrder.indexOf(a.risks[0]) - riskOrder.indexOf(b.risks[0]))
  const rows = picked === '全部' ? riskRows : riskRows.filter(row => row.risks.includes(picked))
  return <Card className="support-panel support-view"><CardHeader><CardTitle>待跟进工作项 · {rows.length} 项</CardTitle></CardHeader>
    <CardContent>
      <div className="flex flex-wrap gap-2 mb-3">{(['全部', ...riskOrder] as const).map(risk =>
        <Button key={risk} size="sm" className={'chip-btn' + (picked === risk ? ' is-active' : '')} variant={picked === risk ? 'default' : 'outline'}
          aria-pressed={picked === risk} onClick={() => setPicked(risk)}>
          {risk} {risk === '全部' ? riskRows.length : riskRows.filter(row => row.risks.includes(risk)).length}
        </Button>,
      )}</div>
      {rows.length ? rows.map(({ item, risks }) => <div className="risk-row" key={item.id}>
        <div className="risk-tags">{risks.map(risk => risk === '排期不完整' ? <UnscheduledBadge key={risk} />
          : <Badge key={risk} variant={risk === '阻塞' || risk === '逾期' ? 'destructive' : 'secondary'}>{risk}</Badge>)}</div>
        <Row item={item} open={open} />
      </div>) : <p className="empty">没有符合条件的风险工作项。</p>}
    </CardContent>
  </Card>
}
