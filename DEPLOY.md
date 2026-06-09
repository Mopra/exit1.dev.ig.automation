# Deploy — exit1.dev IG downtime image renderer

Small Node + Puppeteer service that turns a downtime event into a branded
1080×1350 PNG. Make calls `POST /render` with `{ business, time }`, gets back a
public image URL, and posts the image to Instagram. **This renderer only makes
the image — the Make scenario owns the posting.**

It runs as a **Docker container fronted by Traefik**, the same way
`automation.exit1.dev` and the `live-eu`/`live-us` services already run on the
Frankfurt box. Do **not** install Caddy, nginx, or PM2 — Traefik already
terminates TLS on this box; a second proxy would collide on ports 80/443.

## Scope for the deploy agent

Deploy ONLY this renderer. Do **not** touch the Make scenario. The only handoff
is giving the `RENDER_KEY` value to whoever owns Make (step 6).

## Prerequisites (done off-box, before you start)

- **DNS:** an A record `render.exit1.dev` → the VPS IP must already exist, or
  Traefik can't issue a TLS cert. Create it at the DNS provider — the box can't.
- **Traefik facts:** look at the existing `automation.exit1.dev` service and note
  (a) the external Docker network Traefik watches and (b) the `entrypoints` and
  `tls.certresolver` names it uses. You'll copy these into `docker-compose.yml`.

## Files

- `server.js` — the service (Express + Puppeteer/headless Chrome)
- `template.html` — the card design; fonts load from Google Fonts (needs outbound HTTPS)
- `Dockerfile` — Debian image with Chrome's system libs + bundled Chromium
- `docker-compose.yml` — Traefik-labeled service; **reconcile network + label names with the box**
- `.env.example` — copy to `.env` and fill in

## 1. Put the files on the VPS

Place this repo under `/opt/exit1-ig-renderer/` (git clone / scp / rsync).

```bash
cd /opt/exit1-ig-renderer
```

## 2. Configure `.env`

```bash
cp .env.example .env
```

Edit `.env`:
- `BASE_URL=https://render.exit1.dev`
- `RENDER_KEY` → generate one: `openssl rand -hex 24`. **Save this value** — it
  goes to the Make owner in step 6.
- Leave `PORT=3000` (container-internal; Traefik routes to it).

## 3. Wire Traefik in `docker-compose.yml`

- Set the `networks:` entry to the **external network Traefik watches** (the same
  one the automation service joins).
- In `labels:`, set `entrypoints` and `tls.certresolver` to the **same names** the
  automation service uses. Leave the router/service name (`ig-renderer`) and the
  `Host(\`render.exit1.dev\`)` rule as-is.

## 4. Build + start

```bash
docker compose up -d --build
docker logs -f exit1-ig-renderer    # -> "renderer listening on https://render.exit1.dev"
```

The first build compiles a Debian image and downloads Chrome (~1–2 min).

## 5. Verify

```bash
curl https://render.exit1.dev/health
# -> ok

curl -X POST https://render.exit1.dev/render \
  -H "Content-Type: application/json" \
  -H "X-Render-Key: <the RENDER_KEY value>" \
  -d '{"business":"GitHub","time":"14:32 UTC"}'
# -> {"url":"https://render.exit1.dev/renders/<id>.png", ...}
```

Open the returned `url` — you should see the downtime card rendered with the
brand fonts (not a fallback face).

## 6. Hand off to Make

Give the Make owner two things:
1. the endpoint: `https://render.exit1.dev/render`
2. the `X-Render-Key` value from `.env`.

In the Make scenario, only the `/render` HTTP module changes: point its URL at
the endpoint above and add the `X-Render-Key` header. Everything downstream (the
file download + Instagram upload) is unchanged.

## Operations

- **Update:** `git pull && docker compose up -d --build`
- **Logs:** `docker logs -f exit1-ig-renderer`
- **Restart:** `docker compose restart ig-renderer`
- Rendered PNGs live in the `ig-renderer-renders` volume and auto-delete after
  `MAX_AGE_H` hours (default 24). Restart-safe; survives reboots via `restart: unless-stopped`.

## Notes

- The card pulls the brand fonts (Albert Sans, Inter) from Google Fonts and two
  images from `storage.exit1.dev` **at render time**, so the container needs
  outbound HTTPS. The render waits on `document.fonts.ready` before
  screenshotting. To remove this external dependency, self-host the fonts +
  images in the repo (a later change).
- Chrome runs with `--no-sandbox` inside the container, which runs as the
  unprivileged `node` user.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `curl /health` hangs or Traefik returns 502 | Container not on Traefik's network, or the label `entrypoints`/`certresolver` names don't match the box. |
| TLS / cert error on `render.exit1.dev` | DNS A record missing or not propagated when Traefik tried to issue the cert. |
| `401 {"error":"unauthorized"}` from `/render` | `X-Render-Key` header missing or doesn't match `RENDER_KEY` in `.env`. |
| Render returns 500 / "browser launch failed" | Missing Chrome system libs — rebuild the image (`docker compose up -d --build`); the Dockerfile installs them. |
| Fonts look wrong in the PNG | No outbound HTTPS to fonts.googleapis.com / gstatic.com from the container. |
