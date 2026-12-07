import fs from 'node:fs/promises';
import path from 'node:path';

// The agents BeeDazzle runs, the models each can be asked for (--model) and how long each model may
// think (Claude Code's --effort, Codex's model_reasoning_effort). Shared by the Linux/Windows window
// (host/shell.mjs) and the companion's extension routes. There is no "the CLI's own setting" entry:
// each agent starts on its best model (preferredModel), and Codex's list is the account's own.
export const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const CODEX_EFFORTS = ['low', 'medium', 'high', 'xhigh'];
export const EFFORT_LABELS = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra' };
export const EFFORT_ORDER = Object.keys(EFFORT_LABELS);
export const DEFAULT_EFFORT = 'high';
export const AGENTS = {
  claude: { label: 'Claude Code', models: [
    { id: 'opus', label: 'Opus 5.5', efforts: CLAUDE_EFFORTS },
    { id: 'sonnet', label: 'Sonnet 5.5', efforts: CLAUDE_EFFORTS },
    { id: 'haiku', label: 'Haiku 5.5', efforts: [] },
  ] },
  // Until Codex has written its model list (models_cache.json), it runs on its own model.
  codex: { label: 'Codex', models: [{ id: '', label: 'Codex', efforts: CODEX_EFFORTS }] },
};
export const MODEL = /^[a-zA-Z0-9][a-zA-Z0-9._:\-\[\]]{0,80}$/;
// Codex keeps the models this account can use, and each one's thinking levels, in models_cache.json.
export async function codexModels({ env = process.env, home = env.HOME || env.USERPROFILE || '', readFile = fs.readFile } = {}) {
  const dir = env.CODEX_HOME && path.isAbsolute(env.CODEX_HOME) ? env.CODEX_HOME : home && path.isAbsolute(home) ? path.join(home, '.codex') : null;
  if (!dir) return [];
  try {
    const data = JSON.parse(await readFile(path.join(dir, 'models_cache.json'), 'utf8'));
    return (Array.isArray(data?.models) ? data.models : [])
      .filter(m => m && m.visibility === 'list' && typeof m.slug === 'string' && MODEL.test(m.slug))
      .sort((a, b) => (Number(a.priority) || 99) - (Number(b.priority) || 99))
      .slice(0, 12)
      .map(m => {
        const levels = (Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : []).map(l => typeof l === 'string' ? { effort: l } : l).filter(l => EFFORT_LABELS[l?.effort]);
        return { id: m.slug, label: String(m.display_name || m.slug).slice(0, 40), efforts: levels.map(l => l.effort), ...(EFFORT_LABELS[m.default_reasoning_level] ? { defaultEffort: m.default_reasoning_level } : {}) };
      });
  } catch { return []; }
}

// The level to use: the one picked if this model offers it, otherwise High, or the nearest level below
// it. '' only for a model with no levels (Haiku: the CLI decides).
export function pickEffort(levels = [], wanted = '') {
  if (wanted && levels.includes(wanted)) return wanted;
  if (levels.includes(DEFAULT_EFFORT)) return DEFAULT_EFFORT;
  const rank = l => EFFORT_ORDER.indexOf(l), high = rank(DEFAULT_EFFORT);
  return levels.filter(l => rank(l) < high).sort((a, b) => rank(b) - rank(a))[0] || levels[0] || '';
}

// The model an agent starts on. Claude Code: Opus, or Sonnet on plans without Opus (Pro, Free), as
// `claude auth status` reports the plan. Codex: its newest Astra, else its newest Sol (the list is
// newest first), else the first it lists.
const SOLO = name => new RegExp(`(^|[^a-z])${name}([^a-z]|$)`, 'i');
export function preferredModel(name, models = [], plan = '') {
  const has = id => models.some(m => m.id === id);
  if (name === 'claude') { const id = ['pro', 'free'].includes(plan) ? 'sonnet' : 'opus'; return has(id) ? id : models[0]?.id ?? ''; }
  return (models.find(m => SOLO('astra').test(m.label)) || models.find(m => SOLO('sol').test(m.label)) || models[0])?.id ?? '';
}
// Every agent's models (Codex's own list when its cache has one), the preferred one marked `default`.
// `plans`: { claude: 'max' } and so on, from detectAgents.
export async function modelCatalog({ plans = {}, ...options } = {}) {
  const codex = await codexModels(options);
  const lists = { ...Object.fromEntries(Object.entries(AGENTS).map(([n, a]) => [n, a.models])), ...(codex.length ? { codex } : {}) };
  return Object.fromEntries(Object.entries(lists).map(([n, models]) => {
    const preferred = preferredModel(n, models, plans[n]);
    return [n, models.map(m => m.id === preferred ? { ...m, default: true } : m)];
  }));
}
// A model as a picker lists it: its name and each thinking level by name.
export const modelChoices = models => models.map(m => ({ id: m.id, label: m.label, efforts: m.efforts.map(e => ({ id: e, label: EFFORT_LABELS[e] })) }));
// The model and level an agent runs with: the saved model while the list still has it (otherwise the
// preferred one), and the saved level through pickEffort, so High unless another one was picked.
export function resolveChoice(models = [], model = '', effort = '') {
  const chosen = models.find(m => m.id === model) || models.find(m => m.default) || models[0];
  return { model: chosen?.id || '', effort: pickEffort(chosen?.efforts || [], effort) };
}
