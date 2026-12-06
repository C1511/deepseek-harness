/**
 * 平台 profile 模板与旧 profile 迁移。
 *
 * 多用户场景下，每个用户的 $DSH_HOME/profiles/web/cordis.patch.yml 由 DSH 容器
 * entrypoint 首次启动时从模板生成。门户负责：
 *   1. 维护平台模板（平台共享资源区块由 platform.mjs 渲染）；
 *   2. 在容器启动前迁移旧 profile：去掉 apiKeyEnv、补充关闭首启 API Key 引导的行。
 */
import { promises as fsp } from 'node:fs'

const EXTRA_BLOCKS = [
  {
    id: 'ui-settings-models',
    block: `
- id: ui-settings-models
  name: "@deepseek-ai/dsh-client-ui-settings-models"
  config:
    credentialOnboarding: false
`,
  },
  {
    id: 'ui-settings-web-search',
    block: `
- id: ui-settings-web-search
  name: "@deepseek-ai/dsh-client-ui-settings-web-search"
  disabled: true
`,
  },
  {
    id: 'llm-deepseek',
    block: `
- id: llm-deepseek
  name: "@deepseek-ai/dsh-llm-deepseek-api-key"
  disabled: true
`,
  },
  {
    id: 'ui-plugin-manager',
    block: `
- id: ui-plugin-manager
  name: "@deepseek-ai/dsh-client-ui-plugin-manager"
  disabled: true
- id: ui-settings-plugins
  name: "@deepseek-ai/dsh-client-ui-settings-plugins"
  disabled: true
- id: ui-settings-plugin-inventory
  name: "@deepseek-ai/dsh-client-ui-settings-plugin-inventory"
  disabled: true
`,
  },
]

/** 去掉旧模板里的 apiKeyEnv，并确保关闭首启引导；返回是否发生变化。 */
export function migrateProfileText(text) {
  let next = text
  let changed = false

  if (/^[ \t]*apiKeyEnv:\s*HZ_VIBECODING_API_KEY\s*$/m.test(next)) {
    next = next.replace(/^[ \t]*apiKeyEnv:\s*HZ_VIBECODING_API_KEY\s*\r?\n?/gm, '')
    changed = true
  }

  for (const extra of EXTRA_BLOCKS) {
    if (new RegExp(`^[ \\t]*-?\\s*id:\\s*${extra.id}\\s*$`, 'm').test(next)) continue
    next = `${next.replace(/\s*$/, '')}\n${extra.block}`
    changed = true
  }

  return { text: next, changed }
}

/** 迁移一个 profile 文件；文件不存在时直接返回 false。 */
export async function migrateProfileFile(file) {
  let text
  try {
    text = await fsp.readFile(file, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return false
    throw err
  }
  const result = migrateProfileText(text)
  if (!result.changed) return false
  await fsp.writeFile(file, result.text, { mode: 0o644 })
  return true
}
