import fs from 'node:fs/promises';
import path from 'node:path';

// The agents BeeDazzle runs, the models each can be asked for (--model) and how long each model may
// think (Claude Code's --effort, Codex's model_reasoning_effort). A model id of '' is the CLI's own
// setting. Shared by the Linux/Windows window (host/shell.mjs) and the companion's extension routes.
export const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const CODEX_EFFORTS = ['low', 'medium', 'high', 'xhigh'];
export const EFFORT_LABELS = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra' };
export const EFFORT_ORDER = Object.keys(EFFORT_LABELS);
export const DEFAULT_EFFORT = 'high';
export const EFFORT_NOTES = { low: 'Quick, light thinking', medium: 'Balanced', high: 'Thinks it through', xhigh: 'For harder changes', max: 'Deepest and slowest', ultra: 'Longest thinking' };
export const AGENTS = {
  claude: { label: 'Claude Code', models: [
    { id: '', label: 'Default', note: 'Your setting', efforts: CLAUDE_EFFORTS },
    { id: 'opus', label: 'Opus 5.5', note: 'Most capable', efforts: CLAUDE_EFFORTS },
    { id: 'sonnet', label: 'Sonnet 5.5', note: 'Balanced', efforts: CLAUDE_EFFORTS },
    { id: 'haiku', label: 'Haiku 5.5', note: 'Fastest', efforts: [] },
  ] },
  codex: { label: 'Codex', models: [{ id: '', label: 'Default', note: 'Your setting', efforts: CODEX_EFFORTS }] },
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
        return { id: m.slug, label: String(m.display_name || m.slug).slice(0, 40), note: String(m.description || '').slice(0, 120), efforts: levels.map(l => l.effort), notes: Object.fromEntries(levels.filter(l => typeof l.description === 'string').map(l => [l.effort, l.description.slice(0, 80)])), ...(EFFORT_LABELS[m.default_reasoning_level] ? { defaultEffort: m.default_reasoning_level } : {}) };
      });
  } catch { return []; }
}

// The level to use: the one picked if this model offers it, otherwise High, or the nearest level below
// it. '' only for a model with no levels (the CLI's own setting).
export function pickEffort(levels = [], wanted = '') {
  if (wanted && levels.includes(wanted)) return wanted;
  if (levels.includes(DEFAULT_EFFORT)) return DEFAULT_EFFORT;
  const rank = l => EFFORT_ORDER.indexOf(l), high = rank(DEFAULT_EFFORT);
  return levels.filter(l => rank(l) < high).sort((a, b) => rank(b) - rank(a))[0] || levels[0] || '';
}

// Every agent's models: the lists above, and for Codex the ones this account can use (after Default)
// when its cache lists any.
export async function modelCatalog(options) {
  const codex = await codexModels(options);
  return { ...Object.fromEntries(Object.entries(AGENTS).map(([n, a]) => [n, a.models])), ...(codex.length ? { codex: [AGENTS.codex.models[0], ...codex] } : {}) };
}
// A model as a picker lists it: each thinking level with its name and a short note.
export const modelChoices = models => models.map(m => ({ id: m.id, label: m.label, note: m.note || '', efforts: m.efforts.map(e => ({ id: e, label: EFFORT_LABELS[e], note: m.notes?.[e] || EFFORT_NOTES[e] || '' })) }));
// The model and level an agent runs with: the saved model while the list still has it (otherwise
// Default), and the saved level through pickEffort, so High unless another one was picked.
export function resolveChoice(models = [], model = '', effort = '') {
  const chosen = models.find(m => m.id === model) || models.find(m => m.id === '') || models[0];
  return { model: chosen?.id || '', effort: pickEffort(chosen?.efforts || [], effort) };
}
