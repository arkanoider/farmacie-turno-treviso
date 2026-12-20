# Bot Telegram – Farmacie di turno

Il bot (cartella `telegram-bot/`) gira su **Cloudflare Workers** (piano gratuito).
L'utente sceglie la provincia (**Treviso** o **Belluno**), poi uno o più comuni, e ogni
**sabato mattina** riceve le farmacie di turno del weekend. Per ogni comune mostra le
**3 farmacie di turno più vicine** (con la distanza in km), così funziona anche nei comuni
senza farmacia di turno. Vicino al confine possono comparire farmacie dell'altra provincia.

## Fonti

| Provincia | Sito | Note |
|-----------|------|------|
| Treviso | [Ordine dei Farmacisti di Treviso](https://ordinefarmacistitreviso.it/per-il-cittadino/elenco-farmacie-e-turni) | posizione e telefono di ogni farmacia |
| Belluno | [Farmacia del Piave – turni](https://turni.farmaciedelpiave.it/) | niente telefono né coordinate: la distanza è calcolata dal comune della farmacia ("circa N km", "nel comune"); i turni durano una settimana, da venerdì sera |

Le farmacie di Belluno finiscono solo in `turni.json` (per il bot), non nel feed RSS.

## Come funziona

```
scraper Rust (runner di casa, sabato mattina)
   └─► docs/data/turni.json  (pushato su main)
            │
Cloudflare Worker  ◄── webhook Telegram (comandi e pulsanti)
   ├─ legge turni.json da raw.githubusercontent.com
   ├─ salva le iscrizioni in Workers KV (binding SUBS)
   └─ cron ogni 10 min, sabato 07–21 UTC: manda il messaggio del weekend
```

- Il cron invia solo quando `turni.json` contiene il weekend corrente: se lo scraper
  è in ritardo, il bot aspetta il giro successivo.
- Ogni giro invia al massimo 40 messaggi (limite del piano gratuito) e si ricorda a chi
  ha già scritto, quindi nessuno riceve il messaggio due volte.
- Chi blocca il bot viene tolto automaticamente dalle iscrizioni.

## Comandi

| Comando   | Cosa fa |
|-----------|---------|
| `/start`  | benvenuto e scelta dei comuni |
| `/comuni` | scegli la provincia e i comuni (per iniziale, oppure scrivi parte del nome) |
| `/turni`  | farmacie di turno di questo weekend, subito |
| `/stop`   | cancella l'iscrizione |

## Installazione (una volta sola)

1. **Crea il bot** con [@BotFather](https://t.me/BotFather): `/newbot`, scegli nome e username.
   Copia il token **solo** nei secret di Cloudflare (punto 4), mai nel codice o in chat.
2. **Secret GitHub** del repo (Settings → Secrets and variables → Actions):
   - `CLOUDFLARE_API_TOKEN` – token con il modello "Edit Cloudflare Workers"
     (puoi riusare quello del bot cinema)
   - `CLOUDFLARE_ACCOUNT_ID`
3. **Primo deploy**: fai il merge su `main` (oppure Actions → *Deploy Telegram bot* → Run workflow).
   Wrangler crea da solo il namespace KV `SUBS`.
4. **Secret del Worker** (Cloudflare → Workers → `farmacie-bot` → Settings → Variables and Secrets,
   tipo *Secret*):
   - `TELEGRAM_TOKEN` – il token di BotFather
   - `WEBHOOK_SECRET` – una stringa casuale a tua scelta (solo lettere, numeri, `_` e `-`)
5. **Collega Telegram** aprendo nel browser:
   `https://farmacie-bot.<tuo-sottodominio>.workers.dev/setup?secret=<WEBHOOK_SECRET>`
   Deve rispondere con `"ok":true` due volte.
6. **Dati**: lancia una volta Actions → *Update RSS feeds* perché esista `docs/data/turni.json`.

## Sviluppo

```bash
cd telegram-bot
npm ci
npm run typecheck && npm test
```
