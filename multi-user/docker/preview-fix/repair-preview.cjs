// Repair the Chrome 75 browser factories using the helper from the same image.
const { createHash } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { Script } = require('node:vm')

const directory = process.argv[2]
// The release machine can rebuild the two consumers from newer source.
// The offline Dockerfile always checks all three original image hashes.
const rebuilt = process.argv[3] === '--rebuilt'
function readArtifact(name, sha256) {
  const bytes = readFileSync(join(directory, name))
  if (sha256 && createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('Unexpected preview build: ' + name)
  }
  return bytes.toString('utf8')
}

const helper = readArtifact('client.defineProperty.js', 'a9765489780857f6b9e8145b3e091ad0b98f4e34009c69bdf1e6e27248e378ca')
const body = helper.match(/factory:require=>\{(.*)\}\}\);$/s)[1]
const request = 'require("./client.defineProperty.js")'
const end = 'return module.exports}});'
const hashes = {
  'client.js': '5758d63c49ce80778f8d6e95707781cddb1012c38e062f58ff3a98d825ea982d',
  'client.pdf.js': '9efa0907cda9991fcfe7f80f3d2cfc5cfe8c2f9a2c83d44f7f5fb7682e2a63be',
}

for (const [name, hash] of Object.entries(hashes)) {
  const original = readArtifact(name, rebuilt ? undefined : hash)
  if (rebuilt && !original.includes(request)) continue
  if (original.split(request).length !== 2 || original.split(end).length !== 2) {
    throw new Error('Unexpected factory structure: ' + name)
  }
  // Keep the generated columns of the source-mapped plugin code intact.
  const repaired = original
    .replace(request, 'dshPreviewHelper()'.padEnd(request.length))
    .replace(end, () => 'return module.exports;function dshPreviewHelper(){' + body + '}}});')
  new Script(repaired, { filename: name })
  writeFileSync(join(directory, name), repaired)
}
