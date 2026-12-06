/**
 * Supply `Map.prototype.getOrInsertComputed` on engines that predate it.
 *
 * PDF.js 6 calls the method while it loads document metadata and while it
 * renders pages. Chrome 142 (Electron 39) — the browser used by the intranet
 * desktop client — does not implement it, so every PDF and every converted
 * Office preview failed with
 * `this[#methodPromises].getOrInsertComputed is not a function`.
 */
declare global {
  interface Map<K, V> {
    /** Return the value for `key`, computing and inserting it when absent. */
    getOrInsertComputed?(key: K, compute: (key: K) => V): V
  }
}

if (typeof Map.prototype.getOrInsertComputed !== 'function') {
  Object.defineProperty(Map.prototype, 'getOrInsertComputed', {
    configurable: true,
    writable: true,
    value: function getOrInsertComputed<K, V>(this: Map<K, V>, key: K, compute: (key: K) => V): V {
      if (this.has(key)) return this.get(key) as V
      const value = compute(key)
      this.set(key, value)
      return value
    },
  })
}

export {}
