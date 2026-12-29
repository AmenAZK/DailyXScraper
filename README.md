<img src="assets/icon.svg" width="64" height="64" alt="">

# The Daily Signal — 24/7 X Feed Journalism Bot

An automated X (Twitter) intelligence scraper and digital broadsheet journalism website. It continuously scrapes your X feed 24/7, filters noise, clusters related posts into real journalistic reports, pins the biggest breakthroughs to an **Important** front-page tier, and categorizes the rest (**AI Industry**, **Research & Engineering**, **Startups & Business**, **Tech & Culture**, **Global & Trending**, plus custom sections).

## Quick Start

```bash
npm install
copy .env.example .env
npm run dev
```

Open **http://localhost:5173** (or run `npm run build && npm start` for single-port production at **http://localhost:3847**).

A **Sample Edition** loads immediately on first start so you can inspect the newspaper layout, click into articles, and configure everything from the **Newsroom & Setup** drawer.

---

## Choosing Your 24/7 X Scraping Mode

Switch anytime inside **Newsroom & Setup → X Feed Source** or `.env`:

| Mode | Scrapes Your Personal Feed? | Monthly Cost (24/7) | Setup |
| --- | --- | --- | --- |
| **`apify` (`altimis/scweet` — Default)** | **Yes (Your Following Feed)** via 1-click **Sync Following**, plus public X Lists & optional AI search queries — zero X login risk | **~$4.32/mo** at every 6h × 100 posts = 400 posts/day (fits in Apify's **$5/mo Free Tier**) | Add `APIFY_TOKEN` + click **Sync Following** in Newsroom Setup |
| **`playwright` (Free)** | **Yes** — reads your real logged-in Home (`For You` + `Following`) feed & private Lists | **$0/month** | Click **Open X Login Browser** in Newsroom Setup (or run `npm run login`) once |
| **`both` (Hybrid)** | Yes — combines both sources & deduplicates automatically | Same as Apify tier | Enable both above |

### Apify 24/7 Pricing Breakdown (`altimis/scweet`)
Verified Apify Store pricing: **$0.006 per actor start + $0.0003 per post** ($0.30 / 1,000 posts; minimum 100 items/run):
- **Every 6 hours** (4 runs/day × 100 posts = 400 posts/day): **$0.144/day (~$4.32/month)** — fits inside Apify's $5/mo Free Tier!
- **Every 4 hours** (6 runs/day × 100 posts = 600 posts/day): **$0.216/day (~$6.48/month)**
- **Every 2 hours** (12 runs/day × 100 posts = 1,200 posts/day): **$0.432/day (~$12.96/month)**
- **Every 1 hour** (24 runs/day × 100 posts = 2,400 posts/day): **$0.864/day (~$25.92/month)**

---

## Multi-Provider AI Editorial Desk

Configure one (or switch anytime in **Newsroom & Setup → AI Desk & Categories**):
- **Google Gemini** (`GEMINI_API_KEY`, default `gemini-2.5-flash`)
- **OpenAI or OpenAI-compatible** (`OPENAI_API_KEY` + optional `OPENAI_BASE_URL` for OpenRouter, DeepSeek, Groq, Together, LM Studio)
- **Anthropic Claude** (`ANTHROPIC_API_KEY`, default `claude-sonnet-4-20250514`)
- **Local Ollama** (`OLLAMA_BASE_URL=http://localhost:11434`, e.g. `llama3.1` or `qwen2.5` — $0)
- **Built-in Heuristic Editor** (works automatically with no API key)

---

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Run live API + 24/7 scheduler (`:3847`) and Vite web UI (`:5173`) |
| `npm run build && npm start` | Build and run production broadsheet + 24/7 scheduler on `http://localhost:3847` |
| `npm run login` | Open a visible Chromium window to sign into X once (saved locally in `data/playwright-profile`) |
| `npm run scrape` | Execute one immediate scrape + AI journalism edition publish from CLI |
| `npm run export` | Export standalone static journalism site into `dist-static/` (ready for Vercel / GitHub Pages) |
| `npm run typecheck` | Type-check client and server TypeScript |
