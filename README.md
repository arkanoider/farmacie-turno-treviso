# farmacie-turno-treviso

Rust scraper that turns Treviso province pharmacy duty schedules into a subscribable RSS feed — refreshed every Saturday via GitHub Actions.

## Why

Knowing which pharmacies are on duty over the weekend should not require opening a website every Saturday morning. This project scrapes the Ordine dei Farmacisti di Treviso turni page and publishes a clean RSS feed you can open from any feed reader.

## What it does

- Scrapes pharmacies on duty for **Saturday** and **Sunday**
- Generates a single RSS feed with name, comune, address, phone, duty hours, and maps link
- Auto-updates every Saturday at 06:00 Europe/Rome (approx.) via GitHub Actions
- Serves the feed through GitHub Pages

Source: [Elenco farmacie e turni](https://ordinefarmacistitreviso.it/per-il-cittadino/elenco-farmacie-e-turni#turni)

## Build & run

```bash
cargo build --release
cargo run --release
```

Optional: force a Saturday date (`DD-MM-YYYY`); Sunday is computed as the next day:

```bash
TURNO_DATE=14-11-2026 cargo run --release
# or
cargo run --release -- --turno-date 14-11-2026
```

Feed output: `docs/feeds/turni.xml` (plus `docs/data/turni.json` for the Telegram bot)

## Telegram bot

A Telegram bot (Cloudflare Worker, in `telegram-bot/`) lets users pick a province (Treviso or Belluno) and one or more comuni, and sends them the pharmacies on duty every Saturday morning, with the 3 nearest ones for each comune. Belluno data comes from [turni.farmaciedelpiave.it](https://turni.farmaciedelpiave.it/) and is only in the JSON, not in the RSS feed. The scraper also writes `docs/data/turni.json` for it. Setup (in Italian): [docs/TELEGRAM_BOT.md](docs/TELEGRAM_BOT.md).

## Tech stack

- Rust, reqwest, scraper, rss, chrono, tokio
- GitHub Actions + GitHub Pages

See [FEEDS.md](FEEDS.md) for the public feed URL and [docs/GITHUB_PAGES_SETUP.md](docs/GITHUB_PAGES_SETUP.md) to enable Pages.

## License

Open source. Fork and adapt for other provinces if useful.
