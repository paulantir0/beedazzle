import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { AGENT_URL } from './connected.mjs';

export async function readCredential(dataDir, id) {
  if (!/^[\w-]{1,80}$/.test(id || '')) throw new Error('Choose a valid BeeDazzle agent connection.');
  const credential = JSON.parse(await fs.readFile(path.join(dataDir, 'connections', id + '.json'), 'utf8'));
  if (credential.url !== AGENT_URL || !/^[a-f0-9]{64}$/.test(credential.token)) throw new Error('Invalid local connection file.');
  return credential;
}
export async function forward(message, credential, fetcher = fetch) {
  const response = await fetcher(AGENT_URL, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${credential.token}` }, body: JSON.stringify(message), signal: AbortSignal.timeout(60000) });
  if (response.status === 202) return null;
  if (!response.ok) throw new Error(response.status === 401 ? 'This agent connection was revoked. Create another in BeeDazzle.' : `BeeDazzle returned HTTP ${response.status}.`);
  return response.json();
}
async function main() {
  const { values } = parseArgs({ options: { connection: { type: 'string' }, 'data-dir': { type: 'string' }, call: { type: 'string' }, arguments: { type: 'string', default: '{}' } } });
  const credential = await readCredential(values['data-dir'] || path.join(os.homedir(), 'Library/Application Support/BeeDazzle'), values.connection);
  const output = value => { if (value) process.stdout.write(JSON.stringify(value) + '\n'); };
  if (values.call) {
    const result = await forward({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: values.call, arguments: JSON.parse(values.arguments) } }, credential);
    output(result); if (result?.error || result?.result?.isError) process.exitCode = 1; return;
  }
  const lines = readline.createInterface({ input: process.stdin });
  lines.on('line', async line => {
    let message;
    try {
      if (line.length > 2_000_000) throw new Error('Request too large.');
      message = JSON.parse(line); output(await forward(message, credential));
    } catch (e) {
      if (!message || message.id !== undefined) output({ jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32603, message: e.message.includes('fetch failed') ? 'Open BeeDazzle on this Mac, then reconnect your agent.' : e.message } });
    }
  });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { process.stderr.write(e.message + '\n'); process.exitCode = 1; });
