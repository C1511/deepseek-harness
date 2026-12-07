/**
 * 平台 profile 模板与旧 profile 迁移。
 *
 * 多用户场景下，每个用户的 $DSH_HOME/profiles/web/cordis.patch.yml 由 DSH 容器
 * entrypoint 首次启动时从模板生成。门户负责：
 *   1. 维护平台模板（平台共享资源区块由 platform.mjs 渲染）；
 *   2. 在容器启动前迁移旧 profile：补齐平台统一模型密钥的引用、关闭首启 API Key 引导。
 *
 * 平台所有账号共用 $DSH_DATA_ROOT/secrets/vllm.key：DSH entrypoint 把它导出成
 * HZ_VIBECODING_API_KEY，profile 里的 apiKeyEnv 引用同一个变量，因此账号登录后
 * 不需要再手工填写密钥。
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
  {
    id: 'system-prompt',
    block: `
- id: system-prompt
  config:
    includeHarnessIdentity: false
`,
  },
  {
    id: 'harness-dev-context',
    block: `
- id: harness-dev-context
  name: "@deepseek-ai/dsh-harness-dev-context"
  disabled: true
`,
  },
]

/** 平台统一模型密钥在 profile 中的引用写法。 */
const API_KEY_LINE = 'apiKeyEnv: HZ_VIBECODING_API_KEY'

/**
 * 让 profile 的 hz-vibecoding 路由引用平台统一密钥。
 *
 * 只在路由缺少 apiKeyEnv 时插入，已有其他引用（包括用户自己改过的）保持原样，
 * 保证重复执行不改变文件内容。
 */
function ensureApiKeyEnv(text) {
  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const header = /^([ \t]*)hz-vibecoding:[ \t]*$/.exec(lines[index])
    if (!header) continue
    const providerIndent = header[1].length
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const line = lines[cursor]
      if (line.trim() === '') continue
      const indent = line.length - line.trimStart().length
      if (indent <= providerIndent) break
      if (/^[ \t]*apiKeyEnv:[ \t]*\S/.test(line)) return { text, changed: false }
    }
    lines.splice(index + 1, 0, `${header[1]}  ${API_KEY_LINE}`)
    return { text: lines.join('\n'), changed: true }
  }
  return { text, changed: false }
}

/** 补齐统一密钥引用并确保关闭首启引导；返回是否发生变化。 */
export function migrateProfileText(text) {
  let next = text
  let changed = false

  const keyed = ensureApiKeyEnv(next)
  if (keyed.changed) {
    next = keyed.text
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
