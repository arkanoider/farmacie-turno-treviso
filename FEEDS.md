# Hosted RSS feeds

Feeds live in `docs/feeds/` and are served via **GitHub Pages**.

## Available feed

**Weekend duty pharmacies (Saturday + Sunday):**

- `https://arkanoider.github.io/farmacie-turno-treviso/feeds/turni.xml`

Each item has a **category** of `Sabato` or `Domenica`. Titles look like `[Sabato 14/11] SANTAGOSTINO S.A.S.`

### Alternative: raw GitHub URL

- `https://raw.githubusercontent.com/arkanoider/farmacie-turno-treviso/main/docs/feeds/turni.xml`

## Auto-update

The **Update RSS feeds** GitHub Action runs every Saturday at ~06:00 Europe/Rome (`cron: 0 5 * * 6` UTC) and on manual trigger (`workflow_dispatch`). It scrapes the Ordine Farmacisti Treviso site, writes `docs/feeds/turni.xml`, and commits if the content changed.

## Preview

- Local: open `docs/feeds/turni.xml` in Firefox, or `python3 -m http.server 8080` then visit `http://localhost:8080/docs/feeds/turni.xml`
- Online: [W3C Feed Validator](https://validator.w3.org/feed/)
