/**
 * 运行时配置。全部来自环境变量，带安全默认值；容器化部署时由 compose / docker run 注入。
 * 不依赖任何第三方库，便于离线分发。
 */
import { resolve } from 'node:path'

function str(name, fallback) {
  const value = process.env[name]
  return value === undefined || value === '' ? fallback : value
}

function int(name, fallback) {
  const value = Number.parseInt(str(name, ''), 10)
  return Number.isFinite(value) ? value : fallback
}

function bool(name, fallback) {
  const value = str(name, '').toLowerCase()
  if (value === '') return fallback
  return value === '1' || value === 'true' || value === 'yes' || value === 'on'
}

const dataRoot = resolve(str('DSH_DATA_ROOT', '/local_data/dsh'))
const publicOrigin = str('PUBLIC_ORIGIN', 'http://127.0.0.1:3100').replace(/\/+$/, '')
const origin = new URL(publicOrigin)

if (origin.protocol !== 'https:' && origin.protocol !== 'http:') {
  throw new Error(`PUBLIC_ORIGIN 必须是 http(s) 地址：${publicOrigin}`)
}

export const config = {
  // 监听：门户只监听回环，公网入口由 nginx 终止 TLS
  host: str('HOST', '127.0.0.1'),
  port: int('PORT', 3100),
  adminHost: str('ADMIN_HOST', '127.0.0.1'),
  adminPort: int('ADMIN_PORT', 3101),

  // 对外地址，用于 DSH Cookie 的 authority 绑定与 Secure 属性
  publicOrigin,
  publicHost: origin.host,
  publicProtocol: origin.protocol,
  cookieSecure: origin.protocol === 'https:',

  // 数据目录
  dataRoot,
  gatewayDir: resolve(str('DSH_GATEWAY_DIR', `${dataRoot}/gateway`)),
  usersDir: resolve(str('DSH_USERS_DIR', `${dataRoot}/users`)),
  secretsDir: resolve(str('DSH_SECRETS_DIR', `${dataRoot}/secrets`)),
  backupDir: str('DSH_BACKUP_DIR', '/baoyu_ss_data/dsh-backups'),
  vllmKeyFile: str('DSH_VLLM_KEY_FILE', `${dataRoot}/secrets/vllm.key`),

  // Cookie 名称
  sessionCookie: 'dsh_portal_session',
  csrfCookie: 'dsh_csrf',
  captchaCookie: 'dsh_captcha',

  // 会话与验证码
  sessionIdleMs: int('SESSION_IDLE_MINUTES', 120) * 60_000,
  sessionAbsoluteMs: int('SESSION_ABSOLUTE_HOURS', 12) * 3_600_000,
  captchaTtlMs: int('CAPTCHA_TTL_SECONDS', 300) * 1_000,
  loginMaxFails: int('LOGIN_MAX_FAILS', 5),
  ipMaxFails: int('IP_MAX_FAILS', 20),
  loginWindowMs: int('LOGIN_WINDOW_MINUTES', 15) * 60_000,

  // 实例
  driver: str('DSH_INSTANCE_DRIVER', 'docker'),
  dockerSocket: str('DOCKER_SOCKET', '/var/run/docker.sock'),
  dshImage: str('DSH_IMAGE', 'dsh-zhongyou:latest'),
  dshNetwork: str('DSH_NETWORK', 'dsh-net'),
  dshPort: int('DSH_CONTAINER_PORT', 8082),
  portBase: int('DSH_PORT_BASE', 31100),
  slotMin: int('DSH_SLOT_MIN', 1),
  slotMax: int('DSH_SLOT_MAX', 50),
  dshMemoryMb: int('DSH_MEMORY_MB', 1536),
  dshNanoCpus: int('DSH_NANO_CPUS', 1_500_000_000),
  dshPidsLimit: int('DSH_PIDS_LIMIT', 512),
  dshUid: int('DSH_RUN_UID', 1000),
  dshGid: int('DSH_RUN_GID', 1000),
  startupTimeoutMs: int('STARTUP_TIMEOUT_MS', 120_000),
  healthIntervalMs: int('HEALTH_INTERVAL_SECONDS', 30) * 1_000,

  // 内网模型接入：由门户透传给每个 DSH 容器，容器首次启动时渲染进 profile
  vllmBaseUrl: str('HZ_VIBECODING_BASE_URL', ''),
  vllmModels: str('HZ_VIBECODING_MODELS', ''),
  vllmDefaultModel: str('HZ_VIBECODING_DEFAULT_MODEL', ''),

  // WeKnora 知识库：插件随 DSH 镜像分发，这里决定是否下发配置行以及凭据文件位置
  weknoraBaseUrl: str('WEKNORA_BASE_URL', ''),
  weknoraTenantId: str('WEKNORA_TENANT_ID', ''),
  weknoraAgentId: str('WEKNORA_AGENT_ID', ''),
  weknoraKnowledgeBaseIds: str('WEKNORA_KNOWLEDGE_BASE_IDS', ''),
  weknoraKeyFile: str('WEKNORA_API_KEY_FILE', `${dataRoot}/secrets/weknora.key`),

  // 品牌占位，接入时由甲方素材替换
  brandUnit: str('BRAND_UNIT_NAME', '郴州市公安局'),
  brandUnitSub: str('BRAND_UNIT_SUB', '政务内网 · 内部办公系统'),
  brandPlatform: str('BRAND_PLATFORM_NAME', '警务智能体平台'),
  brandFooterTech: str('BRAND_FOOTER_TECH', '技术支持：XXX'),
  brandFooterRecord: str('BRAND_FOOTER_RECORD', '备案号：XXXXXXXX'),

  // 仅用于本地联调：跳过验证码；生产环境不要开启
  captchaBypass: bool('PORTAL_CAPTCHA_BYPASS', false),
  nodeEnv: str('NODE_ENV', 'production'),
}

if (config.slotMax < config.slotMin) {
  throw new Error('DSH_SLOT_MAX 不能小于 DSH_SLOT_MIN')
}

export default config
