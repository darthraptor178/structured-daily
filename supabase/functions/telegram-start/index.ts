import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'

type TelegramUpdate = {
  message?: {
    chat?: { id?: number | string }
    text?: string
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function botToken() {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: token, error } = await admin.rpc('telegram_bot_token')
  if (error || !token) throw new Error('Telegram bot is not configured in Vault.')
  return token as string
}

async function webhookSecret(token: string) {
  const bytes = new TextEncoder().encode(`structured-daily:telegram-webhook:${token}`)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (request) => {
  let token: string
  try {
    token = await botToken()
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : 'Telegram bot is not configured.' }, 503)
  }
  const secret = await webhookSecret(token)

  if (request.method === 'GET') {
    const webhookUrl = `${Deno.env.get('SUPABASE_URL')}/functions/v1/telegram-start`
    const response = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: webhookUrl, secret_token: secret }),
    })
    if (!response.ok) return json({ ok: false, error: 'Telegram rejected the webhook registration.' }, 502)
    return json({ ok: true, message: 'Telegram webhook registered.' })
  }

  if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed.' }, 405)
  if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) {
    return json({ ok: false, error: 'Unauthorized webhook request.' }, 401)
  }

  let update: TelegramUpdate
  try {
    update = await request.json()
  } catch {
    return json({ ok: false, error: 'Invalid Telegram update.' }, 400)
  }

  const chatId = update.message?.chat?.id
  if (chatId === undefined) return json({ ok: true })

  const text = update.message?.text?.trim()
  if (text === '/start' || text?.startsWith('/start@')) {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: `Your Telegram chat ID is:\n${chatId}` }),
    })
    if (!response.ok) return json({ ok: false, error: 'Telegram rejected the reply.' }, 502)
  }

  return json({ ok: true })
})
