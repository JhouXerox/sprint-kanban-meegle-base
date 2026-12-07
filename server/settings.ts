import { loadEnv } from 'vite'
import { MeegleError } from './cli.ts'

const env = loadEnv(process.env.NODE_ENV === 'production' ? 'production' : 'development', process.cwd(), 'SPRINT_KANBAN_')

function required(key: string) {
  const name = 'SPRINT_KANBAN_' + key
  const value = env[name]
  if (!value || !/^[a-zA-Z0-9_-]{1,96}$/.test(value)) {
    throw new MeegleError('请在 .env.local 配置 ' + name + '，然后重新启动。', 503)
  }
  return value
}

export function settings() {
  return {
    projectKey: required('PROJECT_KEY'),
    iterationType: required('ITERATION_TYPE'),
    iterationDates: required('ITERATION_SCHEDULE_FIELD'),
    issueDates: required('ISSUE_SCHEDULE_FIELD'),
    relationKeys: { story: required('STORY_RELATION'), issue: required('ISSUE_RELATION') },
    preferredIteration: env.SPRINT_KANBAN_DEFAULT_ITERATION,
  }
}
