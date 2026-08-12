import { useCallback, useEffect, useRef, useState } from 'react'
import { cloudEnabled, supabase } from './supabase'
import { bytesToBase64, encodeMonoWav, VOICE_MAX_SECONDS } from './voiceAudio'

export type VoiceStatus = 'idle' | 'listening' | 'transcribing' | 'success' | 'error'

interface SpeechAlternativeLike {
  transcript: string
}

interface SpeechResultLike {
  isFinal: boolean
  [index: number]: SpeechAlternativeLike
}

interface SpeechEventLike {
  resultIndex: number
  results: ArrayLike<SpeechResultLike>
}

interface SpeechErrorLike {
  error: string
}

interface SpeechRecognitionLike {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: SpeechEventLike) => void) | null
  onerror: ((event: SpeechErrorLike) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor
    webkitSpeechRecognition?: SpeechRecognitionConstructor
    webkitAudioContext?: typeof AudioContext
  }
}

interface VoiceInputState {
  status: VoiceStatus
  previewTranscript: string
  elapsedSeconds: number
  error: string
  start: () => Promise<void>
  stop: () => Promise<void>
  dismissFeedback: () => void
}

const wait = (milliseconds: number) => new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds))

async function readFunctionError(error: { context?: Response }): Promise<string> {
  try {
    const details = await error.context?.json()
    if (typeof details?.error === 'string') return details.error
  } catch { /* Use the stable user-facing message below. */ }
  return 'The voice recording could not be transcribed. Check your connection and try again.'
}

export function useVoiceInput(onTranscript: (transcript: string) => void): VoiceInputState {
  const [status, setStatus] = useState<VoiceStatus>('idle')
  const [previewTranscript, setPreviewTranscript] = useState('')
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [error, setError] = useState('')

  const mountedRef = useRef(true)
  const sessionRef = useRef(0)
  const statusRef = useRef<VoiceStatus>('idle')
  const finishingRef = useRef(false)
  const onTranscriptRef = useRef(onTranscript)
  const streamRef = useRef<MediaStream | null>(null)
  const contextRef = useRef<AudioContext | null>(null)
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const gainRef = useRef<GainNode | null>(null)
  const chunksRef = useRef<Float32Array[]>([])
  const sourceRateRef = useRef(48_000)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const recognitionFailedRef = useRef(false)
  const finalPartsRef = useRef<string[]>([])
  const recognitionEndedRef = useRef<Promise<void> | null>(null)
  const resolveRecognitionEndedRef = useRef<(() => void) | null>(null)
  const elapsedTimerRef = useRef<number | null>(null)
  const limitTimerRef = useRef<number | null>(null)
  const finishRef = useRef<() => Promise<void>>(async () => undefined)

  useEffect(() => { onTranscriptRef.current = onTranscript }, [onTranscript])

  const updateStatus = useCallback((next: VoiceStatus) => {
    statusRef.current = next
    if (mountedRef.current) setStatus(next)
  }, [])

  const clearTimers = useCallback(() => {
    if (elapsedTimerRef.current !== null) window.clearInterval(elapsedTimerRef.current)
    if (limitTimerRef.current !== null) window.clearTimeout(limitTimerRef.current)
    elapsedTimerRef.current = null
    limitTimerRef.current = null
  }, [])

  const releaseCapture = useCallback(async (abortRecognition: boolean) => {
    clearTimers()

    const recognition = recognitionRef.current
    recognitionRef.current = null
    if (recognition) {
      recognition.onresult = null
      recognition.onerror = null
      recognition.onend = null
      if (abortRecognition) {
        try { recognition.abort() } catch { /* Already stopped. */ }
      }
    }

    processorRef.current?.disconnect()
    sourceRef.current?.disconnect()
    gainRef.current?.disconnect()
    processorRef.current = null
    sourceRef.current = null
    gainRef.current = null

    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null

    const context = contextRef.current
    contextRef.current = null
    if (context && context.state !== 'closed') {
      try { await context.close() } catch { /* The browser may have closed it first. */ }
    }
  }, [clearTimers])

  const finish = useCallback(async () => {
    if (finishingRef.current || statusRef.current !== 'listening') return
    finishingRef.current = true
    const session = sessionRef.current
    updateStatus('transcribing')
    clearTimers()

    const recognition = recognitionRef.current
    if (recognition) {
      try { recognition.stop() } catch { /* It may already have ended after a pause. */ }
      if (recognitionEndedRef.current) {
        await Promise.race([recognitionEndedRef.current, wait(700)])
      }
    }

    const browserTranscript = finalPartsRef.current.join(' ').replace(/\s+/g, ' ').trim()
    const shouldUseBrowserTranscript = browserTranscript.length > 0 && !recognitionFailedRef.current
    const audioChunks = chunksRef.current
    const sourceRate = sourceRateRef.current
    chunksRef.current = []
    setPreviewTranscript('')
    await releaseCapture(true)

    if (!mountedRef.current || session !== sessionRef.current) return

    if (shouldUseBrowserTranscript) {
      onTranscriptRef.current(browserTranscript)
      setError('')
      updateStatus('success')
      finishingRef.current = false
      return
    }

    if (!audioChunks.length) {
      setError('No speech was captured. Check your microphone and try again.')
      updateStatus('error')
      finishingRef.current = false
      return
    }

    if (!cloudEnabled || !supabase) {
      setError('Voice fallback needs the connected AI service. You can still type your plan.')
      updateStatus('error')
      finishingRef.current = false
      return
    }

    try {
      const audioBase64 = bytesToBase64(encodeMonoWav(audioChunks, sourceRate))
      const { data, error: invokeError } = await supabase.functions.invoke('transcribe-audio', {
        body: {
          audioBase64,
          mimeType: 'audio/wav',
          languageHint: navigator.language || undefined,
        },
      })
      if (invokeError) throw new Error(await readFunctionError(invokeError))

      const transcript = typeof data?.transcript === 'string' ? data.transcript.trim() : ''
      if (!transcript) throw new Error('No speech was detected. Try again and speak closer to the microphone.')
      if (!mountedRef.current || session !== sessionRef.current) return

      onTranscriptRef.current(transcript)
      setError('')
      updateStatus('success')
    } catch (transcriptionError) {
      if (!mountedRef.current || session !== sessionRef.current) return
      setError(transcriptionError instanceof Error ? transcriptionError.message : 'The recording could not be transcribed. Try again.')
      updateStatus('error')
    } finally {
      finishingRef.current = false
    }
  }, [clearTimers, releaseCapture, updateStatus])

  useEffect(() => { finishRef.current = finish }, [finish])

  const start = useCallback(async () => {
    if (statusRef.current === 'listening' || statusRef.current === 'transcribing') return

    const session = sessionRef.current + 1
    sessionRef.current = session
    finishingRef.current = false
    recognitionFailedRef.current = false
    finalPartsRef.current = []
    chunksRef.current = []
    setPreviewTranscript('')
    setElapsedSeconds(0)
    setError('')

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('This browser cannot access a microphone. Use a current browser or type your plan.')
      updateStatus('error')
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        video: false,
      })
      if (!mountedRef.current || session !== sessionRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      streamRef.current = stream

      const AudioContextConstructor = window.AudioContext ?? window.webkitAudioContext
      if (AudioContextConstructor) {
        const context = new AudioContextConstructor()
        contextRef.current = context
        sourceRateRef.current = context.sampleRate
        if (context.state === 'suspended') await context.resume()

        const source = context.createMediaStreamSource(stream)
        const processor = context.createScriptProcessor(4096, 1, 1)
        const silentGain = context.createGain()
        silentGain.gain.value = 0
        processor.onaudioprocess = (event) => {
          if (statusRef.current === 'listening') chunksRef.current.push(event.inputBuffer.getChannelData(0).slice())
        }
        source.connect(processor)
        processor.connect(silentGain)
        silentGain.connect(context.destination)
        sourceRef.current = source
        processorRef.current = processor
        gainRef.current = silentGain
      }

      updateStatus('listening')
      const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition
      if (Recognition) {
        const recognition = new Recognition()
        recognition.continuous = true
        recognition.interimResults = true
        recognition.lang = navigator.language || 'en-US'
        recognitionEndedRef.current = new Promise<void>((resolve) => { resolveRecognitionEndedRef.current = resolve })
        recognition.onresult = (event) => {
          const interimParts: string[] = []
          for (let index = event.resultIndex; index < event.results.length; index += 1) {
            const result = event.results[index]
            const text = result[0]?.transcript?.trim()
            if (!text) continue
            if (result.isFinal) finalPartsRef.current.push(text)
            else interimParts.push(text)
          }
          const preview = [...finalPartsRef.current, ...interimParts].join(' ').replace(/\s+/g, ' ').trim()
          if (mountedRef.current && session === sessionRef.current) setPreviewTranscript(preview)
        }
        recognition.onerror = (event) => {
          if (event.error === 'aborted' && finishingRef.current) return
          recognitionFailedRef.current = true
          void finishRef.current()
        }
        recognition.onend = () => {
          resolveRecognitionEndedRef.current?.()
          resolveRecognitionEndedRef.current = null
          if (!finishingRef.current) void finishRef.current()
        }
        recognitionRef.current = recognition
        try {
          recognition.start()
        } catch {
          recognitionFailedRef.current = true
          recognitionRef.current = null
          recognitionEndedRef.current = null
        }
      } else if (!contextRef.current) {
        throw new Error('This browser cannot record or transcribe audio. You can still type your plan.')
      }

      if (finishingRef.current || session !== sessionRef.current) return
      elapsedTimerRef.current = window.setInterval(() => {
        if (mountedRef.current && session === sessionRef.current) setElapsedSeconds((seconds) => seconds + 1)
      }, 1000)
      limitTimerRef.current = window.setTimeout(() => { void finishRef.current() }, VOICE_MAX_SECONDS * 1000)
    } catch (captureError) {
      await releaseCapture(true)
      if (!mountedRef.current || session !== sessionRef.current) return
      const denied = captureError instanceof DOMException && (captureError.name === 'NotAllowedError' || captureError.name === 'SecurityError')
      setError(denied
        ? 'Microphone access is blocked. Allow it in your browser settings, then try again.'
        : captureError instanceof Error ? captureError.message : 'The microphone could not start. Try again.')
      updateStatus('error')
    }
  }, [releaseCapture, updateStatus])

  const stop = useCallback(() => finishRef.current(), [])
  const dismissFeedback = useCallback(() => {
    if (statusRef.current === 'success' || statusRef.current === 'error') {
      setError('')
      updateStatus('idle')
    }
  }, [updateStatus])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      sessionRef.current += 1
      void releaseCapture(true)
      chunksRef.current = []
    }
  }, [releaseCapture])

  return { status, previewTranscript, elapsedSeconds, error, start, stop, dismissFeedback }
}
