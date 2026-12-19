// A dedicated Minecraft Java adapter. The launcher loads the add-on. No process discovery,
// game-file patching, debug ports or executable marketplace payloads belong on this path.
import { promises as fs, constants } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';

export const GAME_KEY = 'minecraft-java';
export const RULES = 'minecraft.json';
const fail = (message) => Object.assign(new Error(message), { expected: true });
const activeWorld = /^[0-9a-f]{32}$/;
const controls = /^beedazzle\/1\ngold=([01])\nbees=([01])\nrestore=([01])\n$/;
const switches = ['gold', 'bees', 'restore'];
const STALE = 4500;

export function gameFolder({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (env.BEEDAZZLE_MINECRAFT_HOME) return path.resolve(env.BEEDAZZLE_MINECRAFT_HOME);
  if (platform === 'win32')
    return path.win32.join(env.APPDATA || path.win32.join(home, 'AppData', 'Roaming'), '.minecraft');
  if (platform === 'darwin') return path.posix.join(home, 'Library/Application Support/minecraft');
  return path.posix.join(home, '.minecraft');
}

// The hub sends data only. The local add-on already contains both behaviors.
export function readPreset(files) {
  const err = () => fail('This Minecraft change needs one minecraft.json with the supported gold and bee rules.');
  if (
    !files ||
    Object.keys(files).some((p) => !['README.md', 'mod.json', RULES].includes(p)) ||
    typeof files[RULES] !== 'string' ||
    Buffer.byteLength(files[RULES]) > 512
  )
    throw err();
  let v;
  try {
    v = JSON.parse(files[RULES]);
  } catch {
    throw err();
  }
  if (
    !v ||
    Object.keys(v).sort().join(',') !== 'arrows,format,touch' ||
    v.format !== 1 ||
    !['gold', 'off'].includes(v.touch) ||
    !['bees', 'off'].includes(v.arrows) ||
    (v.arrows === 'off' && v.touch === 'off')
  )
    throw err();
  return { gold: v.touch === 'gold', bees: v.arrows === 'bees' };
}

async function safeRead(file, limit) {
  const stat = await fs.lstat(file);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > limit) throw fail('Minecraft’s settings file is invalid.');
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size > limit || opened.ino !== stat.ino || opened.dev !== stat.dev)
      throw fail('The Minecraft settings changed. Try again.');
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}
async function realFolder(dir) {
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw fail('Use the regular Minecraft folder.');
}
export class Minecraft {
  constructor({ home = gameFolder(), now = Date.now, changed = () => {} } = {}) {
    this.root = path.join(home, 'beedazzle');
    this.now = now;
    this.changed = changed;
    this.status = null;
    this.tail = Promise.resolve();
  }
  start() {
    if (this.timer) return;
    this.poll();
    this.timer = setInterval(() => this.poll(), 1250);
    this.timer.unref?.();
  }
  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }
  async read() {
    await realFolder(this.root);
    const data = JSON.parse(await safeRead(path.join(this.root, 'active.json'), 768));
    if (
      !data ||
      data.v !== 1 ||
      typeof data.world !== 'string' ||
      !activeWorld.test(data.world) ||
      !Number.isSafeInteger(data.at) ||
      Math.abs(this.now() - data.at) > STALE ||
      !Number.isInteger(data.blocks) ||
      data.blocks < 0 ||
      data.blocks > 4096 ||
      ![data.gold, data.bees, data.restoring].every((b) => typeof b === 'boolean')
    )
      return null;
    return { world: data.world, blocks: data.blocks, gold: data.gold, bees: data.bees, restore: data.restoring };
  }
  async poll() {
    if (this.pending) return;
    this.pending = true;
    try {
      const state = await this.read().catch(() => null);
      if (JSON.stringify(this.status) !== JSON.stringify(state)) {
        this.status = state;
        this.changed();
      }
    } finally {
      this.pending = false;
    }
  }
  async target() {
    const state = await this.read().catch(() => null);
    if (!state) throw fail('Open a private Java Edition world with the BeeDazzle add-on, then try again.');
    return state;
  }
  // Queue rapid changes, preserving a previous switch even before the next game heartbeat.
  update(world, delta) {
    const commit = async () => {
      const active = await this.target();
      if (active.world !== world) throw fail('The active world changed. Review that world before applying changes.');
      if (
        !delta ||
        !Object.keys(delta).length ||
        Object.entries(delta).some(([k, v]) => !switches.includes(k) || typeof v !== 'boolean')
      )
        throw fail('Unknown Minecraft rule.');
      const parent = path.join(this.root, 'worlds'),
        dir = path.join(parent, world);
      await realFolder(parent);
      await realFolder(dir);
      const target = path.join(dir, 'switches.txt');
      const before = await safeRead(target, 128).catch((e) => {
        if (e.code === 'ENOENT') return null;
        throw e;
      });
      const known = before == null ? null : controls.exec(before);
      if (before != null && !known) throw fail('The game’s switches could not be read. No change was made.');
      const prefs = { ...active };
      if (known) switches.forEach((k, i) => (prefs[k] = known[i + 1] === '1'));
      Object.assign(prefs, delta);
      if (delta.restore) prefs.gold = false;
      if (delta.gold) prefs.restore = false;
      const bytes = 'beedazzle/1\n' + switches.map((k) => k + '=' + (prefs[k] ? '1' : '0') + '\n').join('');
      const scratch = path.join(dir, '.bd-' + randomUUID());
      try {
        await fs.writeFile(scratch, bytes, { flag: 'wx', mode: 0o600 });
        const final = await this.target();
        if (final.world !== world) throw fail('The game switched worlds. No change was made.');
        const check = await safeRead(target, 128).catch((e) => {
          if (e.code === 'ENOENT') return null;
          throw e;
        });
        if (before !== check) throw fail('The game switched a rule at the same time. Try again.');
        await fs.rename(scratch, target);
      } finally {
        await fs.unlink(scratch).catch(() => {});
      }
      return { id: GAME_KEY };
    };
    const result = this.tail.then(commit, commit);
    this.tail = result.catch(() => {});
    return result;
  }
  change({ world, rule, on }) {
    if (!switches.includes(rule) || typeof on !== 'boolean' || (rule === 'restore' && !on))
      throw fail('Unknown Minecraft rule.');
    return this.update(world, { [rule]: on });
  }
}
