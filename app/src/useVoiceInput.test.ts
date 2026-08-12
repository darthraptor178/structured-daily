import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }))
vi.mock('./supabase', () => ({
  cloudEnabled: true,
  supabase: { functions: { invoke: invokeMock } },
}))

import { useVoiceInput } from './useVoiceInput'

class FakeRecognition {
  static instance: FakeRecognition | null = null
  continuous = false
  interimResults = false
  lang = ''
  onresult: ((event: any) => void) | null = null
  onerror: ((event: any) => void) | null = null
  onend: (() => void) | null = null
  start = vi.fn()
  abort = vi.fn()
  stop = vi.fn(() => {
    this.onresult?.({ resultIndex: 0, results: [{ 0: { transcript: 'review the paper at four' }, isFinal: true }] })
    this.onend?.()
  })

  constructor() { FakeRecognition.instance = this }
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = []
  sampleRate = 48_000
  state: AudioContextState = 'running'
  destination = {} as AudioDestinationNode
  source = { connect: vi.fn(), disconnect: vi.fn() }
  processor = { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null as ((event: any) => void) | null }
  gain = { connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } }
  close = vi.fn(async () => { this.state = 'closed' })
  resume = vi.fn(async () => undefined)

  constructor() { FakeAudioContext.instances.push(this) }
  createMediaStreamSource = vi.fn(() => this.source as unknown as MediaStreamAudioSourceNode)
  createScriptProcessor = vi.fn(() => this.processor as unknown as ScriptProcessorNode)
  createGain = vi.fn(() => this.gain as unknown as GainNode)
}

let trackStop: ReturnType<typeof vi.fn>

beforeEach(() => {
  trackStop = vi.fn()
  FakeRecognition.instance = null
  FakeAudioContext.instances = []
  invokeMock.mockReset()
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: trackStop }] })) },
  })
  Object.defineProperty(window, 'AudioContext', { configurable: true, value: FakeAudioContext })
  Object.defineProperty(window, 'webkitAudioContext', { configurable: true, value: undefined })
  Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: FakeRecognition })
  Object.defineProperty(window, 'webkitSpeechRecognition', { configurable: true, value: undefined })
})

afterEach(() => {
  vi.clearAllTimers()
})

describe('useVoiceInput', () => {
  it('shows interim browser text, then accepts the final browser transcript without upload', async () => {
    const onTranscript = vi.fn()
    const { result } = renderHook(() => useVoiceInput(onTranscript))

    await act(async () => { await result.current.start() })
    expect(result.current.status).toBe('listening')

    act(() => {
      FakeRecognition.instance?.onresult?.({ resultIndex: 0, results: [{ 0: { transcript: 'review the' }, isFinal: false }] })
    })
    expect(result.current.previewTranscript).toBe('review the')

    await act(async () => { await result.current.stop() })
    expect(onTranscript).toHaveBeenCalledWith('review the paper at four')
    expect(invokeMock).not.toHaveBeenCalled()
    expect(result.current.status).toBe('success')
  })

  it('uploads a 16 kHz WAV to Gemini when browser recognition is unavailable', async () => {
    Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: undefined })
    invokeMock.mockResolvedValue({ data: { transcript: 'make slides tomorrow morning' }, error: null })
    const onTranscript = vi.fn()
    const { result } = renderHook(() => useVoiceInput(onTranscript))

    await act(async () => { await result.current.start() })
    const context = FakeAudioContext.instances[0]
    act(() => {
      context.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => Float32Array.from({ length: 4_800 }, () => .2) } })
    })
    await act(async () => { await result.current.stop() })

    expect(invokeMock).toHaveBeenCalledWith('transcribe-audio', {
      body: expect.objectContaining({ mimeType: 'audio/wav', audioBase64: expect.any(String) }),
    })
    const payload = invokeMock.mock.calls[0][1].body
    expect(atob(payload.audioBase64).slice(0, 4)).toBe('RIFF')
    expect(onTranscript).toHaveBeenCalledWith('make slides tomorrow morning')
  })

  it('releases tracks and the audio context when unmounted', async () => {
    const { result, unmount } = renderHook(() => useVoiceInput(vi.fn()))
    await act(async () => { await result.current.start() })
    const context = FakeAudioContext.instances[0]

    unmount()
    await waitFor(() => expect(trackStop).toHaveBeenCalled())
    expect(context.close).toHaveBeenCalled()
    expect(FakeRecognition.instance?.abort).toHaveBeenCalled()
  })
})
