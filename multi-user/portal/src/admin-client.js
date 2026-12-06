/**
 * 管理员页面脚本：技能、MCP、智能体三类平台资源的读取与提交。
 * 与页面模板分离，避免在模板字符串里嵌套脚本。
 */
(function () {
  'use strict'

  const stateElement = document.getElementById('adminState')
  let state = JSON.parse(stateElement.textContent || '{}')
  let csrf = state.csrf || ''

  function esc(value) {
    return String(value == null ? '' : value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')
  }

  function message(text, ok) {
    const element = document.getElementById('msg')
    element.textContent = text
    element.className = ok ? 'msg ok' : 'msg err'
  }

  async function request(path, options) {
    const response = await fetch(path, options)
    let data = null
    try {
      data = await response.json()
    } catch {
      data = null
    }
    if (!response.ok) {
      throw new Error((data && (data.message || data.error)) || ('请求失败：' + response.status))
    }
    return data
  }

  function post(path, body) {
    return request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ csrf_token: csrf }, body)),
    })
  }

  async function refresh() {
    const data = await request('/_dsh/admin/state', { method: 'GET' })
    state = Object.assign({}, state, data)
    csrf = data.csrf || csrf
    renderSkills()
    renderMcp()
    renderAgents()
    renderPending()
  }

  function switchTab(name) {
    for (const tab of document.querySelectorAll('[data-tab]')) {
      tab.setAttribute('aria-selected', tab.dataset.tab === name ? 'true' : 'false')
    }
    for (const panel of document.querySelectorAll('.panel')) {
      panel.classList.toggle('active', panel.id === 'panel-' + name)
    }
    if (name === 'history') loadHistory().catch(function (err) { message(err.message, false) })
  }

  function renderSkills() {
    const body = document.getElementById('skillRows')
    if (!state.skills || state.skills.length === 0) {
      body.innerHTML = '<tr><td colspan="5" class="hint">暂无平台技能</td></tr>'
      return
    }
    body.innerHTML = state.skills.map(function (skill) {
      return '<tr>' +
        '<td><code>' + esc(skill.name) + '</code></td>' +
        '<td>' + esc(skill.description) + '</td>' +
        '<td>' + esc(skill.files) + '</td>' +
        '<td>' + esc(skill.updatedAt || '') + '</td>' +
        '<td><button class="btn btn-ghost tiny" data-skill-del="' + esc(skill.name) + '">删除</button></td>' +
        '</tr>'
    }).join('')
  }

  function mcpFields(server) {
    const transport = server.transport === 'stdio' ? 'stdio' : 'streamable-http'
    return '<div class="grid">' +
      '<div class="field2"><label>名称</label><input data-f="name" value="' + esc(server.name) + '" placeholder="hive" /></div>' +
      '<div class="field2"><label>传输方式</label><select data-f="transport">' +
        '<option value="streamable-http"' + (transport === 'streamable-http' ? ' selected' : '') + '>streamable-http</option>' +
        '<option value="stdio"' + (transport === 'stdio' ? ' selected' : '') + '>stdio</option>' +
      '</select></div>' +
      '<div class="field2"><label>URL（http）</label><input data-f="url" value="' + esc(server.url || '') + '" placeholder="http://hive-mcp.internal/mcp" /></div>' +
      '<div class="field2"><label>command（stdio）</label><input data-f="command" value="' + esc(server.command || '') + '" placeholder="python3" /></div>' +
      '</div>' +
      '<div class="grid">' +
      '<div class="field2"><label>args（每行一个）</label><textarea data-f="args">' + esc((server.args || []).join('\n')) + '</textarea></div>' +
      '<div class="field2"><label>env（KEY=VALUE）</label><textarea data-f="env">' + esc(recordLines(server.env, '=')) + '</textarea></div>' +
      '<div class="field2"><label>headers（Key: value）</label><textarea data-f="headers">' + esc(recordLines(server.headers, ': ')) + '</textarea></div>' +
      '</div>' +
      '<p class="hint">凭据会写进每个用户的 profile，普通用户可见；平台级 MCP 建议由服务端自行持有密钥。</p>'
  }

  function recordLines(record, separator) {
    if (!record) return ''
    return Object.keys(record).map(function (key) {
      return key + separator + record[key]
    }).join('\n')
  }

  function renderMcp() {
    const host = document.getElementById('mcpList')
    if (!state.mcp || state.mcp.length === 0) {
      host.innerHTML = '<p class="hint">暂无平台 MCP。点击“添加 MCP”开始。</p>'
      return
    }
    host.innerHTML = state.mcp.map(function (server, index) {
      return '<div class="item" data-kind="mcp" data-i="' + index + '">' +
        '<div class="item-head"><strong>' + esc(server.name || '新 MCP') + '</strong>' +
        '<button class="btn btn-ghost tiny" data-mcp-del="' + index + '">删除</button></div>' +
        mcpFields(server) + '</div>'
    }).join('')
  }

  function agentFields(agent) {
    const tools = state.tools || []
    return '<div class="grid">' +
      '<div class="field2"><label>id（小写字母、数字、短横线）</label><input data-f="id" value="' + esc(agent.id) + '" placeholder="daily-legal" /></div>' +
      '<div class="field2"><label>名称</label><input data-f="name" value="' + esc(agent.name || '') + '" placeholder="法制日报智能体" /></div>' +
      '<div class="field2"><label>排序值</label><input data-f="order" type="number" min="1" max="9999" value="' + esc(agent.order || 100) + '" /></div>' +
      '</div>' +
      '<div class="field2"><label>简介</label><input data-f="description" value="' + esc(agent.description || '') + '" /></div>' +
      '<div class="field2"><label>Persona（系统提示）</label><textarea data-f="persona">' + esc(agent.persona || '') + '</textarea></div>' +
      '<div class="field2"><label>工具</label><div class="tools">' + tools.map(function (tool) {
        const checked = (agent.tools || []).includes(tool.id) ? ' checked' : ''
        return '<label><input type="checkbox" data-tool="' + esc(tool.id) + '"' + checked + ' />' + esc(tool.label) + '</label>'
      }).join('') + '</div></div>'
  }

  function renderAgents() {
    const host = document.getElementById('agentList')
    if (!state.agents || state.agents.length === 0) {
      host.innerHTML = '<p class="hint">暂无平台智能体。点击“添加智能体”开始。</p>'
      return
    }
    host.innerHTML = state.agents.map(function (agent, index) {
      return '<div class="item" data-kind="agent" data-i="' + index + '">' +
        '<div class="item-head"><strong>' + esc(agent.name || agent.id || '新智能体') + '</strong>' +
        '<button class="btn btn-ghost tiny" data-agent-del="' + index + '">删除</button></div>' +
        agentFields(agent) + '</div>'
    }).join('')
  }

  function renderPending() {
    const host = document.getElementById('pendingList')
    const items = state.pending || []
    if (items.length === 0) {
      host.innerHTML = '<p class="hint">暂无待审核申请。</p>'
      return
    }
    host.innerHTML = items.map(function (item) {
      return '<div class="item">' +
        '<div class="item-head"><strong>' + esc(item.name) + '</strong>' +
        '<span class="hint">' + esc(item.user) + ' · ' + esc(item.source === 'workspace' ? '工作区' : '个人目录') + ' · ' + esc(item.at || '') + '</span></div>' +
        '<div class="item-head"><button class="btn btn-primary tiny" data-pending-approve="' + esc(item.id) + '">通过并发布</button>' +
        '<button class="btn btn-ghost tiny" data-pending-reject="' + esc(item.id) + '">拒绝</button></div>' +
        '</div>'
    }).join('')
  }

  async function loadHistory() {
    const host = document.getElementById('historyList')
    host.innerHTML = '<p class="hint">正在读取发布历史…</p>'
    const data = await request('/_dsh/admin/history', { method: 'GET' })
    const entries = data.entries || []
    host.innerHTML = entries.length === 0
      ? '<p class="hint">暂无发布记录。</p>'
      : entries.map(function (entry) {
        return '<div class="item">' +
          '<div class="item-head"><strong>' + esc(entry.summary || entry.id) + '</strong>' +
          '<span class="hint">' + esc(entry.at || '') + ' · ' + esc(entry.actor || '') + '</span></div>' +
          '<div class="item-head"><span class="hint">MCP ' + esc(entry.mcp) + ' · 智能体 ' + esc(entry.agents) + ' · 快照 ' + esc(entry.id) + '</span>' +
          '<button class="btn btn-ghost tiny" data-rollback="' + esc(entry.id) + '">回滚</button></div>' +
          '</div>'
      }).join('')
  }

  function field(item, name) {
    const element = item.querySelector('[data-f="' + name + '"]')
    return element ? element.value : ''
  }

  function listLines(value) {
    return String(value || '').split('\n').map(function (line) { return line.trim() }).filter(Boolean)
  }

  function recordFrom(value, separator) {
    const out = {}
    for (const line of listLines(value)) {
      const index = line.indexOf(separator)
      if (index <= 0) continue
      out[line.slice(0, index).trim()] = line.slice(index + separator.length).trim()
    }
    return out
  }

  function collectMcp() {
    return Array.from(document.querySelectorAll('[data-kind="mcp"]')).map(function (item) {
      const server = {
        name: field(item, 'name').trim(),
        transport: field(item, 'transport'),
        args: listLines(field(item, 'args')),
        env: recordFrom(field(item, 'env'), '='),
        headers: recordFrom(field(item, 'headers'), ':'),
      }
      if (server.transport === 'stdio') server.command = field(item, 'command').trim()
      else server.url = field(item, 'url').trim()
      return server
    })
  }

  function collectAgents() {
    return Array.from(document.querySelectorAll('[data-kind="agent"]')).map(function (item) {
      return {
        id: field(item, 'id').trim(),
        name: field(item, 'name').trim(),
        order: Number.parseInt(field(item, 'order'), 10),
        description: field(item, 'description').trim(),
        persona: field(item, 'persona').trim(),
        tools: Array.from(item.querySelectorAll('[data-tool]'))
          .filter(function (input) { return input.checked })
          .map(function (input) { return input.dataset.tool }),
      }
    })
  }

  async function fileBase64(file) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    let binary = ''
    const chunk = 0x8000
    for (let index = 0; index < bytes.length; index += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk))
    }
    return btoa(binary)
  }

  async function saveSkill() {
    const name = document.getElementById('skillName').value.trim()
    const files = []
    const picker = document.getElementById('skillFiles')
    for (const file of picker.files) {
      const segments = (file.webkitRelativePath || file.name).split('/')
      const relative = segments.length > 1 ? segments.slice(1).join('/') : segments[0]
      if (relative) files.push({ path: relative, content: await fileBase64(file), encoding: 'base64' })
    }
    const text = document.getElementById('skillText').value
    if (files.length === 0 && text.trim()) files.push({ path: 'SKILL.md', content: text })
    if (!name) throw new Error('请填写技能名称')
    if (files.length === 0) throw new Error('请选择技能目录，或在文本框中填写 SKILL.md')
    await post('/_dsh/admin/skills', { name, files })
    message('技能已发布，平台所有账号可见。', true)
    location.reload()
  }

  async function deleteSkill(name, button) {
    if (!confirm('删除平台技能 ' + name + '？')) return
    button.disabled = true
    await post('/_dsh/admin/skills/delete', { name })
    message('技能已删除。', true)
    location.reload()
  }

  document.addEventListener('click', function (event) {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (target.dataset.tab) return switchTab(target.dataset.tab)
    if (target.dataset.skillDel) {
      deleteSkill(target.dataset.skillDel, target).catch(function (err) { message(err.message, false) })
      return
    }
    if (target.id === 'addMcp') {
      state.mcp = (state.mcp || []).concat([{ name: '', transport: 'streamable-http', args: [], env: {}, headers: {} }])
      return renderMcp()
    }
    if (target.dataset.mcpDel !== undefined) {
      state.mcp.splice(Number(target.dataset.mcpDel), 1)
      return renderMcp()
    }
    if (target.id === 'addAgent') {
      state.agents = (state.agents || []).concat([{ id: '', name: '', order: 100, description: '', persona: '', tools: [] }])
      return renderAgents()
    }
    if (target.dataset.agentDel !== undefined) {
      state.agents.splice(Number(target.dataset.agentDel), 1)
      return renderAgents()
    }
    if (target.id === 'saveSkill') {
      target.disabled = true
      saveSkill().catch(function (err) { message(err.message, false) }).finally(function () { target.disabled = false })
      return
    }
    if (target.id === 'saveMcp') {
      target.disabled = true
      post('/_dsh/admin/mcp', { servers: collectMcp() })
        .then(function () { message('MCP 已发布，平台所有账号生效。', true); return refresh() })
        .catch(function (err) { message(err.message, false) })
        .finally(function () { target.disabled = false })
      return
    }
    if (target.id === 'saveAgents') {
      target.disabled = true
      post('/_dsh/admin/agents', { agents: collectAgents() })
        .then(function () { message('智能体已发布，新建会话可选择。', true); return refresh() })
        .catch(function (err) { message(err.message, false) })
        .finally(function () { target.disabled = false })
      return
    }
    if (target.id === 'reloadHistory') {
      loadHistory().catch(function (err) { message(err.message, false) })
      return
    }
    if (target.dataset.pendingApprove) {
      target.disabled = true
      post('/_dsh/admin/pending/approve', { id: target.dataset.pendingApprove })
        .then(function () { message('已通过并发布。', true); return refresh() })
        .catch(function (err) { message(err.message, false) })
        .finally(function () { target.disabled = false })
      return
    }
    if (target.dataset.pendingReject) {
      if (!confirm('拒绝该发布申请？')) return
      target.disabled = true
      post('/_dsh/admin/pending/reject', { id: target.dataset.pendingReject })
        .then(function () { message('已拒绝该申请。', true); return refresh() })
        .catch(function (err) { message(err.message, false) })
        .finally(function () { target.disabled = false })
      return
    }
    if (target.dataset.rollback) {
      if (!confirm('回滚到快照 ' + target.dataset.rollback + '？当前发布状态会被记为一条新历史。')) return
      target.disabled = true
      post('/_dsh/admin/rollback', { id: target.dataset.rollback })
        .then(function () { message('已回滚。', true); return refresh() })
        .then(function () { return loadHistory() })
        .catch(function (err) { message(err.message, false) })
        .finally(function () { target.disabled = false })
    }
  })

  renderSkills()
  renderMcp()
  renderAgents()
  renderPending()
})()
