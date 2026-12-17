/**
 * Shared Chromium runtime: owns one browser process and one CDP connection
 * shared by multiple per-Session tab groups (`BrowserSession`).
 *
 * Keeping one process per profile directory avoids Chromium's `SingletonLock`
 * contention, cuts memory compared to spawning a browser per chat Session, and
 * lets concurrent Sessions drive isolated tabs without interrupting each other.
 * @module dsh-browser/host/runtime
 */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { connectCdp, type CdpConnection } from './cdp.ts'
import { launchBrowser, type Launch } from './launcher.ts'
import type { Log } from './log.ts'

/** Configuration for one shared Chromium process. */
export interface SharedRuntimeOptions {
  readonly log: Log
  readonly executablePath: string
  readonly profileRoot: string
  readonly profileKind: 'persistent' | 'ephemeral'
  readonly headed: boolean
  readonly viewport: { width: number; height: number }
  readonly startTimeoutMs: number
  readonly chromiumArgs?: readonly string[]
  /** Called once the runtime closes cleanly after its last owner leaves or on explicit dispose. */
  readonly onClosed?: () => void
}

/** Consumer registered against a {@link SharedBrowserRuntime}. */
export interface RuntimeOwner {
  onRuntimeConnectionLost(error: Error): void
}

/**
 * Lazily started Chromium process shared across multiple {@link RuntimeOwner}s.
 * Starts on first {@link acquire} and shuts down when the last owner releases
 * or when {@link dispose} is called.
 */
export class SharedBrowserRuntime {
  readonly profileRoot: string
  readonly headed: boolean
  private readonly options: SharedRuntimeOptions
  private readonly owners = new Set<RuntimeOwner>()
  private launch: Launch | undefined
  private connection: CdpConnection | undefined
  private starting: Promise<CdpConnection> | undefined
  private closing: Promise<void> | undefined
  private disposed = false

  constructor(options: SharedRuntimeOptions) {
    this.options = options
    this.profileRoot = options.profileRoot
    this.headed = options.headed
  }

  /** Number of active sessions attached to this runtime. */
  get ownerCount(): number { return this.owners.size }

  /** PID of the underlying Chromium process, if currently running. */
  get pid(): number | undefined { return this.launch?.pid }

  /** Whether the underlying CDP connection is open right now. */
  get connected(): boolean { return this.connection !== undefined && this.connection.open }

  /** Register a session as an active consumer of this runtime. */
  attach(owner: RuntimeOwner): void {
    this.owners.add(owner)
  }

  /**
   * Unregister a session; closes Chromium once no sessions remain.
   * @param owner - Session leaving this runtime.
   * @param reason - Diagnostic reason when this triggers shutdown.
   */
  async detach(owner: RuntimeOwner, reason: string): Promise<void> {
    this.owners.delete(owner)
    if (this.owners.size === 0) {
      await this.dispose(reason)
    }
  }

  /**
   * Ensure the shared Chromium process is running and return its CDP connection.
   * Concurrent callers share a single startup promise.
   * @param owner - Calling session, automatically attached.
   * @returns Live browser-level CDP connection.
   */
  async acquire(owner: RuntimeOwner): Promise<CdpConnection> {
    if (this.disposed) throw new Error('the shared browser runtime has been disposed')
    this.owners.add(owner)
    if (this.closing !== undefined) await this.closing
    if (this.disposed) throw new Error('the shared browser runtime has been disposed')
    if (this.connection !== undefined && this.connection.open) return this.connection
    if (this.starting === undefined) this.starting = this.start()
    return await this.starting
  }

  /**
   * Terminate the shared Chromium process and release its profile directory if ephemeral.
   * Idempotent; concurrent callers await the same shutdown.
   * @param reason - Diagnostic reason logged on close.
   */
  async dispose(reason: string): Promise<void> {
    if (this.closing !== undefined) return await this.closing
    this.disposed = true
    this.closing = (async () => {
      const pending = this.starting
      this.starting = undefined
      if (pending !== undefined) {
        await pending.catch(() => {})
      }
      const connection = this.connection
      this.connection = undefined
      connection?.close()
      const launch = this.launch
      this.launch = undefined
      if (launch !== undefined) {
        this.options.log.info(`closing shared Chromium (${reason})`)
        await launch.close().catch((error: unknown) => {
          this.options.log.warn('shared Chromium close failed', error)
        })
        if (this.options.profileKind === 'ephemeral') {
          rmSync(launch.profileDir, { recursive: true, force: true })
        }
      }
      this.owners.clear()
      this.options.onClosed?.()
    })()
    await this.closing
  }

  private async start(): Promise<CdpConnection> {
    let launch: Launch | undefined
    try {
      mkdirSync(this.options.profileRoot, { recursive: true, mode: 0o700 })
      launch = await launchBrowser({
        executablePath: this.options.executablePath,
        profileDir: join(this.options.profileRoot, 'chromium'),
        headed: this.options.headed,
        viewport: this.options.viewport,
        startTimeoutMs: this.options.startTimeoutMs,
        ...(this.options.chromiumArgs === undefined ? {} : { args: this.options.chromiumArgs }),
      })
      if (this.disposed) {
        await launch.close().catch(() => {})
        throw new Error('the shared browser runtime was disposed during startup')
      }
      this.launch = launch
      this.options.log.info(`shared browser started: ${launch.version} on port ${launch.port}`)
      const { connection } = await connectCdp(launch.webSocketDebuggerUrl)
      if (this.disposed) {
        connection.close()
        await launch.close().catch(() => {})
        this.launch = undefined
        throw new Error('the shared browser runtime was disposed during startup')
      }
      this.connection = connection
      connection.onClose((error) => { this.handleConnectionLost(connection, error) })
      return connection
    } catch (error) {
      this.starting = undefined
      this.connection = undefined
      if (launch !== undefined) {
        this.launch = undefined
        await launch.close().catch(() => {})
        if (this.options.profileKind === 'ephemeral') {
          rmSync(launch.profileDir, { recursive: true, force: true })
        }
      }
      throw error
    }
  }

  private handleConnectionLost(closedConnection: CdpConnection, error: Error): void {
    if (this.disposed || this.connection !== closedConnection) return
    this.options.log.warn('shared browser connection closed', error)
    this.connection = undefined
    this.launch = undefined
    this.starting = undefined
    for (const owner of [...this.owners]) {
      owner.onRuntimeConnectionLost(error)
    }
  }
}
