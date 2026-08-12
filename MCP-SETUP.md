# Structured MCP setup

This integration lets ChatGPT or Codex add tasks to the signed-in user's Structured schedule through a remote Supabase Edge Function. It reuses the existing Supabase account and never stores or asks for a second password.

The MCP exposes two focused tools:

- `list_tasks_for_date` reads only the authenticated user's tasks for one date.
- `create_scheduled_tasks` adds 1-25 scheduled tasks for that same user. Calls are idempotent when the client reuses the same `request_id` after a retry.

OAuth access tokens are deliberately more restricted than normal app sessions: they can read and insert only the token owner's tasks, cannot update/delete existing tasks, and cannot access chat, Telegram settings, sharing metadata, or the linked partner's schedule. The web app still supports the explicit two-account social view through `account_shares`.

## Prerequisites

- The existing Supabase project and its two Structured Auth users.
- The Structured web app hosted at a stable HTTPS URL.
- Supabase CLI 2.54.11 or newer for deployment.
- A ChatGPT account/workspace where developer mode and custom MCP connections are available.

## 1. Apply the security migration

From the repository root, link the correct Supabase project and review the target before applying:

```bash
supabase link --project-ref YOUR_PROJECT_REF
supabase migration list
supabase db push
```

The migration is `supabase/migrations/20260809174029_secure_mcp_task_access.sql`. If the project has exactly two existing Auth users, it safely creates both sharing directions automatically. If it has any other number, no sharing is inferred; add only the intended pair in the SQL editor:

```sql
insert into public.account_shares (owner_id, viewer_id)
select owner.id, viewer.id
from auth.users owner
join auth.users viewer on owner.id <> viewer.id
where owner.email in ('FIRST_ACCOUNT_EMAIL', 'SECOND_ACCOUNT_EMAIL')
  and viewer.email in ('FIRST_ACCOUNT_EMAIL', 'SECOND_ACCOUNT_EMAIL')
on conflict do nothing;
```

Keep public sign-up disabled. `account_shares` is read-only to app users; only a project administrator can change the pair.

## 2. Enable Supabase OAuth 2.1

In the Supabase dashboard:

1. Set **Authentication > URL Configuration > Site URL** to the hosted Structured app URL.
2. Open **Authentication > OAuth Server**, enable the OAuth 2.1 server, and set **Authorization Path** to `/`.
3. Enable **Dynamic client registration** so MCP clients can register through standards-based discovery.
4. Prefer an asymmetric Auth signing key (RS256 or ES256), as recommended for OAuth/JWKS validation.

The app detects the `authorization_id` query parameter at `/`, keeps it through the existing login, and displays an explicit allow/deny screen.

Official references: [Supabase MCP authentication](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication), [Supabase OAuth setup](https://supabase.com/docs/guides/auth/oauth-server/getting-started), and [OpenAI plugin authentication](https://developers.openai.com/plugins/build/auth).

## 3. Deploy the Edge Function

No extra secret is required. Supabase supplies `SUPABASE_URL` and `SUPABASE_ANON_KEY` to the function. The MCP intentionally does not use the service-role key.

```bash
supabase functions deploy structured-mcp --project-ref YOUR_PROJECT_REF --no-verify-jwt
```

`supabase/config.toml` records `verify_jwt = false` because the function must return an OAuth discovery challenge before login. The function then validates every bearer token with `supabase.auth.getUser()` and performs database work through that user's RLS-scoped client.

The remote MCP URL is:

```text
https://YOUR_PROJECT_REF.supabase.co/functions/v1/structured-mcp
```

## 4. Verify before connecting ChatGPT

The protected-resource document should be public:

```bash
curl https://YOUR_PROJECT_REF.supabase.co/functions/v1/structured-mcp/.well-known/oauth-protected-resource
```

An unauthenticated MCP request should return HTTP 401 with a `WWW-Authenticate` header:

```bash
curl -i -X POST https://YOUR_PROJECT_REF.supabase.co/functions/v1/structured-mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke-test","version":"1.0"}}}'
```

For end-to-end tool inspection, run `npx @modelcontextprotocol/inspector@latest`, connect with Streamable HTTP, complete OAuth, then call `list_tasks_for_date` and `create_scheduled_tasks` with a test task. Delete that test task in Structured afterward if desired.

## 5. Connect ChatGPT or Codex

In ChatGPT, enable developer mode under **Settings > Security and login**. Add a plugin/MCP connection with the HTTPS URL above, review the two discovered tools, and complete the Structured/Supabase login and consent screen. Once the connection is attached to the account, it can be selected from ChatGPT conversations on supported clients, including the phone app.

Try:

> Add CDC revision tomorrow from 10 to 11 in my Structured schedule.

For several tasks, include each title and time. The client can send them in one idempotent `create_scheduled_tasks` call.

Availability of developer mode and custom MCP connections depends on the ChatGPT account and workspace policy. See [OpenAI's connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt).

### If the plugin is installed but its task tools are missing

Installation and OAuth consent do not attach a connection to every conversation automatically. In the affected ChatGPT or Codex conversation:

1. Open the tools menu and add the Structured MCP connection to that conversation.
2. If the connection predates this MCP deployment or its tool metadata changed, refresh or recreate the developer-mode connection so the client scans `tools/list` again.
3. Confirm the connection review shows both `list_tasks_for_date` and `create_scheduled_tasks` before testing a prompt.
4. If the connection is part of a packaged plugin, confirm its `.app.json` references the registered Structured connection ID; this repository cannot infer or change that account-specific `plugin_asdk_app...` value.

The repository controls the MCP endpoint and its tool metadata. ChatGPT/Codex workspace policy, per-conversation tool attachment, cached connection metadata, and packaged-plugin connection IDs are client/platform configuration and cannot be changed by deploying this repository.

## Security checks after deployment

- Sign in as each account and confirm the normal friend timeline still shows only the linked partner.
- Confirm an OAuth-connected MCP lists only that signed-in account's tasks.
- Confirm changing a task's `user_id` through the Data API is rejected.
- Keep Supabase public sign-up disabled and remove stale rows from `account_shares` if an account is replaced.
- Review Auth OAuth grants periodically and revoke the ChatGPT/Codex grant when it is no longer needed.
