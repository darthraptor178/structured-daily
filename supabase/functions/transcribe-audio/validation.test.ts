import assert from 'node:assert/strict'
import test from 'node:test'
import { buildGeminiTranscriptionRequest, parseGeminiTranscript, validateTranscriptionInput } from './validation.ts'

const validWav = btoa('RIFF0000WAVEfmt ')

test('accepts a small WAV request and sanitizes the language hint', () => {
  const valid = validateTranscriptionInput({ audioBase64: validWav, mimeType: 'audio/wav', languageHint: 'en-IN' })
  assert.equal(valid.ok, true)
  if (valid.ok) assert.equal(valid.value.languageHint, 'en-IN')

  const invalidHint = validateTranscriptionInput({ audioBase64: validWav, mimeType: 'audio/wav', languageHint: '<script>' })
  assert.equal(invalidHint.ok, true)
  if (invalidHint.ok) assert.equal(invalidHint.value.languageHint, undefined)
})

test('rejects empty, unsupported, malformed, and oversized recordings', () => {
  assert.equal(validateTranscriptionInput({ audioBase64: '', mimeType: 'audio/wav' }).ok, false)
  assert.equal(validateTranscriptionInput({ audioBase64: validWav, mimeType: 'audio/webm' }).ok, false)
  assert.equal(validateTranscriptionInput({ audioBase64: btoa('not a wav file'), mimeType: 'audio/wav' }).ok, false)
  assert.equal(validateTranscriptionInput({ audioBase64: 'A'.repeat(5_600_004), mimeType: 'audio/wav' }).ok, false)
})

test('builds an inline audio request and parses structured Gemini output', () => {
  const input = { audioBase64: validWav, mimeType: 'audio/wav' as const, languageHint: 'hi-IN' }
  const request = buildGeminiTranscriptionRequest(input)
  assert.equal(request.contents[0].parts[1].inlineData?.mimeType, 'audio/wav')
  assert.match(request.contents[0].parts[0].text ?? '', /preserve the language actually spoken/i)

  const result = { candidates: [{ content: { parts: [{ text: JSON.stringify({ transcript: '  kal meeting at 4 pm  ' }) }] } }] }
  assert.equal(parseGeminiTranscript(result), 'kal meeting at 4 pm')
  assert.equal(parseGeminiTranscript({ candidates: [] }), '')
  assert.equal(parseGeminiTranscript({ candidates: [{ content: { parts: [{ text: '{bad' }] } }] }), '')
})
