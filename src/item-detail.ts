import type { Owner, Schedule } from './model'

export interface FieldOption {
  id: string
  name: string
}

export interface ItemField {
  key: string
  name: string
  type: string
  display: string
  value: string[]
  options: FieldOption[]
  editable: boolean
  version: string
  required?: boolean
}

export interface RoleMembers {
  key: string
  name: string
  members: Owner[]
}

export interface ItemProperties {
  fields: ItemField[]
  roles: RoleMembers[]
}

export interface NodeInfo {
  key: string
  name: string
  status: string
  owners: Owner[]
  dates: Schedule
  points: number | null
  delayed: boolean
  tasks: string[]
  fields: ItemField[]
  version: string
}

export interface Discussion {
  id: string
  author: string
  at: string
  body: string
  attachment: boolean
  version: string
}

export interface Activity {
  at: string
  author: string
  title: string
  summary: string
}

export interface DetailResults {
  fields: ItemProperties
  discover: ItemField[]
  nodes: NodeInfo[]
  people: Owner[]
  comments: { entries: Discussion[]; more: boolean }
  history: { entries: Activity[]; cursor: string }
  hours: { entries: string[]; more: boolean; message: string }
  relations: FieldOption[]
  related: { entries: FieldOption[]; more: boolean }
  required: string[]
}

export type DetailEdit =
  | { type: 'field'; key: string; version: string; values: string[]; node?: string }
  | { type: 'role'; key: string; member: string; operation: 'add' | 'remove' }
  | { type: 'node-owners'; node: string; version: string; owners: string[] }
  | { type: 'node-plan'; node: string; version: string; start: string; end: string; points: string }
  | { type: 'comment'; content: string; id?: string; version?: string; page: number; notify: string[]
      file?: { name: string; content: string } }
