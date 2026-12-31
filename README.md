# Tropas

Tropas is a simple messaging app for your crew. It has Supabase email/password sign-in, profiles, friend requests, and one-to-one text chat.

## Progress

- [x] Phase 1 — Setup, authentication, PWA shell, and first deployment
- [ ] Phase 2 — Profiles, username search, friend requests, unfriend, and blocking (migration must be applied)
- [ ] Phase 3 — One-to-one real-time text chat (migration must be applied)
- [ ] Phase 4 — Reactions, replies, and media
- [ ] Phase 5 — Group chats
- [ ] Phase 6 — Voice and video calls
- [ ] Phase 7 — Notifications (PWA foundation moved forward; push notifications remain here)
- [ ] Phase 8 — Design polish, security review, and final testing

## Free services and current limits

The app is designed around the free tiers. As checked against the providers' official documentation on December 30, 2026:

- Supabase Free includes 50,000 monthly active users, 500 MB database, 1 GB file storage, and 5 GB egress. Free projects may pause after one week of inactivity; keep a reminder to open the project or use the dashboard's resume flow. Current limits can change: [Supabase pricing](https://supabase.com/pricing).
- Supabase's built-in Auth mailer is for testing only: it can send only to team-authorized email addresses and is currently limited to 2 emails/hour. A custom SMTP server can use the Free plan, but your email provider may have separate limits or require a verified sender/domain: [Supabase SMTP guide](https://supabase.com/docs/guides/auth/auth-smtp).
- Cloudflare Pages Free currently allows 500 builds/month and 20,000 files per site: [Pages limits](https://developers.cloudflare.com/pages/platform/limits/).
- Cloudflare TURN is free only when used with Cloudflare Realtime SFU. Standalone TURN is currently $0.05 per real-time GB outbound, so calls will need a genuinely free relay option or an explicitly approved free-tier architecture before being enabled: [Cloudflare TURN pricing and limits](https://developers.cloudflare.com/realtime/turn/).
- Supabase Free projects and Cloudflare Pages can be used without a paid subscription. Do not select paid add-ons or plans when setting up accounts.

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

## Enable profiles, friends, and text chats

The chat screens are in the app, but Supabase needs the second migration before friend search or messaging can work:

1. In Supabase, open **SQL Editor → New query**.
2. In VS Code, open `supabase/migrations/202612300002_friends_and_direct_chat.sql`, press **Ctrl+A**, then **Ctrl+C**.
3. Paste the SQL into the Supabase editor and click **Run**. It creates the friends, blocks, direct-conversation, and message tables; hides profiles from blocked users; adds row-level policies and server-side friend/chat checks; and enables message limits and Realtime.
4. Reload Tropas. On first sign-in, choose a unique username; that username is the name people see. Email addresses are not shown in people search.

The database limits friend requests to 20 per hour and messages to 30 per minute, with a 4,000-character message cap. A blocked or non-friend account cannot start or continue a direct chat.

## Test Phase 2 and 3 with two accounts

1. Use two different email addresses that can receive messages. If you have not configured custom SMTP, add both addresses as members of your Supabase organization first; the built-in mailer cannot send to arbitrary addresses.
2. Open Tropas in a normal browser window and create/verify/sign in to Account A. Set a username in the profile setup screen.
3. Open a private/incognito window, create/verify/sign in to Account B. Set a different username.
4. In Account A, open **People**, search for Account B's username, and send a friend request.
5. In Account B, open **People** and accept the request.
6. In Account A, open **People** and select **Message** next to Account B. Send a text; it should appear in Account B in real time.
7. Test a sign-out and sign-in on both accounts.

These phases provide username profiles, friend-request send/cancel/accept/decline, unfriend/block/unblock, and one-to-one text messaging. QR/invite links, reports, groups, message editing/reactions, media, calls, and push notifications are not implemented yet.

The profile forms only ask for a username; it is the name shown in chats and people search. To keep existing Supabase projects compatible, saving the username also mirrors it into the legacy `display_name` database column. No schema migration is needed for this UI change.

## Meme image credit

The Doge visual is a real photo titled **“LEGO 'Doge' meme (Free to use)”** by [Ochre Jelly](https://www.flickr.com/photos/14691188@N02/21527966829). Openverse lists it with the [Public Domain Mark 1.0](https://creativecommons.org/publicdomain/mark/1.0/); the app links to the source and shows the creator credit. The image is stored locally at `public/lego-doge-meme.jpg`; it is not AI-generated.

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
