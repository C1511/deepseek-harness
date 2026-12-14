import { readFileSync, writeFileSync } from 'node:fs'

// The offline image ships bundled JS. Install into the provider that owns the
// concrete handle types, retaining the original provider for file imports.
const file = '/opt/platform-src/packages/session/session-persistence-jsonl/lib/index.js'
let text = readFileSync(file,'utf8')
function replaceOnce(from,to) {
  if (text.split(from).length !== 2) throw new Error('Unsupported host build at ' + from)
  text = text.replace(from,to)
}
replaceOnce('async function apply(ctx, config) {', `async function apply(ctx, config) {
  const pg = process.env.DSH_POSTGRES_SESSION === '1'
    ? await (await import('/opt/dsh/pg/session.mjs')).backend({SessionPersistence,JsonlSessionHandle,
        materializeCreateHeader,toHeaderLine,SessionAlreadyExistsError,SessionPersistenceNotFoundError,
        assertVersion: h => { if (h.version !== SESSION_FORMAT_VERSION) throw new Error('Unsupported header version') },
        validateStoredEvents,assertContiguous})
    : undefined;`)
replaceOnce('const tracker = new JsonlBackendTracker(name);','if (pg) yield pg.close;\n\t\tconst tracker = new JsonlBackendTracker(name);')
replaceOnce('new JsonlSessionPersistence(serviceCtx, config, tracker);','new (pg?.provider ?? JsonlSessionPersistence)(serviceCtx, config, tracker);')
writeFileSync(file,text)
