# Local AI VRAM & Quantization Calculator

A zero-build static website that estimates GPU VRAM for:

- **Local LLMs** (GGUF / FP8 / EXL2): Qwen, DeepSeek, Llama, Gemma, Mistral, …
- **ComfyUI image & video generation**: Flux, SDXL, SD3.5, Wan, HunyuanVideo, …

Pure HTML + Tailwind CSS (CDN) + vanilla JavaScript. No build step.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Calculator page, SEO copy, FAQ + JSON-LD structured data |
| `app.js` | All interaction and calculation logic |
| `data.json` | **All data**: GPUs, models, quantization params, affiliate links, presets, `last_updated` |
| `validate_data.py` | Validates `data.json` structure and value ranges |
| `privacy.html` / `about.html` | AdSense-ready policy/about pages |
| `sitemap.xml` / `robots.txt` | Search-engine basics (replace `example.com` with your domain) |

## Updating data (no code changes)

Edit `data.json` only — add a GPU/model, change affiliate links, bump
`last_updated` — then validate and redeploy:

```bash
python3 validate_data.py
```

## Run locally

`fetch('./data.json')` requires HTTP (browsers block it on `file://`):

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy to Cloudflare Pages

1. Push this repository to GitHub.
2. Cloudflare dashboard → Workers & Pages → Create → Pages → Connect to Git.
3. Framework preset: **None**. Build command: *(empty)*. Output directory: `/` (repository root).
4. Deploy. Every push to the production branch redeploys automatically.

## Before launch checklist

- [ ] Replace `https://example.com` with your domain in `index.html` (canonical/OG),
      `about.html`, `privacy.html`, `sitemap.xml`, `robots.txt`, and `data.json` (`site.base_url`).
- [ ] Replace affiliate placeholder URLs in `data.json` (`affiliate_links`).
- [ ] Replace `contact@example.com` in `about.html` / `privacy.html`.
- [ ] Paste ad code into the `AD_SLOT_TOP` / `AD_SLOT_BOTTOM` containers in
      `index.html` and remove their `hidden` class when AdSense is approved.
- [ ] Run `python3 validate_data.py`.
