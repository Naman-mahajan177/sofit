# Cirrus on the web

The big-screen version of the phone app in this repository. Scores, syncing and the coach are the phone app's own files in `../src`; `vite.config.ts` swaps only the three that touch the phone (database, secure storage, sign-in).

- `src/` is the site. `?sample` opens it with made-up data, `?hour=18.5` shows the sky at another time.
- `api/` runs on Vercel. It holds the Google sign-in in an encrypted cookie and passes on read-only Google Health requests. Nothing else is stored on the server.

## Settings on Vercel

Root directory `web`, with files outside it included in the build.

| Name | Value |
| --- | --- |
| `GOOGLE_CLIENT_ID` | A "Web application" client in the same Google Cloud project as the phone app |
| `GOOGLE_CLIENT_SECRET` | That client's secret. Changing it signs everyone out |
| `ALLOWED_EMAIL` | The Google accounts allowed in, separated by commas. Empty lets nobody in |

The client's redirect address is `https://<your domain>/api/callback`.

`npm run dev` for the site, `npm test` for the sign-in rules.
