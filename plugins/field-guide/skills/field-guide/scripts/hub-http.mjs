// Machine analytics routes return closed JSON answers of a few bytes.
export const readHubAnswer = async (response) => {
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel()
    return null
  }
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 1024) return null
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks))
}
