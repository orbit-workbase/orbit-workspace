# ORBIT × GitHub: setup guide (GitHub App + Supabase)

How the pieces talk to each other:

```
Panel ──"Connect Github"──► Edge Function github-install ──► URL of GitHub's install page
Browser ──► GitHub (sign in, choose account, permissions, repositories, confirm)
GitHub ──► Edge Function github-callback   (checks the signed state + GitHub's code, saves the installation)
        └─► redirects the browser back to ORBIT (?github=connected)
Panel ──► github-connection "repos"  ──► repository list (GitHub App private key stays on the server)
User picks a repo ──► github-connection "select" ──► first sync into Supabase tables
GitHub ──webhook──► Edge Function github-webhook ──► re-sync ──► Supabase Realtime ──► panel updates itself
```

Nothing is typed by the user (no URL, no token), and no GitHub secret ever reaches the browser.

---

## 1. Put the files in your project

| From this download | Goes to |
|---|---|
| `supabase/migrations/20260101000000_github_integration.sql` | `supabase/migrations/` |
| `supabase/functions/_shared/github.ts`, `sync.ts` | `supabase/functions/_shared/` |
| `supabase/functions/github-install`, `github-callback`, `github-connection`, `github-webhook` (each has an `index.ts`) | `supabase/functions/<same name>/index.ts` |
| `src/features/integrations/development/useGithubIntegration.ts` | `src/features/integrations/development/` |
| `src/features/integrations/development/GithubPanel.tsx` | replaces your current `GithubPanel.tsx` |

Delete `githubDevData.ts` (the temporary backend). `githubModel.ts`, `GithubIcons.tsx`, the CSS and `stringHighlight.ts` stay as they are.

Open `useGithubIntegration.ts` and check line 2: `import { supabase } from '../../../lib/supabase'`. Change the path/name to wherever your Supabase client lives.

---

## 2. Create the GitHub App

GitHub → **Settings → Developer settings → GitHub Apps → New GitHub App**
(for an organization: the organization's Settings → Developer settings).

| Field | Value |
|---|---|
| GitHub App name | `ORBIT` (or `ORBIT Dev` for testing). The slug in its URL is your `GITHUB_APP_SLUG` |
| Homepage URL | your app URL |
| **Callback URL** | `https://<project-ref>.supabase.co/functions/v1/github-callback` |
| Request user authorization (OAuth) during installation | **tick it** |
| Expire user authorization tokens | leave on |
| Setup URL | not available once the box above is ticked. That is fine: GitHub uses the Callback URL instead |
| Webhook → Active | on |
| Webhook URL | `https://<project-ref>.supabase.co/functions/v1/github-webhook` |
| Webhook secret | a long random string (keep it, it is `GITHUB_WEBHOOK_SECRET`) |
| Repository permissions | **Metadata: Read-only**, **Contents: Read-only**, **Issues: Read-only**, **Pull requests: Read-only** |
| Subscribe to events | **Issues**, **Pull request**, **Push**. (`installation` and `installation_repositories` are always sent) |
| Where can this app be installed? | **Any account** |

Click **Create GitHub App**, then on its page:

1. Copy the **App ID**.
2. Copy the **Client ID**.
3. **Generate a new client secret** and copy it (shown once).
4. **Generate a private key**. A `.pem` file downloads.

### Convert the private key (important)

GitHub gives a "PKCS#1" key; the function needs "PKCS#8", base64 encoded in one line:

```bash
openssl pkcs8 -topk8 -inform PEM -outform PEM -nocrypt -in your-app.private-key.pem -out key-pkcs8.pem
base64 -w0 key-pkcs8.pem          # Linux / Git Bash   (macOS: base64 -i key-pkcs8.pem | tr -d '\n')
```

PowerShell instead of the last line:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("key-pkcs8.pem"))
```

Keep the `.pem` files out of git. Delete them after the secret is stored.

---

## 3. Supabase

### 3.1 Link the CLI

```bash
supabase login
supabase link --project-ref <project-ref>
```

### 3.2 Fix the access rule, then push the migration

Open `supabase/migrations/20260101000000_github_integration.sql` and find `github_is_member`.
It decides **who may open a project**. The default assumes `public.projects(id, owner_id)`.
If you use a members table, change that one query. Then:

```bash
supabase db push
```

### 3.3 Secrets

```bash
supabase secrets set \
  GITHUB_APP_ID=123456 \
  GITHUB_APP_SLUG=orbit \
  GITHUB_CLIENT_ID=Iv1.xxxxxxxx \
  GITHUB_CLIENT_SECRET=xxxxxxxx \
  GITHUB_WEBHOOK_SECRET=the-webhook-secret-from-step-2 \
  GITHUB_STATE_SECRET=$(openssl rand -hex 32) \
  APP_URL=http://localhost:5173

supabase secrets set GITHUB_APP_PRIVATE_KEY="<the one-line base64 from step 2>"
```

`APP_URL` is where the browser returns after GitHub (your dev server now, your real domain in production).
`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically.

### 3.4 Two functions must be public

GitHub (not a logged-in user) calls the callback and the webhook. Add to `supabase/config.toml`:

```toml
[functions.github-callback]
verify_jwt = false

[functions.github-webhook]
verify_jwt = false
```

They protect themselves: the callback checks the signed `state` and GitHub's OAuth code, the webhook checks the webhook signature.

### 3.5 Deploy

```bash
supabase functions deploy github-install
supabase functions deploy github-connection
supabase functions deploy github-callback
supabase functions deploy github-webhook
```

---

## 4. Frontend

1. Wherever your code renders `<GithubPanel ... />` (probably `ActivityPanel.tsx`), pass the project id:

   ```tsx
   <GithubPanel workspace={github} projectId={projectId} onViewConnections={...} onClearConnections={...} />
   ```

   `projectId` must be the same uuid the `github_is_member` rule checks.
2. Remove `VITE_GITHUB_TOKEN` from `.env.local` and revoke that token on GitHub. It is no longer used.
3. Restart the dev server.

---

## 5. Try it

1. Open the panel. You see **No repository data yet** and **Connect Github**.
2. Click **Connect Github**. GitHub's install page opens.
3. Choose the account or organization, review permissions, pick all or selected repositories, confirm.
4. You land back in ORBIT. The header says **Connected** and the repository box shows the account.
5. Open the dropdown, pick a repository. The pill says **Syncing…**, then **Synced**, and the numbers and activity appear.
6. Push a commit to that repository. Within a few seconds it shows in the list, with no refresh.
7. **Remove** returns to **No repository data yet**.

If the organization needs an owner's approval you come back with "Waiting for the GitHub organization owner to approve…". After the owner approves, click Connect Github again.

---

## 6. When something does not work

| What you see | Check |
|---|---|
| "Missing secret …" in the function logs | `supabase secrets list`, then redeploy the function |
| Click on Connect does nothing, console says 401/403 | you are signed out, or `github_is_member` returns false for this project |
| Back in ORBIT with "connection could not be completed" | function logs for `github-callback`; usually a wrong `GITHUB_CLIENT_SECRET`, or Callback URL not exactly the function URL |
| `importPKCS8` / "invalid key" | the key was not converted to PKCS#8, or not base64 in one line |
| Repository list empty | the app was installed with "Only select repositories" and none selected; use "Configure" on GitHub, then switch tabs back to ORBIT (the list refreshes) |
| Numbers never appear, pill stays "Syncing…" | logs of `github-connection`; GitHub permissions must include Contents, Issues, Pull requests (re-accept after changing them) |
| Panel does not update after a push | GitHub App → Advanced → Recent deliveries (should be 200); webhook secret equal on both sides; `github-webhook` deployed with `verify_jwt = false` |
| Updates only every ~30 s | Realtime is not on for the three tables; the migration adds them to `supabase_realtime` |

Logs: Supabase dashboard → Edge Functions → pick the function → Logs.

---

## 7. Security notes

- The GitHub App private key, client secret and webhook secret exist only as Supabase secrets. Never put them in `.env` files that Vite exposes (`VITE_*`).
- The browser can only **read** the four tables, and only for projects the user may open. All writes come from the Edge Functions.
- Installation id swapping is blocked: after GitHub redirects back, the function exchanges the OAuth code and checks the person really has access to that installation.
- The `state` is signed, expires after 15 minutes and carries the project and user, so a link cannot be reused for another project.
- Revoke any token you ever pasted in chat, email or a commit.
