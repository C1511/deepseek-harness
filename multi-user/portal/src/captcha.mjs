/** 生成 4 位 SVG 验证码，无外部依赖、无字体/图片请求，适合离线内网。 */
import { newCaptcha } from './auth.mjs'

const COLORS = ['#0B3B6F', '#1F4E79', '#7A2E2E', '#2F5D50']
const WIDTH = 112
const HEIGHT = 42

function randomInt(max) {
  return Math.floor(Math.random() * max)
}

export function renderCaptcha() {
  const code = newCaptcha()
  const chars = [...code]

  const lines = Array.from({ length: 4 }, () => {
    const opacity = (0.1 + Math.random() * 0.12).toFixed(2)
    return `<line x1="${randomInt(WIDTH)}" y1="${randomInt(HEIGHT)}" x2="${randomInt(WIDTH)}" y2="${randomInt(HEIGHT)}" stroke="#0B3B6F" stroke-opacity="${opacity}" stroke-width="1"/>`
  }).join('')

  const dots = Array.from({ length: 26 }, () => {
    const opacity = (0.12 + Math.random() * 0.18).toFixed(2)
    const radius = (Math.random() * 1.1 + 0.3).toFixed(2)
    return `<circle cx="${randomInt(WIDTH)}" cy="${randomInt(HEIGHT)}" r="${radius}" fill="#0B3B6F" fill-opacity="${opacity}"/>`
  }).join('')

  const glyphs = chars.map((char, index) => {
    const x = 17 + index * 22
    const y = HEIGHT / 2 + 1
    const rotate = ((Math.random() - 0.5) * 19).toFixed(1)
    const color = COLORS[index % COLORS.length]
    return `<text x="${x}" y="${y}" fill="${color}" font-family="'Microsoft YaHei','PingFang SC',sans-serif" font-size="22" font-weight="700" text-anchor="middle" dominant-baseline="central" transform="rotate(${rotate} ${x} ${y})">${char}</text>`
  }).join('')

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="验证码">`
    + `<rect width="${WIDTH}" height="${HEIGHT}" fill="#F2F5F9"/>`
    + lines + dots + glyphs
    + '</svg>'

  return { code, svg }
}

export default renderCaptcha
