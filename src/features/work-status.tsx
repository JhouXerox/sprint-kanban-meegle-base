import { Ban, CalendarClock, Check, Circle, CircleHelp, Play, TriangleAlert } from 'lucide-react'
import type { Stage } from '../model'

const stageIcons = {
  待开始: Circle,
  进行中: Play,
  开发中: Play,
  待验证: Play,
  验证中: Play,
  已完成: Check,
  已终止: Ban,
  已延期: TriangleAlert,
  未映射: CircleHelp,
}

export function StageBadge({ stage, label }: { stage: Stage | '进行中' | '已延期'; label?: string }) {
  const Icon = stageIcons[stage]
  return <span className="ag-stage" data-stage={stage}>
    <Icon size={12} aria-hidden strokeWidth={stage === '已完成' ? 3 : 2.3} />
    {label || stage}
  </span>
}

export function UnscheduledBadge() {
  return <span className="gantt-unscheduled-tag"><CalendarClock size={13} aria-hidden />待排期</span>
}
