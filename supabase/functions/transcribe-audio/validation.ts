export const MAX_AUDIO_BYTES = 4_100_000
export const MAX_AUDIO_BASE64_LENGTH = Math.ceil(MAX_AUDIO_BYTES / 3) * 4

export interface TranscriptionInput {
  audioBase64: string
  mimeType: 'audio/wav'
  languageHint?: string
}

export type ValidationResult =
  | { ok: true; value: TranscriptionInput }
  | { ok: false; error: string; status: number }

function decodedLength(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return Math.floor(base64.length * 3 / 4) - padding
}

function hasWavHeader(base64: string): boolean {
  try {
    const header = atob(base64.slice(0, 24))
    return header.slice(0, 4) === 'RIFF' && header.slice(8, 12) === 'WAVE'
  } catch {
    return false
  }
}

export function validateTranscriptionInput(body: unknown): ValidationResult {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Invalid request body', status: 400 }
  const candidate = body as Record<string, unknown>
  const audioBase64 = typeof candidate.audioBase64 === 'string' ? candidate.audioBase64.trim() : ''
  const mimeType = candidate.mimeType

  if (mimeType !== 'audio/wav') return { ok: false, error: 'Only WAV recordings are supported', status: 415 }
  if (!audioBase64) return { ok: false, error: 'The recording is empty', status: 400 }
  if (audioBase64.length > MAX_AUDIO_BASE64_LENGTH || decodedLength(audioBase64) > MAX_AUDIO_BYTES) {
    return { ok: false, error: 'The recording is too large. Keep voice input under two minutes.', status: 413 }
  }
  if (audioBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audioBase64) || !hasWavHeader(audioBase64)) {
    return { ok: false, error: 'The recording is not a valid WAV file', status: 400 }
  }

  const rawHint = typeof candidate.languageHint === 'string' ? candidate.languageHint.trim() : ''
  const languageHint = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(rawHint) ? rawHint.slice(0, 35) : undefined
  return { ok: true, value: { audioBase64, mimeType, ...(languageHint ? { languageHint } : {}) } }
}

export function buildGeminiTranscriptionRequest(input: TranscriptionInput) {
  const languageNote = input.languageHint
    ? `The browser locale is ${input.languageHint}; treat this only as a hint and preserve the language actually spoken.`
    : 'Detect and preserve the language actually spoken.'

  return {
    contents: [{
      role: 'user',
      parts: [
        { text: `Transcribe the spoken voice note verbatim. Preserve mixed-language phrases, task names, dates, durations, and clock times. Do not summarize, interpret, schedule, or add commentary. Remove only non-speech filler when it has no meaning. ${languageNote}` },
        { inlineData: { mimeType: input.mimeType, data: input.audioBase64 } },
      ],
    }],
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 4096,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: { transcript: { type: 'STRING' } },
        required: ['transcript'],
      },
    },
  }
}

export function parseGeminiTranscript(result: unknown): string {
  try {
    const response = result as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }
    const output = response.candidates?.[0]?.content?.parts?.[0]?.text
    if (!output) return ''
    const parsed = JSON.parse(output) as { transcript?: unknown }
    return typeof parsed.transcript === 'string' ? parsed.transcript.trim() : ''
  } catch {
    return ''
  }
}
