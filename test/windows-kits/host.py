"""Test-only Frida host for the kit tests: builds scripts the way the engine does (ctx, the kits'
prelude, the agent's code; start/cleanup/dispose exports) and speaks JSON lines on stdin/stdout.
  {"op": "attach", "pid": 123}                → {"pid", "arch"}
  {"op": "run", "id": "x", "code": "..."}     → the code's result (replaces script "x")
  {"op": "remove", "id": "x"}                 → runs its cleanup and unloads it
  {"op": "reset"}                             → removes every script, newest first
argv: a JSON file {arch: prelude path}."""
import json
import sys

import frida

preludes = {arch: open(path, encoding='utf-8').read() for arch, path in json.load(open(sys.argv[1])).items()}
session = None
arch = None
scripts = {}

SHELL = '''
const cleanup = [];
const ctx = { onCleanup(fn) { cleanup.push(fn); } };
/*__PRELUDE__*/
let cleaned = false;
function runCleanup() { if (cleaned) return true; cleaned = true; let error; while (cleanup.length) { try { cleanup.pop()(); } catch (e) { error = error || e; } } if (error) throw error; return true; }
rpc.exports = {
  async start() { return await (async function (ctx) { /*__CODE__*/
  })(ctx); },
  cleanup() { return runCleanup(); },
  dispose() { try { runCleanup(); } catch (e) {} },
};
'''


def remove(name):
    script = scripts.pop(name, None)
    if script is not None:
        try:
            script.exports_sync.cleanup()
        finally:
            script.unload()


def dispatch(request):
    global session, arch
    op = request['op']
    if op == 'attach':
        session = frida.attach(int(request['pid']))
        probe = session.create_script('rpc.exports = { info: () => ({ pid: Process.id, arch: Process.arch }) };')
        probe.load()
        info = probe.exports_sync.info()
        probe.unload()
        arch = info['arch']
        return info
    if op == 'run':
        name = request['id']
        remove(name)
        source = SHELL.replace('/*__CODE__*/', request['code']).replace('/*__PRELUDE__*/', preludes[arch])
        script = session.create_script(source)
        errors = []
        script.on('message', lambda message, data: errors.append(message.get('description') or message.get('stack') or str(message)) if message.get('type') == 'error' else None)
        script.load()
        try:
            result = script.exports_sync.start()
        except Exception:
            try:
                script.exports_sync.cleanup()
            finally:
                script.unload()
            raise
        if errors:
            raise RuntimeError('; '.join(errors))
        scripts[name] = script
        return result
    if op == 'remove':
        remove(request['id'])
        return True
    if op == 'reset':
        for name in reversed(list(scripts)):
            remove(name)
        return True
    raise RuntimeError('unknown op ' + op)


for line in sys.stdin:
    request = json.loads(line)
    try:
        reply = {'seq': request['seq'], 'result': dispatch(request)}
    except Exception as error:
        reply = {'seq': request['seq'], 'error': str(error)}
    print(json.dumps(reply), flush=True)
for name in reversed(list(scripts)):
    try:
        remove(name)
    except Exception:
        pass
if session is not None:
    session.detach()
