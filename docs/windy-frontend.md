# AER in Windy

Windy hosts the map, timeline, ECMWF 10 m wind and ECMWF WAM primary swell. AER's plugin evaluates the Windy forecast in the browser. Only settings and saved spots sync to AER. The existing AER forecast feed drives server-side Telegram checks, including when Windy is closed.

The AER server also owns account storage, station feeds and cached ECMWF WAM history. Windy accounts open the Account tab and sign in using the same AER email. The email link reveals a one-time code for the plugin. AER's standalone browser can import browser-only spots into the same account before migration.

## Build and verify

Run `npm ci` then `npm run build:windy`. The plugin bundle and manifest are in `dist/windy-plugin`. The bundle defaults to the current AER API origin. Set `AER_BACKEND_URL` at build time for another HTTPS backend. Use the [Windy developer-mode procedure](https://docs.windy-plugins.com/getting-started/debugging.html) for a local bundle.

Enable cross-origin support with `AER_WINDY_ENABLED=true` on the AER server. This allows the configured account, archive and observation routes from `https://www.windy.com`. Check account sign-in, saved spot sync, forecast coverage, Telegram status and history against the deployed backend before switching the frontend.

## Publish and switch over

The [Windy publish workflow](../.github/workflows/publish-windy-plugin.yml) uploads the version in [the plugin config](../src/windy/pluginConfig.ts). Add a Windy Plugins API key as the GitHub Actions secret `WINDY_API_KEY` before running the workflow. Push a `windy-v<version>` tag on the release commit to publish it. The tag must match the plugin version. Install the returned URL in Windy and verify the release with a signed-in user. Windy defaults to a private install. Public discovery requires Windy approval. See the [Windy publishing guide](https://docs.windy-plugins.com/getting-started/publishing-plugin.html).

After the plugin is available to its intended users, set `AER_WINDY_FRONTEND=true` on the AER backend. The home page gives first-time users the private installation link. After they open the plugin from AER, future visits in the same browser go directly to `https://www.windy.com/plugin/aer-surf`. The setup page is always available at `/windy.html?setup`. Update the link in `public/windy.html` when promoting a newer plugin version. Existing email login and Telegram forecast links continue to open their original screens. Set `AER_WINDY_FRONTEND=false` to restore the previous landing page.
