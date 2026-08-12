import { describe, expect, it } from 'vitest'
import { appendTranscript, downsampleMono, encodeMonoWav, formatVoiceDuration } from './voiceAudio'

describe('voice audio utilities', () => {
  it('appends dictation on a new line and enforces the planner limit', () => {
    expect(appendTranscript('Review paper', 'then present at 6 pm').value).toBe('Review paper\nthen present at 6 pm')
    expect(appendTranscript('1234', '5678', 7)).toEqual({ value: '1234\n56', truncated: true })
  })

  it('downsamples mono PCM and writes a valid 16 kHz WAV header', () => {
    const source = Float32Array.from({ length: 48_000 }, (_, index) => Math.sin(index / 10))
    expect(downsampleMono(source, 48_000)).toHaveLength(16_000)

    const wav = encodeMonoWav([source], 48_000)
    const view = new DataView(wav.buffer)
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe('RIFF')
    expect(new TextDecoder().decode(wav.slice(8, 12))).toBe('WAVE')
    expect(view.getUint32(24, true)).toBe(16_000)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint16(34, true)).toBe(16)
  })

  it('formats the visible recording timer', () => {
    expect(formatVoiceDuration(0)).toBe('0:00')
    expect(formatVoiceDuration(73)).toBe('1:13')
  })
})
