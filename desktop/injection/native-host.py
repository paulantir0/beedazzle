"""Optional Frida provider. Uses existing debugger permissions; never changes them."""
import json
import sys

try:
    import frida
except ImportError:
    if '--probe' in sys.argv:
        print(json.dumps({'available': False, 'reason': 'Install the official frida Python package to enable native runtime injection.'}))
        sys.exit(0)
    raise

if '--probe' in sys.argv:
    print(json.dumps({'available': True, 'version': frida.__version__}))
    sys.exit(0)

session = None
scripts = {}
probe = None

def remove(name):
    script = scripts.get(name)
    if script is not None:
        script.exports_sync.cleanup()
        script.unload()
        del scripts[name]

def reset():
    errors = []
    for name in list(scripts):
        try:
            remove(name)
        except Exception as error:
            errors.append(str(error))
    if errors:
        raise RuntimeError('; '.join(errors))

def dispatch(request):
    global session, probe
    operation = request['operation']
    if operation == 'attach':
        if session is not None:
            raise RuntimeError('Already attached')
        session = frida.attach(int(request['pid']))
        probe = session.create_script('''
            rpc.exports = {
                status: () => ({pid: Process.id, runtime: 'native', inProcess: true, architecture: Process.arch}),
                modules: () => Process.enumerateModules().map(m => ({name:m.name, size:m.size})),
                inspect: name => Process.getModuleByName(name).enumerateExports().slice(0,500).map(s => ({name:s.name,type:s.type,address:s.address.toString()}))
            };
        ''')
        probe.load()
        return probe.exports_sync.status()
    if session is None:
        raise RuntimeError('Attach first')
    if operation == 'status':
        return dict(probe.exports_sync.status(), changes=list(scripts))
    if operation == 'modules':
        return probe.exports_sync.modules()
    if operation == 'inspect-module':
        return probe.exports_sync.inspect(request['value'])
    if operation == 'remove':
        remove(request['id'])
        return {'removed': request['id']}
    if operation == 'reset':
        reset()
        return {'reset': True}
    if operation != 'apply':
        raise RuntimeError('This operation requires a different runtime provider')
    name = request['id']
    code = request['value']
    if len(code) > 100000:
        raise RuntimeError('Source exceeds 100 KB')
    source = '''
        const cleanup = [];
        const ctx = {onCleanup(fn) {cleanup.push(fn);}};
        rpc.exports = {
            async start() { return await (async function(ctx) { CODE\n })(ctx); },
            cleanup() {let error; while(cleanup.length) {try {cleanup.pop()();} catch(e) {error=e;}} if(error) throw error; return true;}
        };
    '''.replace('CODE', code)
    script = session.create_script(source)
    script.set_log_handler(lambda level, text: None)
    errors = []
    script.on('message', lambda message, data: errors.append(message.get('description', 'Script error')) if message.get('type') == 'error' else None)
    remove(name)
    try:
        script.load()
        result = script.exports_sync.start()
        if errors:
            raise RuntimeError('; '.join(errors))
        scripts[name] = script
        return {'id': name, 'pid': probe.exports_sync.status()['pid'], 'inProcess': True, 'result': result}
    except Exception:
        try:
            script.exports_sync.cleanup()
        finally:
            script.unload()
        raise

try:
    for line in sys.stdin:
        request = None
        try:
            if len(line) > 262144:
                raise ValueError('Request too large')
            request = json.loads(line)
            result = {'id': request['requestID'], 'result': dispatch(request)}
        except Exception as error:
            result = {'id': request.get('requestID') if request else None, 'error': str(error)}
        print(json.dumps(result), flush=True)
finally:
    try:
        reset()
    finally:
        if session is not None:
            session.detach()
