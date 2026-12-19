// Cloudflare Worker for the "farmacie di turno" Telegram bot.
//
// - Webhook (POST /webhook): commands and buttons to choose comuni.
// - Cron (Saturday morning, see wrangler.toml): sends every subscriber the
//   pharmacies on duty this weekend near their comuni.
// - Subscriptions live in Workers KV (binding SUBS): key "sub:<chat_id>",
//   value and metadata = list of comune ids.
//
// Routes:
//   POST /webhook                 updates from Telegram (checked with WEBHOOK_SECRET)
//   GET  /setup?secret=<secret>   one-time: tells Telegram to use /webhook
//   GET  /                        health check
//
// Configuration (Cloudflare dashboard → Workers → farmacie-bot → Settings → Variables and Secrets):
//   TELEGRAM_TOKEN   secret: the token from @BotFather
//   WEBHOOK_SECRET   secret: any random string (letters, digits, _ and -)
//   DATA_URL         plain variable, set in wrangler.toml

import {
  WELCOME,
  chosenComuni,
  doneScreen,
  letterScreen,
  lettersScreen,
  searchScreen,
  toggle,
  type Screen,
} from "./screens.ts";
import { type TurniData, currentWeekendSaturday, todayInRome, weekendMessages } from "./turni.ts";

export interface Env {
  TELEGRAM_TOKEN: string;
  WEBHOOK_SECRET: string;
  DATA_URL: string;
  SUBS: KVNamespace;
  /** Only for local tests: a fake Telegram server. Default: https://api.telegram.org */
  TELEGRAM_API?: string;
}

interface Update {
  message?: { chat: { id: number }; text?: string };
  callback_query?: {
    id: string;
    data?: string;
    message?: { message_id: number; chat: { id: number } };
  };
}

interface TelegramResult {
  ok: boolean;
  error_code?: number;
  description?: string;
}

/**
 * Messages sent per cron run. The free plan allows 50 outgoing requests per
 * run; the cron runs every 10 minutes on Saturday morning, so ~1300 messages.
 */
const MESSAGES_PER_RUN = 40;

const NO_DATA =
  "😕 I turni di questo weekend non sono ancora disponibili: di solito arrivano il sabato mattina. Riprova più tardi.";

// ---- Telegram ----

async function telegram(env: Env, method: string, body: unknown): Promise<TelegramResult> {
  const res = await fetch(`${env.TELEGRAM_API ?? "https://api.telegram.org"}/bot${env.TELEGRAM_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

function htmlPayload(text: string) {
  return { text, parse_mode: "HTML", link_preview_options: { is_disabled: true } };
}

function screenPayload(screen: Screen) {
  return { ...htmlPayload(screen.text), reply_markup: { inline_keyboard: screen.keyboard } };
}

const send = (env: Env, chat_id: number, screen: Screen) =>
  telegram(env, "sendMessage", { chat_id, ...screenPayload(screen) });

// ---- Subscriptions (KV) ----

const subKey = (chatId: number | string) => `sub:${chatId}`;

async function getSubs(env: Env, chatId: number): Promise<string[]> {
  return ((await env.SUBS.get(subKey(chatId), "json")) as string[] | null) ?? [];
}

async function setSubs(env: Env, chatId: number, ids: string[]): Promise<void> {
  if (ids.length === 0) {
    await env.SUBS.delete(subKey(chatId));
  } else {
    // Also in the metadata, so the cron gets every subscription from list().
    await env.SUBS.put(subKey(chatId), JSON.stringify(ids), { metadata: { c: ids } });
  }
}

// ---- Data ----

async function loadData(env: Env, cacheTtl: number): Promise<TurniData | null> {
  try {
    // Cache only good answers: a cached 404 (file not there yet) would hide
    // fresh data for the whole TTL.
    const res = await fetch(env.DATA_URL, {
      cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": cacheTtl, "300-599": 0 } },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as TurniData;
  } catch (e) {
    console.error("could not load turni data:", e);
    return null;
  }
}

/** Data for the weekend that matters today, or null if not available yet. */
async function currentWeekend(env: Env, cacheTtl: number): Promise<TurniData | null> {
  const data = await loadData(env, cacheTtl);
  if (!data || data.saturday !== currentWeekendSaturday(todayInRome())) return null;
  return data;
}

/** Send this weekend's pharmacies to one chat. */
async function sendTurni(env: Env, chatId: number, ids: string[]): Promise<void> {
  const comuni = chosenComuni(ids);
  if (comuni.length === 0) {
    await send(env, chatId, lettersScreen(ids));
    return;
  }
  const data = await currentWeekend(env, 300);
  if (!data) {
    await telegram(env, "sendMessage", { chat_id: chatId, text: NO_DATA });
    return;
  }
  for (const text of weekendMessages(data, comuni)) {
    await telegram(env, "sendMessage", { chat_id: chatId, ...htmlPayload(text) });
  }
}

// ---- Webhook ----

async function handleMessage(env: Env, chatId: number, text: string): Promise<void> {
  const command = text.trim().split(/[\s@]/)[0].toLowerCase();
  const ids = await getSubs(env, chatId);

  switch (command) {
    case "/start":
      await telegram(env, "sendMessage", { chat_id: chatId, ...htmlPayload(WELCOME) });
      await send(env, chatId, lettersScreen(ids));
      return;
    case "/help":
      await telegram(env, "sendMessage", { chat_id: chatId, ...htmlPayload(WELCOME) });
      return;
    case "/comuni":
      await send(env, chatId, lettersScreen(ids));
      return;
    case "/turni":
      await sendTurni(env, chatId, ids);
      return;
    case "/stop":
      await setSubs(env, chatId, []);
      await telegram(env, "sendMessage", {
        chat_id: chatId,
        text: "Fatto: non riceverai più messaggi. Per ricominciare scrivi /comuni.",
      });
      return;
  }
  if (text.startsWith("/")) {
    await telegram(env, "sendMessage", { chat_id: chatId, ...htmlPayload(WELCOME) });
    return;
  }
  // Any other text: search a comune by name.
  await send(env, chatId, searchScreen(text, ids));
}

async function handleCallback(env: Env, q: NonNullable<Update["callback_query"]>): Promise<void> {
  await telegram(env, "answerCallbackQuery", { callback_query_id: q.id });
  if (!q.message) return;
  const chatId = q.message.chat.id;
  const data = q.data ?? "l";
  let ids = await getSubs(env, chatId);
  let screen: Screen;

  if (data === "now") {
    await sendTurni(env, chatId, ids);
    return;
  } else if (data === "done") {
    screen = doneScreen(ids);
  } else if (data.startsWith("l:")) {
    screen = letterScreen(data.slice(2), ids);
  } else if (data.startsWith("t:")) {
    const [, id, letter = ""] = data.split(":");
    ids = toggle(ids, id);
    await setSubs(env, chatId, ids);
    screen = letter ? letterScreen(letter, ids) : lettersScreen(ids);
  } else {
    screen = lettersScreen(ids);
  }

  const res = await telegram(env, "editMessageText", {
    chat_id: chatId,
    message_id: q.message.message_id,
    ...screenPayload(screen),
  });
  if (!res.ok && !res.description?.includes("message is not modified")) {
    console.error("editMessageText failed:", res.description);
  }
}

async function handleUpdate(update: Update, env: Env): Promise<void> {
  if (update.message?.text) await handleMessage(env, update.message.chat.id, update.message.text);
  else if (update.callback_query) await handleCallback(env, update.callback_query);
}

// ---- Weekly push (cron) ----

/**
 * Send the weekend message to the subscribers who did not get it yet.
 * Runs several times on Saturday morning: it waits for this weekend's data
 * and sends at most MESSAGES_PER_RUN messages per run, remembering who got it
 * in KV ("sent:<saturday>").
 */
export async function weeklyPush(env: Env): Promise<void> {
  const data = await currentWeekend(env, 300);
  if (!data) {
    console.log("weekly push: this weekend's data is not available yet");
    return;
  }
  const sentKey = `sent:${data.saturday}`;
  const sent = new Set(((await env.SUBS.get(sentKey, "json")) as number[] | null) ?? []);
  let budget = MESSAGES_PER_RUN;
  let cursor: string | undefined;
  let done = 0;

  outer: do {
    const page = await env.SUBS.list<{ c: string[] }>({ prefix: "sub:", cursor });
    for (const key of page.keys) {
      const chatId = Number(key.name.slice(4));
      if (sent.has(chatId)) continue;
      const comuni = chosenComuni(key.metadata?.c ?? []);
      if (comuni.length === 0) {
        sent.add(chatId);
        continue;
      }
      const messages = weekendMessages(data, comuni);
      if (messages.length > budget) break outer;
      for (const text of messages) {
        budget--;
        const res = await telegram(env, "sendMessage", { chat_id: chatId, ...htmlPayload(text) });
        if (res.error_code === 403) {
          // The user blocked the bot or deleted the chat: forget them.
          await env.SUBS.delete(key.name);
          break;
        }
        if (res.error_code === 429) {
          console.log("weekly push: Telegram rate limit, continuing in the next run");
          break outer;
        }
        if (!res.ok) console.error(`weekly push: chat ${chatId}: ${res.description}`);
      }
      sent.add(chatId);
      done++;
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  await env.SUBS.put(sentKey, JSON.stringify([...sent]), { expirationTtl: 14 * 24 * 3600 });
  console.log(`weekly push: sent to ${done} chats in this run, ${sent.size} in total`);
}

// ---- Entry points ----

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/webhook") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
        return new Response("unauthorized", { status: 401 });
      }
      try {
        await handleUpdate((await request.json()) as Update, env);
      } catch (e) {
        // Always answer 200, otherwise Telegram keeps re-sending the same update.
        console.error("error handling update:", e);
      }
      return new Response("ok");
    }

    if (url.pathname === "/setup") {
      if (!env.TELEGRAM_TOKEN || !env.WEBHOOK_SECRET) {
        return new Response("Mancano i secret TELEGRAM_TOKEN e/o WEBHOOK_SECRET.", { status: 500 });
      }
      if (url.searchParams.get("secret") !== env.WEBHOOK_SECRET) {
        return new Response("unauthorized", { status: 401 });
      }
      const webhook = await telegram(env, "setWebhook", {
        url: `${url.origin}/webhook`,
        secret_token: env.WEBHOOK_SECRET,
        allowed_updates: ["message", "callback_query"],
      });
      const commands = await telegram(env, "setMyCommands", {
        commands: [
          { command: "comuni", description: "Scegli o cambia i comuni" },
          { command: "turni", description: "Farmacie di turno di questo weekend" },
          { command: "stop", description: "Non ricevere più messaggi" },
        ],
      });
      return Response.json({ setWebhook: webhook, setMyCommands: commands });
    }

    return new Response("Bot farmacie di turno attivo 💊");
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(weeklyPush(env));
  },
} satisfies ExportedHandler<Env>;

