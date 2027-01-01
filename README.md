# Tropas

Tropas is a messaging app for your crew with Supabase sign-in, username profiles, friend requests, direct and group chats, and private photo/file sharing.

## Hangout rebuild progress

- [x] Phase 1 — Invite-only signup UI and migration implemented (apply migration and complete the two-account check before release)
- [ ] Phase 2 — Private server, channels, DMs, and message interactions
- [ ] Phase 3 — Profiles, status, colors, and online presence
- [ ] Phase 4 — Private compressed photo/GIF/video sharing
- [ ] Phase 5 — Custom emoji, stickers, and polls
- [ ] Phase 6 — Voice, then video (free connectivity limits to be tested)

The existing Tropas accounts, profiles, friendships, direct chats, group chats, and media are the foundation for this rebuild. Schema changes are additive; existing data is not removed.

### Cost, privacy, and egress requirements

- Keep the client on the Supabase publishable key only. A service-role/secret key must never be in Vite environment variables, browser code, or Git.
- Enable RLS on every new user-data table. Channel and DM reads/writes must check membership in database policies or trusted server functions, not only in React. Keep Storage buckets private and enforce object access through `storage.objects` RLS policies tied to the same membership checks.
- Use the existing Supabase Storage project for photos and videos. Compress supported still images in the browser, cap video/file sizes, and display project storage use against the Free plan's 1 GB quota without exposing object names or private file metadata.
- For lower egress, create appropriately sized thumbnails, lazy-load media, cache stable objects safely, and query messages in pages (load older history only when requested/needed). Do not download full video or image bytes just to render a chat list.
- Keep database backups local by default using the script below. Back up before schema changes; a database dump does not contain Storage object bytes.

## Existing app foundation

- [x] Phase 1 — Setup, authentication, PWA shell, and first deployment
- [x] Phase 2 — Profiles, username search, friend requests, unfriend, and blocking
- [x] Phase 3 — One-to-one real-time text chat
- [ ] Phase 4 — Reactions and replies; private media attachments are included in migration 3
- [ ] Phase 5 — Group creation and messaging (advanced member management remains)
- [ ] Phase 6 — Voice and video calls
- [ ] Phase 7 — Notifications (PWA foundation moved forward; push notifications remain here)
- [ ] Phase 8 — Design polish, security review, and final testing
  - [x] Visual redesign of sign-in, messaging, people, and profile screens; responsive monochrome navigation.
  - [ ] Security review and end-to-end testing remain.

## Free services and current limits

The app is designed around the free tiers. As checked against the providers' official documentation on December 30, 2026:

- Supabase Free includes 50,000 monthly active users, 500 MB database, 1 GB file storage, and 5 GB egress. Free projects may pause after one week of inactivity; keep a reminder to open the project or use the dashboard's resume flow. Current limits can change: [Supabase pricing](https://supabase.com/pricing).
- Supabase's built-in Auth mailer is for testing only: it can send only to team-authorized email addresses and is currently limited to 2 emails/hour. A custom SMTP server can use the Free plan, but your email provider may have separate limits or require a verified sender/domain: [Supabase SMTP guide](https://supabase.com/docs/guides/auth/auth-smtp).
- Cloudflare Pages Free currently allows 500 builds/month and 20,000 files per site: [Pages limits](https://developers.cloudflare.com/pages/platform/limits/).
- Cloudflare TURN is free only when used with Cloudflare Realtime SFU. Standalone TURN is currently $0.05 per real-time GB outbound, so calls will need a genuinely free relay option or an explicitly approved free-tier architecture before being enabled: [Cloudflare TURN pricing and limits](https://developers.cloudflare.com/realtime/turn/).
- Supabase Free projects and Cloudflare Pages can be used without a paid subscription. Do not select paid add-ons or plans when setting up accounts.
- Keep media small: Supabase Free has a shared 1 GB Storage quota and 5 GB egress quota. Channel membership and private bucket RLS are mandatory; the client uses only the publishable key, never a service-role key.

## Requirements

- Node.js 20.19+ or 22.12+ (this project was verified with Node.js 26.15.1)
- npm
- A free Supabase account/project

## Run locally

1. Open this project folder in VS Code.
2. In VS Code, choose **Terminal → New Terminal**.
3. Type `npm.cmd install` and press **Enter**.
4. In the Supabase dashboard, create a **Free** project. Open **Project Settings → API** (or the **Connect** dialog) and copy the project URL and publishable key. The publishable key is intended for browser apps; never paste a `service_role` or secret key into this project.
5. In VS Code Explorer, copy `.env.example` and rename the copy to `.env.local`.
6. Open `.env.local`. Replace the example values with the values from Supabase:

   ```dotenv
   VITE_SUPABASE_URL=https://your-project-id.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
   ```

7. In the Supabase dashboard, open **SQL Editor → New query**. Open `supabase/migrations/202612300001_initial_profiles.sql` in VS Code, copy all of it, paste it into the SQL Editor, and click **Run**. This creates the profile table, signup trigger, and row-level policies.
8. In Supabase, open **Authentication → URL Configuration**. Set **Site URL** to `https://bloom-chat.yuziro42.workers.dev` and add that same URL under **Redirect URLs**. Also add `http://localhost:5173` there only if you will test locally. Keep **Confirm email** enabled under the email provider settings. Tropas returns verification links to the site where sign-up started.
9. Back in the VS Code terminal, type `npm.cmd run dev` and press **Enter**. Open the printed local URL (usually `http://localhost:5173`) in your browser.
10. Create an account with an email address belonging to a member of the Supabase organization while using Supabase's built-in mailer. Confirm the email from your inbox, then sign in. The built-in mailer is limited as described above; configure a free custom SMTP provider before testing with unrelated addresses or inviting people.

To stop the development server, focus its terminal and press **Ctrl+C**.

## Back up the database (free, local copy)

Supabase Free does not include automatic database backups. This script uses PostgreSQL's `pg_dump` and creates a verified custom-format dump only on your computer. It does not upload the backup, use an Edge Function, or require a paid service.

1. Install PostgreSQL command-line tools if `pg_dump` and `pg_restore` are not already available in a new VS Code terminal. The official Windows installer is at [postgresql.org/download/windows](https://www.postgresql.org/download/windows/); only the client tools are needed for this script.
2. In the Supabase dashboard, open the project **Connect** dialog and select the **Session pooler** connection details if the direct database host is unreachable on your network. Keep the Supabase dashboard private.
3. In VS Code, choose **Terminal → New Terminal** and run:

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup-supabase.ps1
   ```

4. Enter the host, port, database name, and username exactly as shown in the Connect dialog. Enter the database password at the secure prompt; it is not echoed or saved in the repository. The command's `ExecutionPolicy Bypass` applies to this process only and does not change your Windows policy. The script creates a timestamped `.dump` under `backups\`, verifies it with `pg_restore --list`, restricts the folder to your Windows account, and removes its temporary password file.
5. Copy the resulting dump to a private, separately secured drive if you need an off-device backup. The database archive contains private account and message data; do not email it or commit it to Git.

The database dump includes schema, rows, and Storage metadata, but **not the actual photo/video object bytes** stored by Supabase Storage. Back those files up separately before depending on media recovery. To restore, use `pg_restore` only into a separate empty test project/database first; never restore over the live Tropas database as a casual test. Back up before applying schema migrations.

## Invite-only sign-up (hangout rebuild phase 1)

This migration adds one-time invite links without changing or deleting existing accounts or messages. **Apply the migration to Supabase before deploying the matching app code**, so the database's Auth trigger is enforcing invites as soon as the signup screen changes:

1. In Supabase, open **SQL Editor → New query**.
2. In VS Code, open `supabase/migrations/202701010001_invite_only_signup.sql`, press **Ctrl+A**, then **Ctrl+C**.
3. Paste the SQL into the Supabase editor and click **Run**.
4. Sign in with an existing Tropas account. Open **Profile → Invite your friends → Create invite** and copy the link. Links work once, expire after seven days, and each account can keep up to five active links; active links can be revoked from Profile.
5. In another browser profile, open the invite link, create an account, and confirm the email. Existing users can continue signing in without an invite.

To test invite enforcement with two accounts, use Account A to generate a link, then use a new email address for Account B. Complete email verification and sign in as B. Try the same link a second time and try opening signup without a link; both must be rejected. Finally sign back in to A and confirm its existing profile and chats remain. Email delivery still depends on the SMTP provider configured in Supabase; the built-in mailer only sends to team-authorized addresses and is limited to two messages per hour.

## Enable profiles, friends, and text chats

The chat screens are in the app, but Supabase needs the second migration before friend search or messaging can work:

1. In Supabase, open **SQL Editor → New query**.
2. In VS Code, open `supabase/migrations/202612300002_friends_and_direct_chat.sql`, press **Ctrl+A**, then **Ctrl+C**.
3. Paste the SQL into the Supabase editor and click **Run**. It creates the friends, blocks, direct-conversation, and message tables; hides profiles from blocked users; adds row-level policies and server-side friend/chat checks; and enables message limits and Realtime.
4. Reload Tropas. On first sign-in, choose a unique username; that username is the name people see. Email addresses are not shown in people search.

The database limits friend requests to 20 per hour and messages to 30 per minute, with a 4,000-character message cap. A blocked or non-friend account cannot start or continue a direct chat.

## Enable profile photos, media messages, and group chats

Apply this migration after the friends/direct-chat migration above:

1. In Supabase, open **SQL Editor → New query**.
2. In VS Code, open `supabase/migrations/202612310001_media_profiles_and_groups.sql`, press **Ctrl+A**, then **Ctrl+C**.
3. Paste the SQL into the Supabase editor and click **Run**. It adds group membership, server-checked group creation, private `avatars` and `chat-media` buckets, and storage/message RLS policies.
4. Reload Tropas. Open **Profile → Choose photo** to upload an avatar. In a conversation, use **+** to attach an image, video, audio clip, PDF, or text file. In **People**, choose **Create group**, enter a name, select accepted friends, and create it.

The app compresses still images when the browser can make a smaller WebP copy. GIFs retain animation; videos are not transcoded and must already be 25 MB or smaller. Chat attachments are capped at 25 MB; profile-photo uploads can be up to 25 MB before compression and the stored result is capped at 5 MB. Supabase Free has a 1 GB Storage allowance; these features do not require a paid API or plan. The server limits group creation to five per hour and groups to 20 members. The group creator is the initial admin; adding/removing members, leaving groups, and group-photo changes are not included yet.

## Storage usage and loading older messages

After applying the media migration and the invite-only migration, apply `supabase/migrations/202701010002_storage_usage.sql` in **SQL Editor → New query**. It adds a signed-in-only RPC that returns only aggregate project storage bytes and object count; it does not expose bucket names, object paths, or file metadata. Refresh the **Profile → Project storage** meter to see the current project's bytes against the Free-plan 1 GB allowance. Other projects in the Supabase organization may also consume that shared allowance and are not included in this project's meter.

The chat initially loads the newest 50 messages. Use **Load older messages** when you need history; it fetches another page and preserves your scroll position. Images are lazy-loaded, while attachments use private signed URLs. The storage meter is only an indicator; it does not delete media or guarantee a live organization-wide quota figure.

## Test the friend and direct-chat foundation with two accounts

1. Use two different email addresses that can receive messages. If you have not configured custom SMTP, add both addresses as members of your Supabase organization first; the built-in mailer cannot send to arbitrary addresses.
2. Open Tropas in a normal browser window and create/verify/sign in to Account A. Set a username in the profile setup screen.
3. Open a private/incognito window, create/verify/sign in to Account B. Set a different username.
4. In Account A, open **People**, search for Account B's username, and send a friend request.
5. In Account B, open **People** and accept the request.
6. In Account A, open **People** and select **Message** next to Account B. Send a text; it should appear in Account B in real time.
7. Test a sign-out and sign-in on both accounts.

This tests username profiles, friend-request send/cancel/accept/decline, unfriend/block/unblock, and one-to-one text messaging. Invite links are covered in the earlier invite-only signup steps. Channels, message editing/reactions, calls, and push notifications are not implemented yet.

## Test photos, attachments, and group chat

After applying migration 3, sign in with two accounts that are already friends:

1. In Account A, open **Profile → Choose photo** and select a supported image. The avatar should appear in the account chip and wherever Account A appears in search/chat.
2. Open **People → Create group**, name it, select Account B, and create the group.
3. Keep Account B open; the new group should appear without a manual refresh. Open it and exchange text messages.
4. In the group, use **+** and select a small image, video, audio clip, or PDF/text file. Type a caption first if desired. Confirm Account B can see the attachment and that files over 25 MB are rejected.

Photos and chat files use private Supabase buckets and expiring signed URLs. After applying the storage-usage migration, the Profile screen shows aggregate project storage use. Supabase Free Storage is shared across projects; deleting old media from Tropas is not implemented yet.

The profile forms only ask for a username; it is the name shown in chats and people search. To keep existing Supabase projects compatible, saving the username also mirrors it into the legacy `display_name` database column. No schema migration is needed for this UI change.

The app has black (dark) and white (light) themes. The Profile screen also lets each account choose a personal background image. Tropas resizes JPG, PNG, or WebP files on-device (up to 1920×1080) and saves the result in that browser's local IndexedDB. Backgrounds are not uploaded or synced to Supabase, so they do not use project storage or egress; changing browsers or clearing browser data removes that local preference.

The refreshed interface keeps the palette strictly monochrome, uses solid surfaces instead of gradients, and adapts from phone-sized screens to wide desktop layouts. Subtle entrance, message, and control animations respect the device's reduced-motion preference.

## Cloudflare deployment

The existing URL from the deployment log (`*.workers.dev`) is a Cloudflare Worker serving the built website files. That is why a website can appear there, even though the project type is **Worker**, not **Pages**. You do not need to delete it. The requested long-term target is Pages; to create that separately:

1. In Cloudflare, select **Workers & Pages → Create → Pages → Connect to Git**. Choose the GitHub repository and authorize it if prompted. Make sure the new project says **Pages**, not **Worker**, and use the project name `tropas`. Cloudflare will provide `tropas.pages.dev` only if that Pages name is available. The current Worker address remains `bloom-chat.yuziro42.workers.dev` until you create and deploy the Pages project.
2. Set **Build command** to `npm run build` and **Build output directory** to `dist`.
3. In the Pages project's **Settings → Environment variables**, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for both Production and Preview. These are public client configuration values; never use a `VITE_` prefix for server secrets.
4. Deploy. Copy the `*.pages.dev` address, then replace the production **Site URL** and add the new URL under Supabase **Authentication → URL Configuration → Redirect URLs**. The app already requests confirmation redirects to the origin where sign-up began.
5. Test sign-up and password reset on the deployed URL. The Supabase built-in mailer still only sends to authorized team addresses.

Do not run `npx wrangler deploy` for the Pages project. Cloudflare Pages Free currently allows 500 builds/month and 20,000 files per site: [Pages limits](https://developers.cloudflare.com/pages/platform/limits/).

## Initial data model

The schema will grow with each phase, with row-level security on every user-data table and private storage:

| Table | Purpose |
| --- | --- |
| `profiles` | Public identity fields tied to one Supabase Auth user (created in Phase 1) |
| `friendships` | Friend requests and accepted relationships |
| `blocks` | Blocker/blocked-user pairs |
| `reports` | User-submitted abuse reports |
| `conversations` | Direct and group conversation metadata |
| `conversation_members` | Membership, role, unread/read state, and per-user settings |
| `messages` | Text messages and moderation/edit/delete state |
| `message_reactions` | One user's reaction on a message |
| `message_attachments` | Private media metadata and storage object references |
| `calls` | Call history and outcome |
| `push_subscriptions` | Per-device web push subscriptions |

Only authenticated users can discover basic profile identity fields. A block hides both profiles from the other person; the blocker can still see the blocked profile in their blocked-people list to undo the block. Only the authenticated owner can insert or update their profile. Email addresses are not included in the profile table.

## Stack versions

Versions pinned from the current npm registry when this phase was created: React 19.3.1, Vite 8.4.6, TypeScript 7.1.2, Tailwind CSS 4.3.5, `@supabase/supabase-js` 2.121.0, and `vite-plugin-pwa` 2.0.0. See the [Vite getting started guide](https://vite.dev/guide/), [Vite PWA guide](https://vite-pwa-org.netlify.app/guide/), and [Supabase React Auth quickstart](https://supabase.com/docs/guides/auth/quickstarts/react).

## Installable mobile app (PWA)

Tropas is an installable Progressive Web App, not a native APK or App Store app. Its offline cache is only the app shell and static assets; sign-in and messaging need an internet connection. Updates apply automatically.

To try the built PWA locally on your computer:

1. Run `npm.cmd run build`.
2. Run `npm.cmd run preview`.
3. Open the local preview URL printed in the terminal (usually `http://localhost:4173`).
4. In a supported desktop browser, use its **Install app** action if shown.

Phone installation needs a deployed HTTPS address. On Android, open that address in Chrome and choose **Install app** or **Add to Home screen**. On iPhone, open it in Safari, tap **Share**, then **Add to Home Screen**. This does not publish to either app store.
