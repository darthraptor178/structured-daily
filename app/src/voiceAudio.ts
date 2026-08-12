export const VOICE_MAX_SECONDS = 120
export const VOICE_SAMPLE_RATE = 16_000
export const PLANNER_INPUT_LIMIT = 3_000

export interface AppendedTranscript {
  value: string
  truncated: boolean
}

export function appendTranscript(
  existing: string,
  transcript: string,
  maxLength = PLANNER_INPUT_LIMIT,
): AppendedTranscript {
  const spoken = transcript.trim()
  if (!spoken) return { value: existing.slice(0, maxLength), truncated: existing.length > maxLength }

  const separator = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''
  const combined = `${existing}${separator}${spoken}`
  return { value: combined.slice(0, maxLength), truncated: combined.length > maxLength }
}

export function downsampleMono(
  input: Float32Array,
  sourceRate: number,
  targetRate = VOICE_SAMPLE_RATE,
): Float32Array {
  if (!input.length) return new Float32Array()
  if (!Number.isFinite(sourceRate) || sourceRate <= 0 || sourceRate === targetRate) return input.slice()

  const outputLength = Math.max(1, Math.round(input.length * targetRate / sourceRate))
  const output = new Float32Array(outputLength)
  const ratio = sourceRate / targetRate

  for (let outputIndex = 0; outputIndex < outputLength; outputIndex += 1) {
    const start = Math.floor(outputIndex * ratio)
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((outputIndex + 1) * ratio)))
    let sum = 0
    for (let inputIndex = start; inputIndex < end; inputIndex += 1) sum += input[inputIndex]
    output[outputIndex] = sum / (end - start)
  }

  return output
}

export function encodeMonoWav(
  chunks: Float32Array[],
  sourceRate: number,
  targetRate = VOICE_SAMPLE_RATE,
): Uint8Array {
  const inputLength = chunks.reduce((total, chunk) => total + chunk.length, 0)
  const combined = new Float32Array(inputLength)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.length
  }

  const samples = downsampleMono(combined, sourceRate, targetRate)
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)

  const writeAscii = (at: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(at + index, value.charCodeAt(index))
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, targetRate, true)
  view.setUint32(28, targetRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(36, 'data')
  view.setUint32(40, samples.length * 2, true)

  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]))
    view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
  }

  return new Uint8Array(buffer)
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

export function formatVoiceDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  return `${minutes}:${String(totalSeconds % 60).padStart(2, '0')}`
}
