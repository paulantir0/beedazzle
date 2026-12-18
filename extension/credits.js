// BeeDazzle's AI credits for the panels: the signed-in account's balance from BeeDazzle's server
// (GET /v1/ai/balance: free credits left, the keys added on the dashboard, the models), kept in session
// storage so every panel shows it at once, and said in a few words ("$7.42 left"). The background
// fetches it again after each request to BeeDazzle's AI; the panels when it is a minute old.
import { API_SETTING_KEYS, apiSettings, beedazzleModels } from './providers.js';

const KEY = 'aiBalance'; // session storage: { for, at, balance }, balance null when the server had none
const FRESH = 60000;
let loading = null;

// Whose balance it is (the server and the end of the sign-in), so another sign-in never shows this one's.
const whose = (s) => `${s.api} ${s.token.slice(-6)}`;

/** The signed-in account's balance, fetched again when it is a minute old or `force` is set. Null when there is none. */
export async function loadBalance({ force = false } = {}) {
  const s = apiSettings(await chrome.storage.local.get(API_SETTING_KEYS));
  if (!s.token) return null;
  const { [KEY]: kept } = await chrome.storage.session.get(KEY);
  const mine = kept?.for === whose(s) ? kept : null;
  if (!force && mine && Date.now() - mine.at < FRESH) return mine.balance;
  if (force || !loading) loading = fetchBalance(s, mine).finally(() => (loading = null));
  return loading;
}

async function fetchBalance(s, kept) {
  let balance = kept?.balance ?? null;
  try {
    const res = await fetch(`${s.api}/v1/ai/balance`, { headers: { authorization: `Bearer ${s.token}` } });
    // An older server has no such route, and a refused sign-in has no balance.
    balance = res.ok ? await res.json() : null;
  } catch {
    // Offline: the last one known stands until the next look.
  }
  await chrome.storage.session.set({ [KEY]: { for: whose(s), at: Date.now(), balance } });
  return balance;
}

const dollars = (usd) => `$${Number.isInteger(usd) ? usd : usd.toFixed(2)}`;
const modelIn = (balance, model) => beedazzleModels(balance).find((m) => m.id === model);
const keyName = (m) => (m.provider === 'openai' ? 'OpenAI' : 'Anthropic');
// Dollars left, rounded down to the cent: never more than there is.
const centsLeft = (c) => Math.floor(Math.max(0, c.left_usd || 0) * 100 + 1e-6) / 100;

/** Whether this model runs on free credits that are gone (used up, or all given out before this account had any). */
export function outOfCredits(balance, model) {
  const c = balance?.credits;
  if (!c || modelIn(balance, model)?.via === 'own_key') return false;
  return c.granted ? !(c.left_usd > 0) : !(c.spots_left > 0);
}

/**
 * The credits in a few words, for the model in use: "$7.42 left" (rounded down to the cent), "Less than
 * 1¢ left", "Free credits used up", or "Using your Anthropic key" when the model runs on a key the person
 * added on their dashboard. Empty while the balance isn't known.
 */
export function creditsText(balance, model) {
  if (!balance) return '';
  const m = modelIn(balance, model);
  if (m?.via === 'own_key') return `Using your ${keyName(m)} key`;
  if (balance.available === false) return 'Not available right now';
  const c = balance.credits || {};
  if (!c.granted) return c.spots_left > 0 ? (c.grant_usd ? `${dollars(c.grant_usd)} in free credits` : 'Free credits to start') : 'No free credits left';
  const left = centsLeft(c);
  if (left >= 0.01) return `${dollars(left)} left`;
  return c.left_usd > 0 ? 'Less than 1¢ left' : 'Free credits used up';
}

/** The same in a sentence, for Advanced settings. */
export function creditsSentence(balance, model) {
  if (!balance) return '';
  const m = modelIn(balance, model);
  if (m?.via === 'own_key') return `This model runs on your ${keyName(m)} key, not on your credits.`;
  if (balance.available === false) return 'BeeDazzle’s AI isn’t available right now.';
  const c = balance.credits || {};
  if (!c.granted) {
    if (!(c.spots_left > 0)) return 'BeeDazzle’s free credits have all been given out.';
    return c.grant_usd ? `Your first request comes with ${dollars(c.grant_usd)} of free credits, while they last.` : 'Your first request comes with free credits, while they last.';
  }
  const left = centsLeft(c);
  if (left >= 0.01) return `${dollars(left)} of your ${c.grant_usd ? `${dollars(c.grant_usd)} ` : ''}free credits left.`;
  return c.left_usd > 0 ? 'Less than 1¢ of your free credits left.' : 'Your free BeeDazzle credits are used up.';
}
