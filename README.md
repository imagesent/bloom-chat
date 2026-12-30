# Bloom

Bloom is a mobile-first messaging app for little moments with your people. This project is being built in user-approved phases. The local app provides Supabase email/password authentication and the initial profile table. Its installable PWA foundation has been moved earlier so the mobile-app goal is established before public deployment.

## Progress

- [x] Phase 1 — Setup, authentication, and first signed-in page (local; public deployment pending)
- [ ] Phase 2 — Profiles and friends
- [ ] Phase 3 — One-to-one chat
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
3. Type `npm install` and press **Enter**.
4. In the Supabase dashboard, create a **Free** project. Open **Project Settings → API** (or the **Connect** dialog) and copy the project URL and publishable key. The publishable key is intended for browser apps; never paste a `service_role` or secret key into this project.
5. In VS Code Explorer, copy `.env.example` and rename the copy to `.env.local`.
6. Open `.env.local`. Replace the example values with the values from Supabase:

   ```dotenv
   VITE_SUPABASE_URL=https://your-project-id.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
   ```

7. In the Supabase dashboard, open **SQL Editor → New query**. Open `supabase/migrations/202612300001_initial_profiles.sql` in VS Code, copy all of it, paste it into the SQL Editor, and click **Run**. This creates the profile table, signup trigger, and row-level policies.
8. For local email confirmation, open **Authentication → URL Configuration** in Supabase and add `http://localhost:5173` to **Redirect URLs**. In the email provider settings, keep **Confirm email** enabled.
9. Back in the VS Code terminal, type `npm run dev` and press **Enter**. Open the printed local URL (usually `http://localhost:5173`) in your browser.
10. Create an account with an email address belonging to a member of the Supabase organization while using Supabase's built-in mailer. Confirm the email from your inbox, then sign in. The built-in mailer is limited as described above; configure a free custom SMTP provider before testing with unrelated addresses or inviting people.

To stop the development server, focus its terminal and press **Ctrl+C**.

## Test Phase 1 with two accounts

1. Use two different email addresses that can receive messages. If you have not configured custom SMTP, add both addresses as members of your Supabase organization first; the built-in mailer cannot send to arbitrary addresses.
2. Open Bloom in a normal browser window and create/verify/sign in to Account A.
3. Open a private/incognito window, create/verify/sign in to Account B.
4. Confirm both land on the signed-in welcome page. Sign out from each window and verify each returns to the sign-in form.
5. On one account, use **Forgot password?** and confirm the reset email flow.

Phase 1 intentionally does not yet include profiles UI, messaging, media, or calls.

## Deploy the first page to Cloudflare Pages

1. Create a GitHub repository for this project and push the source code. Do not commit `.env.local`; it is excluded by `.gitignore`.
2. In the Cloudflare dashboard, select **Workers & Pages → Create → Pages → Connect to Git**. Choose the repository and authorize the connection if prompted.
3. Set **Build command** to `npm run build` and **Build output directory** to `dist`.
4. In the Pages project's **Settings → Environment variables**, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for both Production and Preview. These are public client configuration values; server secrets must never use a `VITE_` prefix.
5. Deploy. Copy the `*.pages.dev` site URL, then add it under Supabase **Authentication → URL Configuration → Redirect URLs**. Set the Supabase **Site URL** to your production Pages URL.
6. Test sign-up and password reset on the deployed URL. The Supabase built-in mailer still only sends to authorized team addresses.

Cloudflare currently recommends Workers for some new full-stack projects, but this phase is a static Vite site and uses the Pages static-site deployment flow.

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

Phase 1 profile access is intentionally public for basic profile discovery; only the authenticated owner can insert or update their profile. Later phases will tighten read visibility when friend/block rules are implemented.

## Stack versions

Versions pinned from the current npm registry when this phase was created: React 19.3.1, Vite 8.4.6, TypeScript 7.1.2, Tailwind CSS 4.3.5, `@supabase/supabase-js` 2.121.0, and `vite-plugin-pwa` 2.0.0. See the [Vite getting started guide](https://vite.dev/guide/), [Vite PWA guide](https://vite-pwa-org.netlify.app/guide/), and [Supabase React Auth quickstart](https://supabase.com/docs/guides/auth/quickstarts/react).

## Installable mobile app (PWA)

Bloom is being built as an installable Progressive Web App, not as a native APK or App Store app. The Vite PWA plugin creates a web manifest and service worker during production builds; the Bloom icon assets support Android and iPhone home-screen installation. Its offline cache is only the app shell and static assets: sign-in and future messaging still need an internet connection. New releases update automatically and reload open Bloom tabs; this keeps stale service-worker caches from leaving the app on an old build.

To try the built PWA locally on your computer:

1. Run `npm run build`.
2. Run `npm run preview`.
3. Open the local preview URL printed in the terminal (usually `http://localhost:4173`).
4. In a supported desktop browser, use its **Install app** action if shown.

Phone installation needs a deployed HTTPS address. On Android, open that address in Chrome and choose **Install app** or **Add to Home screen**. On iPhone, open it in Safari, tap **Share**, then **Add to Home Screen**. This does not publish to either app store.

## Deploy the first mobile-ready build to Cloudflare Pages

This project uses the Pages direct-upload route to avoid requiring Git setup. Cloudflare says a direct-upload Pages project cannot later be converted to Git integration; to get automatic Git deployments later, create a separate Pages project.

1. Run `npm run build` in the VS Code terminal. This creates the production site in the `dist` folder using your local `.env.local` values.
2. Sign in to the Cloudflare dashboard and select **Workers & Pages → Create application → Get started → Drag and drop your files**.
3. Enter a project name such as `bloom-chat`.
4. Drag the `dist` folder from the project folder in VS Code into the Cloudflare upload area, then click **Deploy site** or **Save and Deploy**.
5. After Cloudflare gives you a `*.pages.dev` address, add that address to Supabase **Authentication → URL Configuration → Redirect URLs**. Set Supabase **Site URL** to the same production address.
6. Open the HTTPS address on your phone to install Bloom using the steps above.

Cloudflare Pages Free currently allows 500 builds/month and 20,000 files per site. Dashboard drag-and-drop currently has a 1,000-file upload limit; this app's build is far below that. See [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/) and the [official direct-upload guide](https://developers.cloudflare.com/pages/get-started/direct-upload/).
