/** Unpacked, dependency-free browser companion for legacy intranet systems. */
import { crc32 } from 'node:zlib'

/** Store small UTF-8 files without compression or ZIP64.
 * @param files - Archive paths and contents.
 * @returns ZIP local records, directory and end record.
 */
export function storeZip(files: Record<string, string>): Buffer {
  const records: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path)
    const data = Buffer.from(text)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(33, 12)
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    local.copy(central, 6, 4)
    central.writeUInt32LE(offset, 42)
    directory.push(central, name)
    records.push(local, name, data)
    offset += local.length + name.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(directory.length / 2, 8)
  end.writeUInt16LE(directory.length / 2, 10)
  end.writeUInt32LE(directory.reduce((sum, part) => sum + part.length, 0), 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...records, ...directory, end])
}

const content = String.raw`
(function () {
  if (!/^https?:$/.test(location.protocol) || window !== window.top) return
  const endpoint = new URL('api/legal-report/client-bridge', document.baseURI)
  if (endpoint.origin !== location.origin) return
  const extensionVersion = chrome.runtime.getManifest().version
  const approved = new Set()
  function post(data) {
    const meta = document.querySelector('meta[name="dsh-portal-csrf-cookie"]')
    const cookie = (meta && meta.content || 'dsh_csrf') + '='
    const token = document.cookie.split(/;\s*/).find(s => s.startsWith(cookie))
    return fetch(endpoint.href, {method:'POST', credentials:'same-origin',
      headers:{'Content-Type':'application/json','X-CSRF-Token':token ? decodeURIComponent(token.slice(cookie.length)) : ''},
      body:JSON.stringify(data)})
  }
  async function execute(task) {
    try {
      const url = new URL(task.url)
      if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw Error('无效接口地址')
      // Any site can copy a DOM marker. A page never grants itself cross-origin access.
      const grant = [endpoint.href, url.origin, task.method, task.tabUrlPattern || ''].join(' ')
      if (!approved.has(grant)) {
        if (!confirm('仅允许可信的 DSH 工作台取数。允许此页面在关闭前使用您的登录身份访问以下系统？\n工作台：' +
          endpoint.href + '\n接口：' + task.method + ' ' + url.origin + url.pathname)) throw Error('未授权用户端请求')
        approved.add(grant)
      }
      return await new Promise((resolve, reject) => chrome.runtime.sendMessage({task}, result => {
        if (chrome.runtime.lastError) reject(Error(chrome.runtime.lastError.message))
        else if (result) resolve(result)
        else reject(Error('扩展未响应'))
      }))
    } catch (e) { return {ok:false,errorCode:'REQUEST_FAILED',errorMessage:e.message} }
  }
  let started = false
  function start() {
    if (started) return
    started = true
    const connect = () => new Promise(resolve => {
      const source = new EventSource(endpoint.href)
      const beat = () => post({action:'heartbeat',extensionVersion}).catch(() => {})
      source.onopen = beat
      const timer = setInterval(beat, 25000)
      source.onmessage = async event => {
        const task = JSON.parse(event.data)
        const reply = await execute(task)
        await post(Object.assign({}, reply, {id:task.id,action:'reply'})).catch(() => {})
      }
      function stop() {
        source.close()
        clearInterval(timer)
        resolve()
      }
      window.addEventListener('pagehide', stop, {once:true})
      source.onerror = () => { if (source.readyState === EventSource.CLOSED) stop() }
    })
    if (navigator.locks) navigator.locks.request(endpoint.href, connect)
    else connect()
  }
  window.addEventListener('message', async event => {
    const m = event.data
    if (event.source !== window || event.origin !== location.origin || !m || m.source !== 'dsh-legal-report-ui' ||
      typeof m.requestId !== 'string' || !['PING','EXEC_CLIENT_FETCH'].includes(m.type)) return
    start()
    const reply = m.type === 'PING' ? {ok:true,extensionVersion} : await execute(m.payload)
    window.postMessage({source:'dsh-legal-bridge-ext',type:m.type === 'PING' ? 'PONG' : 'RESULT',
      requestId:m.requestId,payload:reply,extensionVersion},location.origin)
  })
  if (document.querySelector('meta[name="dsh-portal-csrf-cookie"],#root[data-dsh-legal-bridge],#root [data-dsh-legal-bridge]') || window.__DSH_BOOT__) start()
})()
`

const background = String.raw`
async function request(task, inTab) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(task.timeoutMs || 30000,120000))
  try {
    const url = new URL(task.url)
    if (!/^https?:$/.test(url.protocol) || (inTab && url.origin !== location.origin) ||
      !['GET','POST'].includes(task.method)) throw Error('请使用同一系统的已登录标签页')
    const response = await fetch(url.href,{method:task.method,headers:task.headers,
      body:task.method === 'POST' ? task.body : undefined,credentials:'include',signal:controller.signal})
    const contentType = response.headers.get('content-type') || ''
    const charset = /charset=([\w-]+)/i.exec(contentType)
    const bodyText = new TextDecoder(charset ? charset[1] : 'utf-8').decode(await response.arrayBuffer())
    const auth = [401,403].includes(response.status) || /\/(login|signin|sso)([./?#]|$)/i.test(response.url) ||
      /<input[^>]*type\s*=\s*['"]?password/i.test(bodyText)
    if (auth) return {ok:false,status:response.status,errorCode:'UKEY_AUTH_REQUIRED',errorMessage:'请使用 U 盾登录系统后重试'}
    if (!response.ok) return {ok:false,status:response.status,errorCode:'REQUEST_FAILED',errorMessage:'HTTP ' + response.status}
    const result = {ok:true,status:response.status,statusText:response.statusText,contentType,bodyText}
    if (inTab && /<table/i.test(bodyText)) {
      const template = document.createElement('template')
      template.innerHTML = bodyText.replace(/\\(["'])/g,'$1')
      result.extractedRows = Array.from(template.content.querySelectorAll('table tr'), row =>
        Array.from(row.cells, cell => cell.textContent.trim()))
    }
    return result
  } catch (e) { return {ok:false,errorCode:'REQUEST_FAILED',errorMessage:e.message} }
  finally { clearTimeout(timer) }
}

function runInTab(tabId, task) {
  return new Promise((resolve,reject) => {
    const done = results => {
      if (chrome.runtime.lastError) reject(Error(chrome.runtime.lastError.message))
      else if (!results || !results[0]) reject(Error('标签页无响应'))
      else resolve(results[0].result)
    }
    if (chrome.scripting) {
      const options = {target:{tabId},func:request,args:[task,true]}
      if (parseInt(navigator.userAgent.split('Chrome/')[1],10) >= 95) options.world = 'MAIN'
      chrome.scripting.executeScript(options,done)
      return
    }
    // MV2 executeScript cannot return promises. Relay a single result through the isolated world.
    const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
    const finish = data => {
      chrome.runtime.onMessage.removeListener(listener)
      clearTimeout(timer)
      resolve(data)
    }
    const listener = (message,sender) => {
      if (sender.tab && sender.tab.id === tabId && message.replyId === id) finish(message.result)
    }
    const timer = setTimeout(() => finish({ok:false,errorCode:'TIMEOUT'}),task.timeoutMs || 30000)
    chrome.runtime.onMessage.addListener(listener)
    function relay(id, source, timeout) {
      const onReply = e => {
        if (e.source !== window || e.origin !== location.origin || !e.data || e.data.replyId !== id) return
        window.removeEventListener('message',onReply)
        chrome.runtime.sendMessage(e.data)
      }
      window.addEventListener('message',onReply)
      setTimeout(() => window.removeEventListener('message',onReply), timeout)
      const script = document.createElement('script')
      script.textContent = source
      document.documentElement.appendChild(script)
      script.remove()
    }
    const source = '(' + request.toString() + ')(' + JSON.stringify(task) +
      ',true).then(result => window.postMessage({replyId:"' + id + '",result},location.origin))'
    const code = '(' + relay.toString() + ')(' + JSON.stringify(id) + ',' + JSON.stringify(source) + ',' + (task.timeoutMs || 30000) + ')'
    chrome.tabs.executeScript(tabId,{code},() => {
      if (chrome.runtime.lastError) finish({ok:false,errorCode:'REQUEST_FAILED',errorMessage:chrome.runtime.lastError.message})
    })
  })
}
async function execute(task) {
  if (task.executionMode !== 'TAB_MAIN_WORLD' && !task.tabUrlPattern) return request(task,false)
  const tabs = await new Promise(resolve => chrome.tabs.query({},resolve))
  const origin = new URL(task.url).origin
  const pattern = task.tabUrlPattern
  const matches = url => !pattern || (pattern.includes('*')
    ? new RegExp('^' + pattern.split('*').map(s => s.replace(/[^\w]/g,'\\$&')).join('.*') + '$').test(url)
    : url.startsWith(pattern))
  const tab = tabs.find(t => t.url && t.url.startsWith(origin + '/') && matches(t.url))
  if (!tab) return {ok:false,errorCode:'UKEY_AUTH_REQUIRED',errorMessage:'请打开匹配的系统标签页并登录'}
  return runInTab(tab.id,task)
}
chrome.runtime.onMessage.addListener((message,sender,reply) => {
  if (!sender.tab || sender.frameId !== 0 || !message.task) return
  execute(message.task).then(reply,e => reply({ok:false,errorCode:'REQUEST_FAILED',errorMessage:e.message}))
  return true
})
`

/** Package both Chromium manifest generations from the same worker scripts.
 * @param legacy - Select the Manifest V2 background page.
 * @returns Unpacked extension archive.
 */
export function extensionZip(legacy = false): Buffer {
  const hosts = ['http://*/*', 'https://*/*']
  const manifest = {
    manifest_version: legacy ? 2 : 3, name: 'DSH 法制报告用户端取数', version: '1.0.0',
    permissions: legacy ? ['tabs', 'storage', ...hosts] : ['tabs', 'scripting', 'storage'],
    ...(legacy ? {} : { host_permissions: hosts }),
    background: legacy ? { scripts: ['background.js'], persistent: true } : { service_worker: 'background.js' },
    content_scripts: [{ matches: ['<all_urls>'], js: ['content.js'], run_at: 'document_idle' }],
  }
  return storeZip({
    'manifest.json': JSON.stringify(manifest, null, 2), 'content.js': content, 'background.js': background,
    'README.txt': `1. 将压缩包解压至固定目录。打开 chrome://extensions 或 edge://extensions，开启开发者模式，加载已解压的扩展程序，选择包含 manifest.json 的目录。
2. 刷新 DSH 工作台，进入法制报告的日报配置，检测扩展。仅在确认工作台与接口均可信后允许取数。
3. 插入物理 U 盾，在同一浏览器登录业务系统并保持标签页打开。需要页面会话时选择已登录标签页上下文，配置同源的接口与标签页匹配规则。
4. 重试接口。扩展不会读取私钥。仅支持 IE / ActiveX 的系统无法共享独立 IE 会话，请从 IE 复制接口返回值到应急补录。
5. 当前包适用于 ${legacy ? '支持 Manifest V2 的旧版 Chrome、360 极速内核或奇安信浏览器' : 'Chrome / Edge Manifest V3'}。旧内核或页面安全策略可能限制标签页脚本，请改用普通接口请求或应急补录。`,
  })
}
