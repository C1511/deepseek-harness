---
description: "Session-scoped Chromium tools with a live sidebar mirror and human takeover."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-browser

English | [中文](README.zh.md)

## Summary

A real Chromium beside each conversation. The Agent receives `browser_*` tools; the user watches the same page in the right Sidebar and can take control for sign-in, captcha, or another manual step. Input is sent directly to Chromium over the authenticated Connection WebSocket, not through the model.

## Legal report evidence

The legal report workbench uses a dedicated 1440 × 900 Chromium session. Take control to sign in and return control to capture the page. Each captured metric links to its rectangle on the image.

For a local USB key, download the browser extension in report settings, unpack it and load it in the browser that holds the authenticated session. Approve only trusted workbench and endpoint addresses. `browser_client_fetch` requires an open workbench with a connected extension. A standalone IE session cannot be shared with Chromium. Paste the interface response into the workbench for manual entry in that case.

`browser_render_static_screenshot` renders populated HTML offline and saves a PNG in the Session working directory. Use `data-metric-key` on each value to return its pixel bounds. Without Host Chromium the workbench can still draw a local summary of the returned data.

## Upstream

This package is a source port of [`@noext34/dsh-browser` 0.4.3](https://github.com/Noext/dsh-browser), preserved under the MIT license in [`LICENSE`](LICENSE). The port uses the repository's Connection base-path handling, locale service, semantic theme tokens, build graph, and multi-user Chromium defaults. It also makes failed or idle-reclaimed sessions retryable, forwards `chromiumArgs` to the launcher, and delivers Agent takeover requests to new and connected viewers.

## Use

The `dsh-browser` row in the Web app loads both halves. Open **Remote browser** in the right Sidebar, or let the Agent call `browser_open`. The Agent can navigate, read and snapshot the page, click, type, press keys, select and check controls, upload files, wait, capture screenshots, and manage tabs.

`browser_screenshot` writes a PNG into the Session's current working directory and returns its absolute path. An optional `path` selects another relative or absolute PNG destination within that directory; omitted paths use a unique `browser-screenshot-<id>.png` name. The image is also stored through the existing attachment service. Chromium starts with the UTF-8 `C.UTF-8` locale, and the Linux image carries Noto CJK plus the fontconfig/DejaVu/Liberation fallback stack.

- **Take control** transfers the lease to the user and denies Agent browser tools.
- **Done — hand back** resolves a pending `browser_request_human` call and returns the lease.
- A cancelled Agent request leaves the user in control. A timeout returns control to the Agent.
- Collapsing the pane stops its viewer stream; the idle timeout can later reclaim Chromium. The next tool call or viewer starts a new browser with the same persistent Profile.

A tab the page opens itself, such as a `target="_blank"` link or a sign-in popup, joins the tab list through target discovery and becomes the tab the mirror shows, so following a link does not leave the mirror on the page that opened it. Chromium paints only the tab in front and a hidden tab yields no screencast frames; selecting a tab or falling back to another one therefore brings that tab to the front as well. The strip under the address bar lists every tab: choose one, close it, or open a new one. The empty tab Chromium opens at launch predates discovery and stays out of the tab list.

Only the active tab owns a screencast. Creating, selecting, and closing tabs transfers that stream, including fallback to the remaining tab after an active tab closes. A top-level document navigation restarts the stream behind an epoch guard so an older navigation cannot resurrect a stopped view. Viewers register before streaming starts, a dropped frame is acknowledged rather than allowed to stall Chromium, and reattachment releases a stale pending frame. A five-second watchdog and bounded socket backpressure prevent a frozen viewer from stopping later frames. Binary conversion, drawing, and acknowledgement share one ordered queue; view-tagged frames from inactive tabs are acknowledged but never painted. Protocol 2 negotiates these identities only after the ready handshake, while older clients continue with legacy frames. Navigation clears the old canvas, and Blob frames use `FileReader` when `Blob.arrayBuffer()` is unavailable.

Chromium starts lazily. The executable is discovered from `DSH_BROWSER_EXECUTABLE`, Playwright's cache, or common system locations. The multi-user image sets `/usr/bin/chromium`, `headed: false`, `maxSessions: 1`, and `--no-sandbox --disable-dev-shm-usage`; the latter switches are container-specific and are not forced on other Hosts.

## Configuration

| Field | Default | Purpose |
| --- | --- | --- |
| `executablePath` | discovered | Chromium executable |
| `headed` | `true` | Show a Host window; false uses Chromium's new headless mode |
| `persistentProfile` | `true` | Keep cookies and logins under `$DSH_HOME/browser-profiles` |
| `width`, `height` | `1280 × 800` | Viewport before the pane reports its size |
| `quality` | `62` | Screencast JPEG quality, 20–95 |
| `maxSessions` | `2` | Concurrent Chromium processes per Host |
| `humanIdleMs` | `600000` | Human lease idle expiry; zero disables it |
| `idleTimeoutMs` | `300000` | Reclaim an unwatched idle browser; zero disables it |
| `startUrl` | `about:blank` | Initial HTTP(S) page |
| `chromiumArgs` | none | Additional Chromium switches |

Editable fields use Cordis volatile configuration. Browser Profiles are credentials: the directory is created with mode `0700` and lives in the owning account's persistent home. Account deletion or archival therefore handles it with the rest of that home.

## Model Experience

The package adds no baseline prompt or provider request. Tool definitions occupy the ordinary tool catalog. Page reads and snapshots return at most 20,000 characters, so browsing can consume substantial input tokens and affect KV cache only after the model invokes these tools. `browser_screenshot` adds an image attachment subject to the Host's image limits. Human keyboard, paste, and pointer input is not added to model context.

#### KV Cache effect

None while idle. Tool definitions follow the Host's normal catalog caching; page text, snapshots, and screenshots entered by tool results affect subsequent request tokens and cache like other tool results.

## Known Limitations and Deferred Work

- Chromium only; Firefox and WebKit are not supported.
- A live browser belongs to one Agent. In this DSH version an Agent exposes no workspace on this path, so its persistent Profile uses one stable account-level fallback key. The multi-user limit of one prevents concurrent Chromium processes from contending for that Profile.
- The mirror carries visuals and input, not audio, native dialogs, or a general-purpose remote desktop.
- HTTP and HTTPS addresses only. The tools have the same network reach as Chromium in the account container and must be treated like shell access.
- The platform container runs Chromium without its own sandbox. Isolation is the unprivileged per-account container, not Chromium's renderer sandbox.
- No Chromium is launched during image build or Host startup; the first viewer or browser tool launches it.
