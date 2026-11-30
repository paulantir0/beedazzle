// A stand-in for Claude Code or Codex in the launcher test (test/cloud.test.mjs): it gets the
// launcher's prompt as its argument, reads the page through TamperAgent with the token the launcher
// hands it, and prints a final answer, the way `claude -p` does.
const prompt = process.argv[2] ?? '';
if (!/<request>\n[\s\S]+\n<\/request>/.test(prompt) || !/Don't call wait_for_message or reply/.test(prompt)) {
  console.error('the prompt is missing the message or the instructions');
  process.exit(2);
}
const res = await fetch(process.env.TAMPERAGENT_MCP_URL, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${process.env.TAMPERAGENT_TOKEN}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_page', arguments: { mode: 'text' } } }),
});
const page = (await res.json()).result.content[0].text;
const ask = /<request>\n([\s\S]+)\n<\/request>/.exec(prompt)[1];
console.log(`You asked "${ask}". The page says: ${page.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120)}`);
