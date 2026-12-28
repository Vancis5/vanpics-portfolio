# vanpics-portfolio

my photography & motion portfolio. minimal, typographic, smooth.

[**live site: vanpics.pages.dev**](https://vanpics.pages.dev)

![vanpics homepage](docs/hero.png)

## why this exists

google photos felt too impersonal for the pictures i actually care about. so i built a place where every photo gets a caption that works like a scrapbook page: sometimes a full diary entry about how and why i took it, sometimes just a vague one-liner. the site is built around that, not just around showing images.

## what it does

- **masonry grid gallery** with category filtering
- **custom lightbox** with thumbnail hand-off and filmstrip nav
- **pre-calculated aspect ratios** so nothing jumps around on load
- **swipe gestures** on mobile
- **blurred glass backgrounds** in the lightbox, generated from the photo's own thumbnail

### demo

![caption example](docs/caption.png)

## stack

- typescript, html and css (no framework)
- [vite](https://vitejs.dev/) for the dev server and static production build
- node + [sharp](https://sharp.pixelplumbing.com/) for image processing
- hosted on cloudflare pages
- darkroom cms: a cloudflare worker (`cms-worker/`) with d1 for the data and r2 for the media
- fonts: cormorant garamond & dm mono

dev: `npm install && npm run dev`

### darkroom cms

my admin side. i log in at `/login`, then upload, edit, replace, sort and delete photos and videos from `/admin`. the worker keeps the metadata in d1, the files in r2, and counts views with a durable object.

### cms worker local dev

copy `cms-worker/.dev.vars.example` to `cms-worker/.dev.vars` and set both `ADMIN_SECRET` and `JWT_SECRET` (no fallback between them; worker returns `503` if `JWT_SECRET` is missing). then run:

```sh
cd cms-worker
npx wrangler dev
```

in production, set both secrets with wrangler before deploying:

```sh
cd cms-worker
npx wrangler secret put ADMIN_SECRET
npx wrangler secret put JWT_SECRET
```

## license

code: MIT. see [LICENSE](LICENSE).

photos, videos, captions and branding: © francis evan lorzano. all rights reserved, except the ones credited below. don't use them without asking.

### photos i didn't take

these aren't mine, so they're not covered by my copyright. they belong to whoever took them:

- "collateral": taken by [JohnB](https://www.facebook.com/share/p/1aePoJX4dk/)
- "leaving": taken by a friend
- "april": taken by her friend
- "pink sky": taken by a discord friend
