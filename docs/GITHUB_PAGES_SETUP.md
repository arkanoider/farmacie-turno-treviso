# GitHub Pages Setup Guide

How to enable GitHub Pages for the pharmacy duty RSS feed.

## Quick Setup

1. **Push the repo** to GitHub (`main` branch).

2. **Enable GitHub Pages**:
   - Repository → **Settings** → **Pages**
   - Under **Source**, select **Deploy from a branch**
   - Branch: **main**, folder: **/docs**
   - Click **Save**

3. Wait 1–2 minutes for the first deploy.

4. Feed URL:
   - `https://arkanoider.github.io/farmacie-turno-treviso/feeds/turni.xml`

## How it works

- Pages serves files from `docs/`
- The Actions workflow regenerates `docs/feeds/turni.xml` every Saturday and commits it
- Pages rebuilds automatically after the commit

## Troubleshooting

- **404**: confirm Pages source is `/docs` and `docs/feeds/turni.xml` exists on `main`
- **Stale feed**: check the **Actions** tab for the last **Update RSS feeds** run
- First deploy can take a few minutes after enabling Pages
