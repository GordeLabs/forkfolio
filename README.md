# Forkfolio

**A free developer portfolio you edit like a website builder, not a config file.**

Make a copy, switch on GitHub Pages, then open `/admin` on your new site. You get a dashboard with a live preview, where you change your photo, projects, links and theme and press **Publish**. It saves to your repo and GitHub Pages puts it live. There's no server, no database and no monthly bill.

![The Forkfolio dashboard: editor on the left, live preview on the right](docs/dashboard.png)

## Why Forkfolio

| | Forkfolio | Config-file templates |
|---|---|---|
| Edit your site | Dashboard with live preview, works on your phone | Edit JSON or YAML, push, wait, check |
| Add projects | Pick them from your GitHub repos (pinned ones first) | Type them in by hand |
| Look | 6 themes (including frosted Glass), smooth animations and an accent colour, one tap each | Edit CSS |
| Bio and blurbs | Optional AI writes them from your READMEs and resume | You write them |
| Hosting | Free on GitHub Pages | Free on GitHub Pages |
| Build step | None. Plain HTML, CSS and JS | Usually Node and a build |

## Set up in 5 minutes

1. **Copy the template.** Click **[Use this template](https://github.com/GordeLabs/forkfolio/generate)** and name the new repo `your-username.github.io`. Any other name works too, and then the site lives at `your-username.github.io/repo-name`.
2. **Switch on Pages.** In your new repo, open **Settings → Pages**, set **Source** to *Deploy from a branch*, choose `main` and `/ (root)`, and save.
3. **Open your dashboard** at `https://your-username.github.io/admin/`. It walks you through making a key for your repo (GitHub opens with everything pre-filled), then you're editing.
4. Press **Auto-fill → Fetch** to pull in your profile and best repos, pick a theme, and **Publish**.

Want to look around first? Open the dashboard and pick *Just look around first*. Nothing is saved in that mode.

## What's in the dashboard

- **Profile**: photo (resized in your browser), headline, bio, location, email, "Open to work" badge, resume PDF.
- **Projects**: add, reorder, feature, tag, add a screenshot and a live link.
- **Experience** and **Skills & links**.
- **Look**: Minimal, Midnight, Aurora, Glass, Paper and Terminal themes, accent colour, an animations switch, and which sections show.
- **Effects**: animated backgrounds (3D waves, network, fog, birds, globe, halo and cells from [Vanta.js](https://www.vantajs.com), plus particles, twinkling stars, snow and bubbles from [tsParticles](https://particles.js.org)), 8 [Google Fonts](https://fonts.google.com) pairings, and 6 ways for sections to appear (rise, fade, zoom, slide, flip, blur). Each library loads only when you pick it, from pinned versions on jsDelivr, so a plain site stays tiny.
- **Motion**: the page fades in as you scroll, project cards tilt and glow under the mouse, buttons shine, and the Glass and Aurora themes float over slowly moving colour. Visitors who ask their device to reduce motion get a calm version automatically.
- **Auto-fill**: your GitHub profile and repos with stars, languages and topics (pinned repos first), or a [JSON Resume](https://jsonresume.org) file.
- **AI help (optional)**: writes your bio, suggests headlines and writes one-line project blurbs from each repo's README. It can also read your resume PDF. It uses your own Anthropic API key, sent straight from your browser to Anthropic.
- **Extras**: a contact form (via a free [Formspree](https://formspree.io) form), privacy-friendly visitor stats (via [GoatCounter](https://www.goatcounter.com)), live star counts, a custom domain and search/sharing text.
- **Safety nets**: unsaved edits survive a reload, and the dashboard warns you before overwriting changes made elsewhere. Each publish is one ordinary commit, so you can undo anything from your repo's history.
- **Phone friendly**: switch between Edit and Preview on a small screen.

| Glass | Minimal | Midnight |
|---|---|---|
| ![Glass](docs/theme-glass.png) | ![Minimal](docs/theme-minimal.png) | ![Midnight](docs/theme-midnight.png) |
| **Aurora** | **Paper** | **Terminal** |
| ![Aurora](docs/theme-aurora.png) | ![Paper](docs/theme-paper.png) | ![Terminal](docs/theme-terminal.png) |

| Network on Minimal | Waves on Glass | Stars on Midnight | Birds on Paper |
|---|---|---|---|
| ![Network](docs/effect-net.png) | ![Waves](docs/effect-waves.png) | ![Stars](docs/effect-stars.png) | ![Birds](docs/effect-birds.png) |

## How it works

- Your whole portfolio is one file, [`data/portfolio.json`](data/portfolio.json). The page (`index.html` + `assets/site.js`) reads it and draws the site. You can still edit that file by hand if you like.
- The dashboard (`admin/`) runs entirely in your browser. It talks to the GitHub API with a **fine-grained token** that you create for this one repo, with *Contents: read and write* (and *Pages: read and write*, so it can check your site). It saves your changes, uploaded images and `CNAME` as a single commit.
- Why a token and not a "Sign in with GitHub" button? A sign-in button needs a server to keep a secret, and avoiding a server is what makes this free forever. The token only works on the repo you pick, stays in your browser (choose whether it's remembered), and you can delete it any time in [GitHub settings](https://github.com/settings/personal-access-tokens).
- The live preview is your real site in a frame, fed your unsaved changes. What you see is what gets published.

## Customise

- Edit `assets/site.css` to tweak themes. Each theme is a short block of CSS variables.
- Edit `assets/site.js` to change the layout. There's no build step: save, commit, done.
- Keep the dashboard private-ish: `/admin/` is marked `noindex`, and without your token nobody can save anything.

## Develop

```bash
npx serve .            # or any static server, then open /admin/?demo=1
npm install --no-save playwright@1 vanta@0.5.24 three@0.134.0 @tsparticles/slim@4.6.0
node tests/e2e.mjs     # end-to-end tests in Chromium
```

The tests run the real site and dashboard against a fake GitHub API: connecting, editing with live preview, photo upload, a one-commit publish, turning on Pages, conflict warnings, drafts, GitHub and resume import, AI help, every theme on desktop and phone, scroll animations and the motion switch, every animated background with the real libraries, and HTML-injection checks.

## License

MIT. Use it, fork it, sell sites built with it. A link back to Forkfolio in your footer is appreciated, not required.
