# Going Live — your 10-minute checklist

The site auto-deploys to GitHub Pages on every push. Until you finish the Supabase
steps below, the live site runs in **local demo mode** (everything works, but no
login/sync/chat between devices).

## 1. Create the Supabase project (~3 min)

1. Go to [supabase.com](https://supabase.com) → Sign in with GitHub (free, no card).
2. **New project** → name it `structured-daily`, pick a strong DB password (save it
   somewhere), region `South Asia (Mumbai)` → **Create**.
3. Wait ~1 minute for provisioning.

## 2. Create the tables (~1 min)

1. Left sidebar → **SQL Editor** → **New query**.
2. Paste the entire contents of [`supabase/schema.sql`](supabase/schema.sql) → **Run**.
   You should see "Success. No rows returned".

### Updating an existing project

If you created the tables before the recurring-task and chat-read-receipt update,
run [`supabase/migrations/20260713_recurring_tasks_and_read_receipts.sql`](supabase/migrations/20260713_recurring_tasks_and_read_receipts.sql)
once in the SQL Editor. This adds the fields required for recurring occurrences,
unread counts, and “Seen at” timestamps.

## 3. Create the two accounts (~2 min)

1. Left sidebar → **Authentication** → **Users** → **Add user** → **Create new user**.
2. Create yours: your email + a password. ✅ Check **Auto Confirm User**.
3. Create hers the same way (any email works, e.g. her real one; set the password
   yourself and just send it to her). ✅ Auto Confirm.
4. Also: **Authentication → Sign In / Up** → disable **Allow new users to sign up**
   (so it stays a 2-person app).
5. Link only these two accounts for the friend timeline by running the
   `account_shares` insert in [`MCP-SETUP.md`](MCP-SETUP.md). Existing projects
   with exactly two users are linked automatically by the security migration.

## 4. Connect the deployed site to Supabase (~2 min)

1. In Supabase: **Project Settings → API** — copy the **Project URL** and the
   **anon public** key.
2. On the GitHub repo page: **Settings → Secrets and variables → Actions →
   Variables tab → New repository variable**:
   - `VITE_SUPABASE_URL` = the Project URL
   - `VITE_SUPABASE_ANON_KEY` = the anon key
3. Repo → **Actions** → select the latest "Deploy to GitHub Pages" run → **Re-run
   all jobs** (or just push any commit). Two minutes later the live site shows the
   sign-in screen.

> The anon key is designed to be public — security comes from Row Level Security,
> which the schema already enforces (each user can only write their own rows).

## 5. Local dev with sync (optional)

Copy `app/.env.example` to `app/.env.local`, fill in the same two values, restart
`npm run dev`.

## 6. Her name in the UI (30 sec)

Edit `app/src/config.ts` → change `FRIEND_NAME = 'Friend'` to her name → push.

## 7. Telegram reminders (optional)

1. Create a bot with Telegram's **@BotFather** and copy its token.
2. In Supabase **Project Settings â†’ Vault**, create a secret named
   `telegram_bot_token` containing that token.
3. Run `supabase/migrations/20260716_enable_telegram_task_reminders.sql` in the
   SQL Editor to enable the one-minute delivery job.
4. Deploy the `/start` webhook function (replace the project ref):

   ```bash
   supabase functions deploy telegram-start --project-ref your_project_ref --no-verify-jwt
   ```

5. Open `https://YOUR_PROJECT_REF.supabase.co/functions/v1/telegram-start`
   once to register the Telegram webhook. The function securely reads the
   existing `telegram_bot_token` Vault secret.
6. Send `/start` to the bot. It will reply with your numeric Telegram chat ID;
   enter that ID in the app's Settings. Tasks can then opt into a reminder from
   their editor.

## 8. AI day planning (optional free model)

The app always includes an on-device quick planner for common duration and time
phrases. For more flexible natural-language planning, deploy the `plan-day` Edge
Function. Each user can have a separate Gemini API key stored in Supabase Vault
under `gemini_api_key_<auth user id>`. Apply the AI planner migration before
deploying the function:

```bash
supabase db push --project-ref your_project_ref
supabase functions deploy plan-day --project-ref your_project_ref
```

Create keys in Google AI Studio and keep their values out of the Vite environment,
Git, and migration files. The function authenticates the caller and retrieves
only that user's encrypted Vault key. It uses `gemini-3.1-flash-lite`, which has
a free API tier with usage limits. Requests on the free tier may be used by Google
to improve its products, so only enable it if that data handling is acceptable.

## Optional: ChatGPT/Codex schedule integration

To add tasks remotely from ChatGPT or Codex (including supported phone clients),
follow [`MCP-SETUP.md`](MCP-SETUP.md). It reuses the same Supabase login, adds an
OAuth consent screen, deploys a minimal planner MCP Edge Function, and replaces
global signed-in task visibility with explicit two-account sharing.

## Done

- She opens the site URL on her phone, signs in with the credentials you gave her,
  optionally "Add to Home Screen".
- You both see each other's timelines under the person tab, chat under Chat, and a
  green dot when the other is in the app.
