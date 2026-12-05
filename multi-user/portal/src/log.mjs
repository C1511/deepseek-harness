/** 极简结构化日志：一行一条，便于 journald / docker logs 采集。 */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 }
const threshold = LEVELS[process.env.LOG_LEVEL ?? 'info'] ?? 20

function write(level, message, fields) {
  if ((LEVELS[level] ?? 20) < threshold) return
  const time = new Date().toISOString()
  let line = `${time} ${level.toUpperCase()} ${message}`
  if (fields && Object.keys(fields).length > 0) {
    line += ` ${JSON.stringify(fields)}`
  }
  if (level === 'error' || level === 'warn') process.stderr.write(`${line}\n`)
  else process.stdout.write(`${line}\n`)
}

export const log = {
  debug: (message, fields) => write('debug', message, fields),
  info: (message, fields) => write('info', message, fields),
  warn: (message, fields) => write('warn', message, fields),
  error: (message, fields) => write('error', message, fields),
}

export default log
