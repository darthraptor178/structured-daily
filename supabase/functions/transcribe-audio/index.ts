import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { buildGeminiTranscriptionRequest, parseGeminiTranscript, validateTranscriptionInput } from './validation.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization') ?? ''
  const token = authHeader.replace(/^Bearer\s+/i, '')
  if (!token) return json({ error: 'Sign in to use voice transcription' }, 401)

  const projectUrl = Deno.env.get('SUPABASE_URL')!
  const userClient = createClient(projectUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  })
  const { data: { user }, error: userError } = await userClient.auth.getUser(token)
  if (userError || !user) return json({ error: 'Your session is no longer valid' }, 401)

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Invalid request body' }, 400)
  }
  const validation = validateTranscriptionInput(body)
  if (!validation.ok) return json({ error: validation.error }, validation.status)

  const admin = createClient(projectUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: apiKey, error: keyError } = await admin.rpc('planner_api_key', { p_user_id: user.id })
  if (keyError || !apiKey) {
    return json({ error: 'Voice transcription is not configured for this account', code: 'AI_NOT_CONFIGURED' }, 503)
  }

  let response: Response
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent?key=${encodeURIComponent(String(apiKey))}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildGeminiTranscriptionRequest(validation.value)),
      signal: AbortSignal.timeout(45_000),
    })
  } catch (error) {
    console.error('Gemini transcription request failed', error)
    return json({ error: 'Voice transcription is temporarily unavailable' }, 502)
  }

  if (!response.ok) {
    const detail = await response.text()
    console.error('Gemini transcription failed', response.status, detail.slice(0, 500))
    if (response.status === 429) return json({ error: 'Free AI limit reached. Try again shortly.' }, 429)
    return json({ error: 'Voice transcription failed' }, 502)
  }

  const transcript = parseGeminiTranscript(await response.json())
  if (!transcript) return json({ error: 'No speech was detected. Try again and speak closer to the microphone.' }, 422)
  return json({ transcript })
})
