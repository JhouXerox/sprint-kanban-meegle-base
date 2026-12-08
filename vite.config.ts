import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { meegleBridge, type LanAccess } from './server/bridge.ts'

const previewPort = 4177

function lanAccess(): LanAccess {
  const env = loadEnv('lan', process.cwd(), 'SPRINT_KANBAN_LAN_')
  const host = env.SPRINT_KANBAN_LAN_HOST
  const password = env.SPRINT_KANBAN_LAN_PASSWORD
  const addresses = Object.values(networkInterfaces()).flat()
  if (!host || !isIPv4(host) || !addresses.some(address => address?.address === host && !address.internal)) {
    throw new Error('在 .env.lan.local 的 SPRINT_KANBAN_LAN_HOST 中填写本机的局域网 IPv4 地址。')
  }
  if (!password) {
    throw new Error('在 .env.lan.local 的 SPRINT_KANBAN_LAN_PASSWORD 中设置共享口令。')
  }
  return { host, port: previewPort, password }
}

export default defineConfig(({ isPreview, mode }) => {
  const lan = isPreview && mode === 'lan' ? lanAccess() : undefined
  return {
    plugins: [react(), tailwindcss(), meegleBridge(lan)],
    server: { host: '127.0.0.1', port: 5177, strictPort: true },
    preview: {
      host: lan?.host ?? '127.0.0.1',
      port: previewPort,
      strictPort: true,
      ...(lan && { cors: false }),
    },
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  }
})
