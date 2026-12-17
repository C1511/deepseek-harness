/** Convert a WebSocket binary payload without requiring Blob.arrayBuffer(). */
export async function binaryPayload(data: ArrayBuffer | Blob): Promise<ArrayBuffer> {
  if (data instanceof ArrayBuffer) return data
  if (typeof data.arrayBuffer === 'function') return await data.arrayBuffer()
  return await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => { reject(reader.error ?? new Error('could not read the browser frame')) }
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result)
      else reject(new Error('could not read the browser frame'))
    }
    reader.readAsArrayBuffer(data)
  })
}
