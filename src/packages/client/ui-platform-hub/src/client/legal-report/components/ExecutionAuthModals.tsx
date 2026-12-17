import { t as legalReportT } from '../locales/index.ts'
import React, { useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Lock,
  Monitor,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react'
import { legalUrl } from '../utils/legalApi.ts'
import type {
  BrowserTakeoverDecision,
  BrowserTakeoverPrompt,
  UKeyBridgePrompt,
  UKeyBridgeDecision,
  KeyAuthDecision,
  KeyAuthPrompt,
} from '../types/report.ts'

interface KeyRenewalModalProps {
  prompt: KeyAuthPrompt
  onResolve: (decision: KeyAuthDecision) => void
  onMinimize: () => void
}

/** Prompt for a replacement API key or a skipped system. */
export const KeyRenewalModal: React.FC<KeyRenewalModalProps> = ({
  prompt,
  onResolve,
  onMinimize,
}) => {
  const [newKey, setNewKey] = useState('')
  const [showPlain, setShowPlain] = useState(false)
  const [errorText, setErrorText] = useState('')

  useEffect(() => {
    setNewKey('')
    setShowPlain(false)
    setErrorText('')
  }, [prompt.skillId])

  const handleConfirm = () => {
    const trimmed = newKey.trim()
    if (!trimmed) {
      setErrorText('请输入新的有效接入密钥')
      return
    }
    onResolve({ action: 'update_key', newKey: trimmed })
  }

  return (
    <div
      className="sz-modal-backdrop sz-modal-backdrop--high"
      role="dialog"
      aria-modal="true"
    >
      <div className="sz-modal sz-modal--md">
        <div className="sz-modal-header">
          <div className="sz-modal-title-group">
            <KeyRound className="sz-icon-16 sz-text-warning" />
            <h3 className="sz-modal-title">
              {prompt.systemName} {legalReportT('legalReport.components.ExecutionAuthModals.1')}</h3>
          </div>
          <button
            type="button"
            onClick={onMinimize}
            title={legalReportT('legalReport.components.ExecutionAuthModals.2')}
            className="sz-btn-icon"
            aria-label={legalReportT('legalReport.components.ExecutionAuthModals.3')}
          >
            <X className="sz-icon-16" />
          </button>
        </div>

        <div className="sz-modal-body">
          <div className="sz-alert-warning">
            <AlertCircle
              className="sz-icon-16 sz-text-warning"
              style={{ marginTop: '2px' }}
            />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 500 }}>{prompt.errorMsg}</div>
              <div
                className="tabular-num sz-text-secondary sz-truncate"
                style={{ fontSize: '12px', marginTop: '4px' }}
              >
                {prompt.targetUrl}
              </div>
            </div>
          </div>

          <div>
            <div className="sz-rule-key-head">
              <label
                htmlFor="modal-new-api-key"
                className="sz-rule-key-label"
              >
                {legalReportT('legalReport.components.ExecutionAuthModals.4')}</label>
              <button
                type="button"
                onClick={() => {
                  const demoKey = `fz-key-${prompt.skillId.replace(
                    'skill_',
                    '',
                  )}-${Date.now().toString(36).slice(-6)}`
                  setNewKey(demoKey)
                  setShowPlain(true)
                  setErrorText('')
                }}
                className="sz-btn-link sz-btn-link--sm"
              >
                {legalReportT('legalReport.components.ExecutionAuthModals.5')}</button>
            </div>
            <div className="sz-input-wrap">
              <input
                id="modal-new-api-key"
                type={showPlain ? 'text' : 'password'}
                value={newKey}
                onChange={(e) => {
                  setNewKey(e.target.value)
                  if (errorText) setErrorText('')
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleConfirm()
                }}
                autoFocus
                placeholder={legalReportT('legalReport.components.ExecutionAuthModals.6')}
                className="sz-input sz-input--with-right tabular-num"
              />
              <button
                type="button"
                onClick={() =>{  setShowPlain(v => !v) }}
                className="sz-input-eye"
                aria-label={showPlain ? legalReportT('legalReport.components.ExecutionAuthModals.7') : legalReportT('legalReport.components.ExecutionAuthModals.8')}
              >
                {showPlain ? (
                  <EyeOff className="sz-icon-16" />
                ) : (
                  <Eye className="sz-icon-16" />
                )}
              </button>
            </div>
            {errorText ? (
              <div
                className="sz-text-danger"
                style={{ fontSize: '12px', marginTop: '6px' }}
              >
                {errorText}
              </div>
            ) : (
              <div
                className="sz-text-muted"
                style={{ fontSize: '12px', marginTop: '6px' }}
              >
                {legalReportT('legalReport.components.ExecutionAuthModals.9')}{prompt.systemName} {legalReportT('legalReport.components.ExecutionAuthModals.10')}</div>
            )}
          </div>
        </div>

        <div className="sz-modal-footer sz-modal-footer--between">
          <button
            type="button"
            onClick={() =>{  onResolve({ action: 'skip' }) }}
            className="sz-btn-link sz-btn-link--sm sz-btn-link--muted"
          >
            {legalReportT('legalReport.components.ExecutionAuthModals.11')}</button>
          <div className="sz-modal-footer-group">
            <button
              type="button"
              onClick={onMinimize}
              className="sz-btn sz-btn-secondary"
            >
              {legalReportT('legalReport.components.ExecutionAuthModals.12')}</button>
            <button
              type="button"
              onClick={handleConfirm}
              className="sz-btn sz-btn-primary"
            >
              {legalReportT('legalReport.components.ExecutionAuthModals.13')}</button>
          </div>
        </div>
      </div>
    </div>
  )
}

const CAPTCHA_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function generateCaptchaCode(): string {
  let code = ''
  for (let i = 0; i < 4; i += 1) {
    code += CAPTCHA_CHARS.charAt(Math.floor(Math.random() * CAPTCHA_CHARS.length))
  }
  return code
}

interface RemoteBrowserTakeoverModalProps {
  prompt: BrowserTakeoverPrompt
  onResolve: (decision: BrowserTakeoverDecision) => void
  onMinimize: () => void
}

const SimulatedTakeoverModal: React.FC<
  RemoteBrowserTakeoverModalProps
> = ({ prompt, onResolve, onMinimize }) => {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [captchaCode, setCaptchaCode] = useState<string>(() =>
    generateCaptchaCode(),
  )
  const [captchaInput, setCaptchaInput] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [handingBack, setHandingBack] = useState(false)

  useEffect(() => {
    setUsername('')
    setPassword('')
    setShowPwd(false)
    setCaptchaCode(generateCaptchaCode())
    setCaptchaInput('')
    setErrorMsg('')
    setHandingBack(false)
  }, [prompt.skillId])

  const svgGlyphs = useMemo(() => {
    return captchaCode.split('').map((ch, idx) => ({
      ch,
      x: 18 + idx * 24,
      y: 26 + (idx % 2 === 0 ? -2 : 3),
      rot: (idx % 2 === 0 ? -1 : 1) * (6 + idx * 3),
      color: ['#1D2129', '#165DFF', '#0E42D2', '#272E3B'][idx % 4],
    }))
  }, [captchaCode])

  const refreshCaptcha = () => {
    setCaptchaCode(generateCaptchaCode())
    setCaptchaInput('')
    if (errorMsg) setErrorMsg('')
  }

  const handleFillDemo = () => {
    setUsername('fz_330102')
    setPassword('Fz@2026#04')
    setCaptchaInput(captchaCode)
    setErrorMsg('')
  }

  const handleSubmitOk = () => {
    if (handingBack) return
    if (!username.trim()) {
      setErrorMsg('请输入内网登录账号或警号')
      return
    }
    if (!password.trim()) {
      setErrorMsg('请输入登录密码')
      return
    }
    if (!captchaInput.trim()) {
      setErrorMsg('请输入图形验证码')
      return
    }
    if (captchaInput.trim().toUpperCase() !== captchaCode.toUpperCase()) {
      setErrorMsg('图形验证码不正确，请重新输入')
      refreshCaptcha()
      return
    }

    setErrorMsg('')
    setHandingBack(true)
    setTimeout(() => {
      onResolve({ action: 'complete_login', username: username.trim() })
    }, 520)
  }

  return (
    <div
      className="sz-modal-backdrop sz-modal-backdrop--high"
      role="dialog"
      aria-modal="true"
    >
      <div className="sz-modal sz-modal--wide">
        {/* Top Simulated Remote Browser Bar (Server-streamed session chrome) */}
        <div className="sz-rb-chrome">
          <div className="sz-rb-chrome-left">
            <Monitor className="sz-icon-16" style={{ color: '#94BFFF' }} />
            <span
              className="sz-nowrap"
              style={{ fontSize: '13px', fontWeight: 600 }}
            >
              {legalReportT('legalReport.components.ExecutionAuthModals.14')}{prompt.systemName}
            </span>
            <span style={{ color: '#86909C' }} aria-hidden="true">
              |
            </span>
            <span
              className="sz-truncate"
              style={{ fontSize: '12px', color: '#C9CDD4' }}
            >
              {legalReportT('legalReport.components.ExecutionAuthModals.15')}</span>
          </div>

          <button
            type="button"
            disabled={handingBack}
            onClick={onMinimize}
            title={legalReportT('legalReport.components.ExecutionAuthModals.16')}
            className="sz-rb-chrome-close"
            aria-label={legalReportT('legalReport.components.ExecutionAuthModals.17')}
          >
            <X className="sz-icon-16" />
          </button>
        </div>

        {/* Read-Only Intranet Address Bar */}
        <div className="sz-rb-addrbar">
          <Lock className="sz-icon-14 sz-text-success" />
          <div className="sz-rb-url tabular-num sz-truncate">
            {prompt.targetUrl}
          </div>
          <span
            className="sz-text-muted sz-nowrap"
            style={{ fontSize: '12px' }}
          >
            {legalReportT('legalReport.components.ExecutionAuthModals.18')}{prompt.menuPath}
          </span>
        </div>

        {/* Simulated Intranet System Login Viewport */}
        <div className="sz-rb-viewport">
          <div className="sz-rb-portal">
            {/* Left Intranet Portal Identity Panel */}
            <div className="sz-rb-portal-left">
              <div className="sz-rb-portal-top">
                <div className="sz-rb-portal-badge">
                  <ShieldCheck className="sz-icon-16" />
                  <span>{legalReportT('legalReport.components.ExecutionAuthModals.19')}</span>
                </div>
                <h4 className="sz-rb-portal-title">{prompt.systemName}</h4>
                <div className="sz-rb-portal-desc">{prompt.menuPath}</div>
              </div>

              <div className="sz-rb-portal-steps">
                <div style={{ fontWeight: 500, color: '#FFFFFF' }}>
                  {legalReportT('legalReport.components.ExecutionAuthModals.20')}</div>
                <div>{legalReportT('legalReport.components.ExecutionAuthModals.21')}</div>
                <div>{legalReportT('legalReport.components.ExecutionAuthModals.22')}</div>
                <div>{legalReportT('legalReport.components.ExecutionAuthModals.23')}</div>
              </div>
            </div>

            {/* Right Login Form */}
            <div className="sz-rb-portal-right">
              <div className="sz-rb-form-head">
                <h5 className="sz-modal-title">{legalReportT('legalReport.components.ExecutionAuthModals.24')}</h5>
                <button
                  type="button"
                  disabled={handingBack}
                  onClick={handleFillDemo}
                  className="sz-btn-link sz-btn-link--sm"
                >
                  {legalReportT('legalReport.components.ExecutionAuthModals.25')}</button>
              </div>

              <div className="sz-rb-form-fields">
                <div>
                  <label
                    htmlFor="remote-login-user"
                    className="sz-field-label"
                  >
                    {legalReportT('legalReport.components.ExecutionAuthModals.26')}</label>
                  <input
                    id="remote-login-user"
                    type="text"
                    value={username}
                    disabled={handingBack}
                    onChange={(e) => {
                      setUsername(e.target.value)
                      if (errorMsg) setErrorMsg('')
                    }}
                    autoFocus
                    placeholder={legalReportT('legalReport.components.ExecutionAuthModals.27')}
                    className="sz-input"
                  />
                </div>

                <div>
                  <label
                    htmlFor="remote-login-pwd"
                    className="sz-field-label"
                  >
                    {legalReportT('legalReport.components.ExecutionAuthModals.28')}</label>
                  <div className="sz-input-wrap">
                    <input
                      id="remote-login-pwd"
                      type={showPwd ? 'text' : 'password'}
                      value={password}
                      disabled={handingBack}
                      onChange={(e) => {
                        setPassword(e.target.value)
                        if (errorMsg) setErrorMsg('')
                      }}
                      placeholder={legalReportT('legalReport.components.ExecutionAuthModals.29')}
                      className="sz-input sz-input--with-right"
                    />
                    <button
                      type="button"
                      onClick={() =>{  setShowPwd(v => !v) }}
                      className="sz-input-eye"
                      aria-label={showPwd ? legalReportT('legalReport.components.ExecutionAuthModals.30') : legalReportT('legalReport.components.ExecutionAuthModals.31')}
                    >
                      {showPwd ? (
                        <EyeOff className="sz-icon-16" />
                      ) : (
                        <Eye className="sz-icon-16" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="remote-login-captcha"
                    className="sz-field-label"
                  >
                    {legalReportT('legalReport.components.ExecutionAuthModals.32')}</label>
                  <div className="sz-captcha-row">
                    <input
                      id="remote-login-captcha"
                      type="text"
                      value={captchaInput}
                      disabled={handingBack}
                      onChange={(e) => {
                        setCaptchaInput(e.target.value)
                        if (errorMsg) setErrorMsg('')
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSubmitOk()
                      }}
                      maxLength={6}
                      placeholder={legalReportT('legalReport.components.ExecutionAuthModals.33')}
                      className="sz-input sz-captcha-input tabular-num"
                    />

                    {/* Clickable Offline SVG Captcha */}
                    <button
                      type="button"
                      disabled={handingBack}
                      onClick={refreshCaptcha}
                      title={legalReportT('legalReport.components.ExecutionAuthModals.34')}
                      className="sz-captcha-btn"
                    >
                      <svg
                        width="108"
                        height="32"
                        viewBox="0 0 108 32"
                        style={{ userSelect: 'none' }}
                        aria-label={legalReportT('legalReport.components.ExecutionAuthModals.35')}
                      >
                        <rect width="108" height="32" fill="#F2F6FF" rx="2" />
                        <line
                          x1="6"
                          y1="8"
                          x2="102"
                          y2="24"
                          stroke="#BEDAFF"
                          strokeWidth="1.2"
                        />
                        <line
                          x1="12"
                          y1="26"
                          x2="96"
                          y2="6"
                          stroke="#D4E6FF"
                          strokeWidth="1.2"
                        />
                        {svgGlyphs.map((g, i) => (
                          <text
                            key={i}
                            x={g.x}
                            y={g.y}
                            fill={g.color}
                            fontSize="19"
                            fontWeight="700"
                            fontFamily="Consolas, 'Courier New', monospace"
                            transform={`rotate(${g.rot} ${g.x} ${g.y})`}
                          >
                            {g.ch}
                          </text>
                        ))}
                      </svg>
                      <RefreshCw className="sz-icon-14 sz-text-muted" />
                    </button>
                  </div>
                </div>

                {errorMsg && (
                  <div className="sz-rb-error">
                    <AlertCircle className="sz-icon-14" />
                    <span>{errorMsg}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Smooth Hand-back Overlay after clicking OK (solid translucent, Win7 friendly) */}
          {handingBack && (
            <div className="sz-rb-handback">
              <CheckCircle2 className="sz-icon-32 sz-text-success" />
              <div
                className="sz-text-primary"
                style={{ fontSize: '15px', fontWeight: 600 }}
              >
                {legalReportT('legalReport.components.ExecutionAuthModals.36')}</div>
              <div className="sz-text-muted" style={{ fontSize: '12px' }}>
                {legalReportT('legalReport.components.ExecutionAuthModals.37')}{prompt.systemName} {legalReportT('legalReport.components.ExecutionAuthModals.38')}</div>
            </div>
          )}
        </div>

        {/* Bottom Action Footer */}
        <div className="sz-rb-footer">
          <div className="sz-rb-footer-hint">
            <Globe className="sz-icon-14 sz-text-brand" />
            <span>
              {legalReportT('legalReport.components.ExecutionAuthModals.39')}</span>
          </div>
          <div className="sz-modal-footer-group">
            <button
              type="button"
              disabled={handingBack}
              onClick={() =>{  onResolve({ action: 'skip' }) }}
              className="sz-btn sz-btn-secondary"
            >
              {legalReportT('legalReport.components.ExecutionAuthModals.40')}</button>
            <button
              type="button"
              disabled={handingBack}
              onClick={handleSubmitOk}
              className="sz-btn sz-btn-primary"
            >
              {handingBack ? (
                <>
                  <RefreshCw className="sz-icon-14 sz-spin" />
                  <span>{legalReportT('legalReport.components.ExecutionAuthModals.41')}</span>
                </>
              ) : (
                <span>{legalReportT('legalReport.components.ExecutionAuthModals.42')}</span>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Prompt for a local certificate session or an explicitly labelled manual response. */
export const UKeyClientBridgeModal: React.FC<{
  prompt: UKeyBridgePrompt
  onResolve: (decision: UKeyBridgeDecision) => void
}> = ({ prompt, onResolve }) => {
  const [raw, setRaw] = useState('')
  return <div className="sz-modal-backdrop sz-modal-backdrop--high" role="dialog" aria-modal="true">
    <div className="sz-modal sz-modal--lg">
      <div className="sz-modal-header"><h3 className="sz-modal-title">{prompt.systemName} · {legalReportT('bridge.ext')}</h3></div>
      <div className="sz-modal-body">
        <div role="alert" className="sz-alert-danger">{prompt.errorMsg}</div>
        <code className="sz-bridge-url">{prompt.requestUrl}</code>
        <p>{legalReportT('bridge.instructions')}</p>
        <div className="sz-bridge-actions">
          <a href={prompt.extensionDownloadUrl} download>{legalReportT('bridge.zip')}</a>
          <a href={prompt.legacyExtensionDownloadUrl} download>{legalReportT('bridge.oldZip')}</a>
          <a href={prompt.installGuidePdfUrl ?? legalUrl('extension-install-guide.pdf')} download="DSH浏览器扩展手动安装教程.pdf">{legalReportT('bridge.guidePdf')}</a>
        </div>
        <p>{legalReportT('bridge.login')}</p><p>{legalReportT('bridge.retryStep')}</p>
        <details>
          <summary>{legalReportT('bridge.paste')}</summary>
          <textarea className="sz-textarea" rows={7} placeholder={legalReportT('bridge.pasteHint')}
            value={raw} onChange={(e) => { setRaw(e.target.value) }} />
          <button type="button" className="sz-btn sz-btn-secondary" disabled={!raw.trim()}
            onClick={() => { onResolve({ action: 'manual_json', rawPayload: raw }) }}>{legalReportT('bridge.submit')}</button>
        </details>
      </div>
      <div className="sz-modal-footer">
        <button type="button" className="sz-btn sz-btn-secondary" onClick={() => { onResolve({ action: 'skip' }) }}>{legalReportT('bridge.skip')}</button>
        <button type="button" className="sz-btn sz-btn-secondary" onClick={() => { onResolve({ action: 'use_demo' }) }}>{legalReportT('bridge.useDemo')}</button>
        <button type="button" className="sz-btn sz-btn-primary" onClick={() => { onResolve({ action: 'retry' }) }}>{legalReportT('bridge.retry')}</button>
      </div>
    </div>
  </div>
}

function modifiers(event: React.MouseEvent | React.KeyboardEvent) {
  return Number(event.altKey) + Number(event.ctrlKey) * 2 + Number(event.metaKey) * 4 + Number(event.shiftKey) * 8
}

const virtualKeys: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Shift: 16, Control: 17, Alt: 18, Escape: 27, PageUp: 33, PageDown: 34,
  End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Insert: 45, Delete: 46,
}

function LiveTakeover({ prompt, onResolve }: RemoteBrowserTakeoverModalProps) {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const socket = React.useRef<WebSocket | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<'pending' | 'ready' | 'error'>('pending')
  const [address, setAddress] = useState(prompt.targetUrl)
  const send = (frame: object) => {
    const ws = socket.current
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame))
  }
  useEffect(() => {
    const endpoint = new URL('api/dsh-browser/ws', document.baseURI)
    endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:'
    if (!prompt.liveBrowserAgentId) return
    endpoint.searchParams.set('agentId', prompt.liveBrowserAgentId)
    setState('pending')
    const ws = new WebSocket(endpoint)
    socket.current = ws
    ws.binaryType = 'arraybuffer'
    ws.onopen = () => {
      send({ t: 'hello', proto: 1 })
      send({ t: 'control', action: 'take' })
    }
    ws.onerror = ws.onclose = () => { setState('error') }
    ws.onmessage = async (event: MessageEvent<string | ArrayBuffer>) => {
      if (typeof event.data === 'string') {
        const frame = JSON.parse(event.data) as { t: string; url?: string }
        if (frame.t === 'nav' && frame.url) setAddress(frame.url)
        if (frame.t === 'error') setState('error')
        return
      }
      const bytes = new DataView(event.data)
      if (bytes.byteLength <= 5 || bytes.getUint8(0) !== 1) return
      try {
        const bitmap = await createImageBitmap(new Blob([event.data.slice(5)], { type: 'image/jpeg' }))
        if (socket.current === ws) {
          canvas.current?.getContext('2d')?.drawImage(bitmap, 0, 0, 1440, 900)
          setState('ready')
        }
        bitmap.close()
      } catch {
        if (socket.current === ws) setState('error')
      } finally {
        if (socket.current === ws) send({ t: 'ack', frameId: bytes.getUint32(1) })
      }
    }
    return () => {
      ws.onmessage = ws.onopen = ws.onerror = ws.onclose = null
      send({ t: 'control', action: 'release' })
      socket.current = null
      ws.close()
    }
  }, [attempt, prompt.liveBrowserAgentId])
  const point = (e: React.MouseEvent) => {
    const box = e.currentTarget.getBoundingClientRect()
    return { x: Math.round((e.clientX - box.left) * 1440 / box.width), y: Math.round((e.clientY - box.top) * 900 / box.height) }
  }
  const mouse = (e: React.MouseEvent, type: string) => {
    if (type === 'down') canvas.current?.focus()
    send({ t: 'mouse', type, ...point(e), button: e.button, clickCount: e.detail, modifiers: modifiers(e) })
  }
  const key = (e: React.KeyboardEvent, type: string) => {
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyV') return
    e.preventDefault()
    send({ t: 'key', type, key: e.key, code: e.code,
      vk: virtualKeys[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase().charCodeAt(0) : 0), modifiers: modifiers(e),
      text: type === 'down' && e.key.length === 1 && !e.ctrlKey && !e.metaKey ? e.key : undefined })
  }
  return <div className="sz-modal-backdrop sz-modal-backdrop--high" role="dialog" aria-modal="true">
    <div className="sz-modal sz-modal--wide">
      <div className="sz-modal-header">
        <h3 className="sz-modal-title">{prompt.systemName} · {legalReportT('bridge.loginTitle')}</h3>
        <code className="sz-truncate">{address}</code>
      </div>
      <div className="sz-modal-body">
        {state === 'pending' && legalReportT('bridge.checking')}
        {state === 'error' && <div role="alert">{legalReportT('bridge.mirrorError')}
          <button type="button" className="sz-btn sz-btn-secondary" onClick={() => { setAttempt(n => n + 1) }}>{legalReportT('bridge.reconnect')}</button>
        </div>}
        <canvas ref={canvas} tabIndex={0} width={1440} height={900} className="sz-bridge-mirror" aria-label={legalReportT('bridge.loginTitle')}
          onMouseDown={(e) => { mouse(e, 'down') }} onMouseUp={(e) => { mouse(e, 'up') }} onMouseMove={(e) => { mouse(e, 'move') }}
          onContextMenu={(e) => { e.preventDefault() }} onWheel={(e) => { send({ t: 'wheel', ...point(e), dx: e.deltaX, dy: e.deltaY }) }}
          onKeyDown={(e) => { key(e, 'down') }} onKeyUp={(e) => { key(e, 'up') }}
          onPaste={(e) => { e.preventDefault(); send({ t: 'text', text: e.clipboardData.getData('text/plain') }) }} />
      </div>
      <div className="sz-modal-footer">
        <button type="button" className="sz-btn sz-btn-secondary" onClick={() => { onResolve({ action: 'skip' }) }}>{legalReportT('bridge.skip')}</button>
        <button type="button" disabled={state !== 'ready'} className="sz-btn sz-btn-primary" onClick={() => { onResolve({ action: 'complete_login' }) }}>{legalReportT('bridge.done')}</button>
      </div>
    </div>
  </div>
}

/** Interactive login surface for real and demo collection rules. */
export const RemoteBrowserTakeoverModal: React.FC<RemoteBrowserTakeoverModalProps> = props =>
  props.prompt.liveBrowserAgentId ? <LiveTakeover {...props} /> : <SimulatedTakeoverModal {...props} />
