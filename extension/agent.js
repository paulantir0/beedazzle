// The Claude side of BeeDazzle: prompt, tools and the tool-use loop for one chat turn.
// Kept free of chrome.* calls so it can be tested in Node; the side panel supplies the client
// and the tool implementations.

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
];
export const DEFAULT_MODEL = 'claude-opus-5-5';

// How to write good mods. Shared by the API chat (below) and the MCP bridge's instructions.
export const MOD_GUIDE = `Writing mods:
- Prefer CSS for visual changes such as hiding, colors and layout, with !important, since site styles usually win otherwise.
- JavaScript runs in an isolated world: full DOM access, but not the page's own JS variables. It runs at document_idle on each page load, and again on the current page every time you revise it, so make it safe to run twice: register anything that needs undoing (observers, intervals, event listeners, elements you add) with onCleanup(fn), which runs before a revised version runs. Top-level await works.
- Many sites render content after load and navigate without a page load (YouTube, X, Reddit, Gmail). Use a MutationObserver, disconnected through onCleanup, so the change keeps applying.
- Keep matches as narrow as the request allows, as Chrome match patterns such as https://www.youtube.com/*. Use broader patterns only when the user asks for the change everywhere.
- Prefer stable selectors (ids, aria-label, data-testid, roles, semantic tags) over chains of generated class names.
- Give every mod a short name and a one-sentence description of what it changes; the user sees both in the extension and on their dashboard.
- Don't send page content or user data anywhere, don't load remote scripts, and don't read or change password or payment fields.`;

export const SYSTEM_PROMPT = `You are BeeDazzle, built into the user's Chrome browser. The user is looking at a web page and asks you to change it: hide things, restyle it, add small features, clean up clutter. You make changes by saving mods: small CSS and/or JavaScript that runs on matching pages every time the user visits them, until they remove it.

How it works:
- Each user message comes with the current page's URL and title, an outline of its DOM when the page is new to this chat, and the mods already saved for this page (with their code).
- query_page returns the real HTML of elements matching a CSS selector. Use it to check selectors before relying on them: the outline leaves out most attributes and shortens text.
- save_mod saves a mod and runs it on the current tab right away, then reports whether it threw. Pass the id of an existing mod to revise it rather than adding a near-duplicate.
- delete_mod removes a mod and reloads the page.

${MOD_GUIDE}

After saving, tell the user in a sentence or two what changed and that it will stay on this site. If a request can't be done with a page mod, say so plainly.`;

export const TOOLS = [
  {
    name: 'query_page',
    description: 'Return the outerHTML of elements in the current tab matching a CSS selector (each cut at 3000 characters), plus how many matched.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'A CSS selector, as for document.querySelectorAll.' },
        limit: { type: 'integer', description: 'How many matches to return, 1-20. Default 5.' },
      },
      required: ['selector'],
      additionalProperties: false,
    },
  },
  {
    name: 'save_mod',
    description: 'Create or revise a mod, save it for every page matching `matches`, and run it on the current tab now. Returns whether it ran and any error it threw.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Id of an existing mod to revise. Leave out to create a new mod.' },
        name: { type: 'string', description: 'Short name the user sees, e.g. "Hide Shorts".' },
        description: { type: 'string', description: 'One sentence on what it changes, shown on the user\'s dashboard, e.g. "Hides the Shorts shelf and the Shorts tab."' },
        matches: { type: 'array', items: { type: 'string' }, description: 'Chrome match patterns, e.g. ["https://www.youtube.com/*"].' },
        css: { type: 'string', description: 'CSS to inject. Leave out if not needed.' },
        js: { type: 'string', description: 'JavaScript to run (body of an async function, with onCleanup(fn) available). Leave out if not needed.' },
      },
      required: ['name', 'matches'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_mod',
    description: 'Delete a saved mod and reload the current tab so the page returns to normal.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
];

// With eager input streaming the API doesn't validate tool inputs, so check them here.
export function validateToolInput(name, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'input must be an object';
  const optionalString = (k) => input[k] == null || typeof input[k] === 'string';
  switch (name) {
    case 'query_page':
      if (typeof input.selector !== 'string' || !input.selector.trim()) return '"selector" must be a non-empty string';
      if (input.limit != null && !(Number.isInteger(input.limit) && input.limit >= 1 && input.limit <= 20)) return '"limit" must be an integer from 1 to 20';
      return null;
    case 'save_mod':
      if (typeof input.name !== 'string' || !input.name.trim()) return '"name" must be a non-empty string';
      if (!Array.isArray(input.matches) || !input.matches.length || !input.matches.every((m) => typeof m === 'string' && m.trim())) {
        return '"matches" must be a non-empty array of match patterns';
      }
      if (!optionalString('id') || !optionalString('css') || !optionalString('js') || !optionalString('description')) return '"id", "description", "css" and "js" must be strings when given';
      if (!input.css?.trim() && !input.js?.trim()) return 'give "css", "js", or both';
      return null;
    case 'delete_mod':
      if (typeof input.id !== 'string' || !input.id) return '"id" must be a non-empty string';
      return null;
    default:
      return `unknown tool "${name}"`;
  }
}

function requestParams(model, messages, fallbacks = true) {
  const params = {
    model,
    max_tokens: 32000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    cache_control: { type: 'ephemeral' },
    system: SYSTEM_PROMPT,
    tools: TOOLS,
    messages,
  };
  // If a safety classifier declines, the API retries on a fallback model in the same call.
  // Claude Haiku 5.5 has no server-side fallback, and neither has Amazon Bedrock, which runs
  // BeeDazzle's own AI (its callers pass `fallbacks: false`).
  if (fallbacks && model !== 'claude-haiku-5-5') {
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }
  return params;
}

// Runs one user turn to completion. `messages` must already end with the new user message;
// assistant turns and tool results are appended to it in place.
//   execTool(name, input) -> Promise<{ content: string, isError?: boolean }>
//   onEvent({ type: 'text', delta } | { type: 'tool', name, input } | { type: 'tool_result', name, content, isError } | { type: 'notice', text } | { type: 'usage', tokens })
export async function runTurn({ Anthropic, client, model, messages, execTool, onEvent, signal, maxSteps = 15, fallbacks = true }) {
  let jsonRetries = 0;
  for (let step = 0; step < maxSteps; step++) {
    const stream = client.beta.messages.stream(requestParams(model, messages, fallbacks), { signal });
    stream.on('text', (delta) => onEvent({ type: 'text', delta }));

    let message;
    try {
      message = await stream.finalMessage();
      jsonRetries = 0;
      const u = message.usage;
      if (u) onEvent({ type: 'usage', tokens: (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) });
    } catch (err) {
      // Only a tool input the SDK couldn't parse at all is retried; API errors go to the caller.
      if (err instanceof Anthropic.APIError || signal?.aborted || jsonRetries++ >= 2) throw err;
      continue;
    }

    for (const block of message.content) {
      if (block.type === 'fallback') onEvent({ type: 'notice', text: `${block.from?.model} declined, ${block.to?.model} answered instead.` });
    }
    if (message.stop_reason === 'refusal') {
      onEvent({ type: 'notice', text: 'Claude declined this request.' });
      return;
    }
    if (message.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: message.content });
      continue;
    }
    const toolUses = message.content.filter((b) => b.type === 'tool_use');
    if (message.stop_reason === 'max_tokens' && toolUses.length) {
      throw new Error('Claude ran out of room while writing a change. Try asking for something smaller.');
    }
    messages.push({ role: 'assistant', content: message.content });
    if (!toolUses.length) return;

    const results = [];
    for (const use of toolUses) {
      const problem = validateToolInput(use.name, use.input);
      if (problem) {
        results.push({ type: 'tool_result', tool_use_id: use.id, is_error: true, content: JSON.stringify({ INVALID_JSON: JSON.stringify(use.input), problem }) });
        continue;
      }
      onEvent({ type: 'tool', name: use.name, input: use.input });
      let outcome;
      try {
        outcome = await execTool(use.name, use.input);
      } catch (e) {
        outcome = { content: `Tool failed: ${e?.message || e}`, isError: true };
      }
      onEvent({ type: 'tool_result', name: use.name, content: outcome.content, isError: !!outcome.isError });
      results.push({ type: 'tool_result', tool_use_id: use.id, content: outcome.content, ...(outcome.isError ? { is_error: true } : {}) });
    }
    messages.push({ role: 'user', content: results });
  }
  onEvent({ type: 'notice', text: 'Stopped after too many steps. Ask again to continue.' });
}
