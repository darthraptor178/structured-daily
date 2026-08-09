import 'jsr:@supabase/functions-js@2.112.2/edge-runtime.d.ts'
import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2.112.2'
import {
  DEFAULT_DURATION_MIN,
  MAX_TASKS_PER_CALL,
  formatTime,
  isIsoDate,
  parseStartTime,
  validateTasks,
} from './validation.ts'

const SERVER_NAME = 'structured-daily-planner'
const SERVER_VERSION = '1.0.0'
const ALLOWED_PROTOCOL_VERSIONS = new Set(['2025-03-26', '2025-06-18'])

type JsonRpcRequest = {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

type TaskRow = {
  id: string
  user_id: string
  title: string
  date: string | null
  start_min: number | null
  duration_min: number
  notes: string
  done: boolean
  created_at: number
}

const tools = [
  {
    name: 'list_tasks_for_date',
    title: 'List scheduled tasks for a date',
    description: 'List only the signed-in user\'s Structured tasks for one date. Use this before creating tasks when existing schedule conflicts matter.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Calendar date in YYYY-MM-DD format.' },
      },
      required: ['date'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string' },
        tasks: { type: 'array', items: { type: 'object' } },
      },
      required: ['date', 'tasks'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'create_scheduled_tasks',
    title: 'Create scheduled tasks',
    description: 'Add one or more tasks to the signed-in user\'s Structured schedule. Use a fresh request_id for each user instruction and reuse that same ID only when retrying the identical call.',
    inputSchema: {
      type: 'object',
      properties: {
        request_id: {
          type: 'string',
          pattern: '^[A-Za-z0-9_-]{8,64}$',
          description: 'A fresh opaque 8-64 character ID for this user instruction. Reuse it on retries to prevent duplicate tasks.',
        },
        tasks: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_TASKS_PER_CALL,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', minLength: 1, maxLength: 160 },
              date: { type: 'string', description: 'Calendar date in YYYY-MM-DD format.' },
              start_time: { type: 'string', description: 'Local wall-clock time in 24-hour HH:MM format.' },
              duration_minutes: { type: 'integer', minimum: 5, maximum: 240, default: DEFAULT_DURATION_MIN },
              notes: { type: 'string', maxLength: 4000, default: '' },
            },
            required: ['title', 'date', 'start_time'],
            additionalProperties: false,
          },
        },
      },
      required: ['request_id', 'tasks'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        created: { type: 'array', items: { type: 'object' } },
        conflicts: { type: 'array', items: { type: 'object' } },
      },
      required: ['created', 'conflicts'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
]

const jsonHeaders = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, mcp-protocol-version',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

function json(body: unknown, status = 200, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...jsonHeaders, ...headers } })
}

function rpcResult(id: JsonRpcRequest['id'], result: unknown) {
  return json({ jsonrpc: '2.0', id: id ?? null, result })
}

function rpcError(id: JsonRpcRequest['id'], code: number, message: string, data?: unknown) {
  return json({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data === undefined ? {} : { data }) } })
}

function toolError(message: string) {
  return { isError: true, content: [{ type: 'text', text: message }] }
}

function publicTask(row: TaskRow) {
  return {
    id: row.id,
    title: row.title,
    date: row.date,
    start_time: row.start_min === null ? null : formatTime(row.start_min),
    duration_minutes: row.duration_min,
    notes: row.notes,
    done: row.done,
  }
}

function authChallenge(resourceUrl: string) {
  const metadataUrl = `${resourceUrl}/.well-known/oauth-protected-resource`
  return json(
    { error: 'unauthorized', error_description: 'Sign in with your Structured account to use this planner.' },
    401,
    { 'WWW-Authenticate': `Bearer resource_metadata="${metadataUrl}"` },
  )
}

async function authenticate(request: Request): Promise<{ user: User; client: SupabaseClient } | null> {
  const authorization = request.headers.get('Authorization') ?? ''
  const token = authorization.replace(/^Bearer\s+/i, '')
  if (!token || token === authorization) return null

  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: { user }, error } = await client.auth.getUser(token)
  return error || !user ? null : { user, client }
}

async function listTasks(client: SupabaseClient, user: User, args: Record<string, unknown>) {
  if (!isIsoDate(args.date)) return toolError('date must be a real calendar date in YYYY-MM-DD format.')
  const { data, error } = await client
    .from('tasks')
    .select('id,user_id,title,date,start_min,duration_min,notes,done,created_at')
    .eq('user_id', user.id)
    .eq('date', args.date)
    .order('start_min', { ascending: true, nullsFirst: false })

  if (error) return toolError(`Could not list tasks: ${error.message}`)
  const result = { date: args.date, tasks: (data as TaskRow[]).map(publicTask) }
  return {
    structuredContent: result,
    content: [{ type: 'text', text: result.tasks.length ? `Found ${result.tasks.length} task(s) on ${args.date}.` : `No tasks are scheduled on ${args.date}.` }],
  }
}

async function createTasks(client: SupabaseClient, user: User, args: Record<string, unknown>) {
  const requestId = typeof args.request_id === 'string' ? args.request_id : ''
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) return toolError('request_id must contain 8-64 letters, numbers, underscores, or hyphens.')

  const validated = validateTasks(args.tasks)
  if (!validated.tasks) return toolError(validated.error ?? 'Invalid tasks.')

  const now = Date.now()
  const ids = validated.tasks.map((_, index) => `mcp:${user.id}:${requestId}:${index}`)
  const rows = validated.tasks.map((task, index) => ({
    id: ids[index],
    user_id: user.id,
    title: task.title,
    icon: '📝',
    color: '#606C38',
    date: task.date,
    start_min: parseStartTime(task.start_time),
    duration_min: task.duration_minutes,
    notes: task.notes,
    subtasks: [],
    done: false,
    created_at: now + index,
  }))

  const { error: insertError } = await client.from('tasks').upsert(rows, { onConflict: 'id', ignoreDuplicates: true })
  if (insertError) return toolError(`Could not create tasks: ${insertError.message}`)

  const dates = [...new Set(validated.tasks.map((task) => task.date))]
  const { data, error } = await client
    .from('tasks')
    .select('id,user_id,title,date,start_min,duration_min,notes,done,created_at')
    .eq('user_id', user.id)
    .in('date', dates)
    .order('start_min', { ascending: true, nullsFirst: false })
  if (error) return toolError(`Tasks were created, but the result could not be verified: ${error.message}`)

  const allTasks = data as TaskRow[]
  const created = ids.map((id) => allTasks.find((task) => task.id === id)).filter((task): task is TaskRow => Boolean(task))
  if (created.length !== ids.length) return toolError('The task write could not be fully verified. Reuse the same request_id before trying a new one.')

  const conflicts: { task_id: string; task_title: string; overlaps_with_id: string; overlaps_with_title: string }[] = []
  for (const task of created) {
    if (task.start_min === null) continue
    for (const other of allTasks) {
      if (other.id === task.id || other.date !== task.date || other.start_min === null) continue
      if (task.start_min < other.start_min + other.duration_min && other.start_min < task.start_min + task.duration_min) {
        conflicts.push({ task_id: task.id, task_title: task.title, overlaps_with_id: other.id, overlaps_with_title: other.title })
      }
    }
  }

  const result = { created: created.map(publicTask), conflicts }
  return {
    structuredContent: result,
    content: [{ type: 'text', text: `Added ${created.length} task(s) to the signed-in user's schedule${conflicts.length ? ` with ${conflicts.length} overlap warning(s)` : ''}.` }],
  }
}

Deno.serve(async (request: Request) => {
  const projectUrl = Deno.env.get('SUPABASE_URL')!.replace(/\/$/, '')
  const resourceUrl = `${projectUrl}/functions/v1/structured-mcp`
  const pathname = new URL(request.url).pathname.replace(/\/$/, '')

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: jsonHeaders })

  if (request.method === 'GET' && pathname.endsWith('/.well-known/oauth-protected-resource')) {
    return json({
      resource: resourceUrl,
      authorization_servers: [`${projectUrl}/auth/v1`],
    })
  }

  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST, OPTIONS' })

  const auth = await authenticate(request)
  if (!auth) return authChallenge(resourceUrl)

  let rpc: JsonRpcRequest
  try {
    rpc = await request.json()
  } catch {
    return rpcError(null, -32700, 'Parse error')
  }
  if (!rpc || Array.isArray(rpc) || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
    return rpcError(rpc?.id ?? null, -32600, 'Invalid Request')
  }

  if (rpc.method.startsWith('notifications/')) return new Response(null, { status: 202 })
  if (rpc.method === 'ping') return rpcResult(rpc.id, {})
  if (rpc.method === 'initialize') {
    const requested = rpc.params?.protocolVersion
    const protocolVersion = typeof requested === 'string' && ALLOWED_PROTOCOL_VERSIONS.has(requested) ? requested : '2025-06-18'
    return rpcResult(rpc.id, {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      instructions: 'Create and list tasks only for the currently authenticated Structured account. Dates must be explicit YYYY-MM-DD values and times must be local 24-hour HH:MM values.',
    })
  }
  if (rpc.method === 'tools/list') return rpcResult(rpc.id, { tools })
  if (rpc.method === 'tools/call') {
    const name = rpc.params?.name
    const args = rpc.params?.arguments
    if (typeof name !== 'string' || !args || typeof args !== 'object' || Array.isArray(args)) return rpcError(rpc.id, -32602, 'Invalid tool arguments')
    if (name === 'list_tasks_for_date') return rpcResult(rpc.id, await listTasks(auth.client, auth.user, args as Record<string, unknown>))
    if (name === 'create_scheduled_tasks') return rpcResult(rpc.id, await createTasks(auth.client, auth.user, args as Record<string, unknown>))
    return rpcError(rpc.id, -32602, `Unknown tool: ${name}`)
  }

  return rpcError(rpc.id, -32601, 'Method not found')
})
