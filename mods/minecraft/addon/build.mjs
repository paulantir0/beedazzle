// Compile against locally installed, unmodified Minecraft Java libraries. Never redistribute the game.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve, delimiter } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

export const VERSION = '26.1.2';
export function defaultGameDir({ platform = process.platform, home = homedir(), env = process.env } = {}) {
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), '.minecraft');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'minecraft');
  return join(home, '.minecraft');
}
export function clientClasspath(dir) {
  const base = join(dir, 'versions', VERSION);
  const meta = JSON.parse(readFileSync(join(base, VERSION + '.json'), 'utf8'));
  const files = meta.libraries
    .map((l) => l.downloads?.artifact?.path)
    .filter((p) => p && !p.includes('-natives-') && !p.includes('..') && /^[\w./+-]+\.jar$/.test(p))
    .map((p) => join(dir, 'libraries', p))
    .filter((p) => existsSync(p));
  const client = join(base, VERSION + '.jar');
  if (meta.id !== VERSION || !existsSync(client))
    throw Error('Run Minecraft Java Edition ' + VERSION + ' once in the official launcher.');
  return [...new Set([...files, client])].join(delimiter);
}
export function compile(dir, jdk, out) {
  const scratch = mkdtempSync(join(tmpdir(), 'beedazzle-mc-'));
  const run = (name, args) => {
    const exe = join(jdk, 'bin', name + (process.platform === 'win32' ? '.exe' : ''));
    const task = spawnSync(exe, args, { stdio: 'inherit', shell: false });
    if (task.error) throw task.error;
    if (task.status !== 0) throw Error(name + ' failed');
  };
  try {
    const src = join(import.meta.dirname, 'src/app/beedazzle/minecraft');
    const files = readdirSync(src)
      .filter((p) => p.endsWith('.java'))
      .sort()
      .map((p) => join(src, p));
    const classes = join(scratch, 'classes');
    mkdirSync(classes);
    run('javac', [
      '-J-XX:ActiveProcessorCount=1',
      '-J-Xmx320m',
      '-encoding',
      'UTF-8',
      '--release',
      '25',
      '-proc:none',
      '-cp',
      clientClasspath(dir),
      '-d',
      classes,
      ...files,
    ]);
    const manifest = join(scratch, 'manifest');
    writeFileSync(
      manifest,
      'Manifest-Version: 1.0\nPremain-Class: app.beedazzle.minecraft.Launcher\nImplementation-Version: 1.0.0\n\n',
    );
    mkdirSync(dirname(out), { recursive: true });
    run('jar', ['--create', '--file', out, '--date=2026-01-01T00:00:00Z', '--manifest', manifest, '-C', classes, '.']);
    console.log(out);
  } finally {
    rmSync(scratch, { recursive: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const game = resolve(process.env.MINECRAFT_HOME || defaultGameDir());
  const arch =
    process.platform === 'win32'
      ? 'windows-x64'
      : process.platform === 'darwin'
        ? process.arch === 'arm64'
          ? 'mac-os-arm64'
          : 'mac-os'
        : 'linux';
  const bundled = join(game, 'runtime', 'java-runtime-epsilon', arch, 'java-runtime-epsilon');
  const java = process.env.BEEDAZZLE_JAVA_HOME || (existsSync(join(bundled, 'bin')) ? bundled : process.env.JAVA_HOME);
  if (!java) throw Error('Set BEEDAZZLE_JAVA_HOME to the JDK 25 folder.');
  compile(game, java, resolve(process.argv[2] || 'dist/BeeDazzle-26.1.2.jar'));
}
