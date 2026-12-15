// Recreate only changed pnpm links in the offline image.
const fs = require('node:fs')
const path = require('node:path')
const { existing, locations, links } = require('./plan.json')
const root = path.dirname(__dirname)
const packages = new Map()

function store(dir) {
  const parent = path.dirname(dir)
  return path.basename(parent).startsWith('@') ? path.dirname(parent) : parent
}

function inside(dir) {
  const real = fs.realpathSync(dir)
  if (!real.startsWith(root + path.sep)) throw new Error('Unexpected package path: ' + real)
  return real
}

for (const [id, [workspace, ...names]] of Object.entries(existing)) {
  let dir = workspace === '.' ? root : inside(path.join(root, workspace))
  let modules = path.join(dir, 'node_modules')
  for (const name of names) {
    dir = inside(path.join(modules, name))
    modules = store(dir)
  }
  packages.set(id, { dir, modules })
}
for (const [id, location] of Object.entries(locations)) {
  const dir = inside(path.join(root, location))
  packages.set(id, { dir, modules: store(dir) })
}
for (const [owner, name, target] of links) {
  const link = path.join(packages.get(owner).modules, name)
  fs.mkdirSync(path.dirname(link), { recursive: true })
  const parent = inside(path.dirname(link))
  if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(link)
  fs.symlinkSync(path.relative(parent, packages.get(target).dir), link, 'dir')
}
