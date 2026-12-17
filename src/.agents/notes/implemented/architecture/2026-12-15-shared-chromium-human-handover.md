# Agent Note: Shared Chromium human handover

Status: implemented

English | [中文](2026-12-15-shared-chromium-human-handover.zh.md)

## Problem

The multi-user platform needed Agent browser automation and manual sign-in or captcha work to target the same authenticated browser. A headless provider hides the page from the user, while the earlier Xvfb/noVNC design creates a second remote-desktop stack and an attach-only Agent provider. The browser also sits behind `/u/<account>/`, so an upstream plugin that opens a root-relative WebSocket cannot reach the correct account container.

## Decision

**One lazily launched Chromium owns both automation and handover.** The source-ported `@deepseek-ai/dsh-client-browser` package registers model-facing `browser_*` tools and a right-Sidebar mirror. The Agent and human share CDP targets, not page HTML or an iframe. The mirror uses JPEG screencast frames and direct key, pointer, navigation, and tab messages. Human credentials therefore remain outside model context.

**A lease is enforced at both the tool registry and BrowserSession.** Human takeover denies Agent tools; Agent claims cannot displace a newer human lease. Navigation and tab operations require the same human lease as keyboard and pointer input. `browser_request_human` blocks the Agent until handback, timeout, or cancellation; cancellation deliberately leaves the human in control. Request frames and ready snapshots carry the pending request so a newly opened or reconnected viewer sees the handover banner.

**Connection owns browser-channel addressing.** The client receives an `openSocket` capability from `ctx.connection` rather than constructing a root URL. Existing `/u/<account>/` authentication and upgrade routing therefore remain the only gateway path. The WebSocket wrapper accepts Blob or ArrayBuffer frames without changing the shared Connection API.

**The account container is the isolation and persistence boundary.** Multi-user configuration permits one Chromium per account, uses the image's `/usr/bin/chromium`, and passes container-specific `--no-sandbox --disable-dev-shm-usage` switches through the repaired `chromiumArgs` path. The persistent Profile lives under `$DSH_HOME/browser-profiles`; account home lifecycle owns its retention and deletion. Chromium never starts during image build or Host startup.

**Screenshots publish ordinary PNG files.** `browser_screenshot` resolves an optional destination against the Session's validated working directory, creates a unique PNG when omitted, and returns the absolute process path beside the existing attachment metadata. Chromium receives the UTF-8 `C.UTF-8` locale. Offline Chromium package validation rejects a manifest without fontconfig, Noto CJK, DejaVu, or Liberation fonts so a browser-only image cannot silently ship unreadable Chinese text.

**Failed and reclaimed sessions are replaceable.** Disposal removes the exact cached entry and closes its viewers, so a failed launch or idle reclaim does not poison later tools. Host shutdown awaits browser disposal. Upstream's standalone debug Host is not part of the port.

**The mirror cannot strand Chromium on an unacknowledged frame.** A viewer joins the recipient set before `Page.startScreencast`; a frame with no recipient is dropped but still acknowledged, reattachment acknowledges a stale pending frame, a five-second watchdog releases an abandoned one, stopping the stream releases the frame still in flight, and a frame that arrives while the stream is stopped is acknowledged rather than dropped. Socket backpressure drops and acknowledges frames instead of growing an unbounded queue behind a frozen viewer. Viewer-count changes roll back after attach failure. Creating a view stops the previous stream and starts the new active view; closing a view uses its pre-close active state so the synchronous `onClosed` callback cannot skip fallback streaming.

**A frame can never paint an older page over the active one.** Protocol 2 negotiates view identities after the ready handshake and retains legacy frames for older peers. The Client serializes binary conversion, drawing, and acknowledgement in arrival order. An inactive view's frame is acknowledged but not drawn, and a frame processing failure reconnects instead of silently leaving stale pixels. Blob decoding falls back to `FileReader` when `Blob.arrayBuffer()` is missing.

**Top-level navigation owns a new streaming generation.** `Page.frameNavigated` schedules a stop/start behind the viewport queue. An epoch check prevents that queued restart from reviving a view subsequently stopped, closed, selected away, or resized. The Client clears the old canvas while navigation is loading, so a failed restart cannot masquerade as a live old page.

**The mirror follows the tab Chromium shows.** The session enables target discovery and opens every page target created afterwards as the active view, so a tab the page opened (`target="_blank"` link, sign-in popup) is mirrored instead of leaving the mirror on a tab Chromium has hidden. Opening is single-flight per target, because discovery can report a tab before the `Target.createTarget` that made it answers. Chromium paints only the tab in front and its screencast is fed by those paints, so selecting a tab and falling back to one both call `Target.activateTarget`. Page targets that predate discovery are recorded and left alone: Chromium opens one empty tab at launch. A tab the page closes leaves the tab list through the same discovery events. The Client tab strip under the address bar lists every tab by title, selects one, closes one, and creates a new one through the existing view frames; it replaces the tab count in the status line.

## Verification

The package has 61 focused tests covering lease exclusivity, coordinate mapping, address and Profile policy, request publication, cancellation, timeout, Agent/human races, workspace PNG publication, stale-frame ACK recovery and watchdog, active-view streaming, ordered frame delivery, inactive-view filtering, navigation restart and cancellation, page-opened tab adoption and removal, foreground activation, tab strip actions, legacy Blob decoding, and semantic theme tokens. Host and Client source faces were checked with TypeScript 6.0.3 against the repository's real source types before tab adoption was added. The tab adoption tests and type check have not been run: the machine that wrote them had no installed dependency tree. Lockfile importers, project references, and both platform Profile templates were parsed and checked programmatically. Portal migration tests pin idempotent addition of the browser row. Offline package tests reject a Chromium manifest without Chinese fonts. Live Chromium and gateway checks are documented in `multi-user/deploy/TESTING.md`; this change deliberately did not build an image or start a service.

## Alternatives considered

**Keep the Xvfb/noVNC design.** Rejected because it adds four long-lived processes, a second remote-display protocol, and a separate CDP attach configuration to every opted-in account. The ported plugin already provides the required single-browser rendering and input path with one on-demand process.

**Use only the existing browser-use provider.** Rejected because a headless Agent provider gives the user neither a live view nor a takeover surface, and attaching it to a manually managed browser would retain the process and routing complexity without solving handover ownership.

**Ship the upstream package as an external absolute-path plugin.** Rejected for this product because the base-path WebSocket defect, container launch arguments, lifecycle cleanup, localization, and request notification all require source changes. A workspace package also makes those behaviors visible to the normal compile and test graph.

**Extend Connection with a binary-browser-specific socket API.** Rejected because the existing wrapper already carries arbitrary received data and authenticated base-path resolution. The feature owns JPEG decoding instead of widening shared transport for one consumer.

## Consequences

- Browsing can add up to 20,000 characters per read or snapshot and image attachments per screenshot; there is no baseline model-token cost.
- One live browser belongs to one Agent, while this DSH version's missing workspace field gives the persistent Profile a stable account-level fallback key. The platform's one-process limit prevents Profile contention.
- Chromium's own sandbox is disabled only by the platform Profile. The unprivileged account container, not the renderer sandbox, is the security boundary; browser tools must be treated like shell access.
- The mirror is not a full remote desktop: audio and native dialogs are outside its contract.
- The port preserves upstream MIT attribution and owns its later compatibility fixes in the workspace rather than silently diverging through an external prebuilt artifact.
