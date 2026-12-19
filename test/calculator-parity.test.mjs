import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const directory = new URL('../mods/calculator/', import.meta.url);
const source = name => readFileSync(new URL(name, directory), 'utf8');

test('Key Lights targets Microsoft Calculator in front and has no input or UIA write actions', () => {
  const host = source('Calculator.cs');
  const layer = source('Lights.cs');
  const app = source('Program.cs');
  assert.match(host, /Microsoft\.WindowsCalculator_8wekyb3d8bbwe/);
  assert.match(host, /QueryLimitedInformation = 0x1000/);
  assert.match(host, /OpenProcess\(QueryLimitedInformation, false, pid\)/);
  assert.match(host, /frame != Foreground\(\)/);
  assert.match(host, /TreeScope\.Descendants, matches/);
  const props = [...host.matchAll(/request\.Add\(AutomationElement\.(\w+)Property\)/g)].map(m => m[1]);
  assert.deepEqual(props, ['AutomationId', 'BoundingRectangle', 'IsOffscreen']);
  assert.doesNotMatch(host, /(?:Invoke|Value|Toggle)Pattern|SetFocus|\.NameProperty/);
  assert.match(layer, /Layered \| Transparent \| NoActivate/);
  assert.match(layer, /ShowActivated = Focusable = false/);
  assert.match(app, /SystemParameters\.HighContrast/);
  assert.match(app, /SystemParameters\.ClientAreaAnimation/);
  assert.match(app, /PerMonitorV2/);
  assert.match(app, /Exit Key Lights/);
  const calls = [...(host + layer).matchAll(/\[DllImport[^\]]+\]\s*static extern \w+ (\w+)\(/g)].map(m => m[1]);
  assert.deepEqual(calls.sort(), [
    'GetForegroundWindow', 'IsIconic', 'GetWindowRect', 'GetDpiForWindow', 'GetWindowThreadProcessId',
    'GetClassName', 'EnumChildWindows', 'OpenProcess', 'GetPackageFamilyName', 'GetStyle', 'SetStyle', 'SetWindowPos',
  ].sort());
});

test('The Standard keys and settled palette follow the launch film', () => {
  const model = source('Wave.cs');
  const ids = [...model.matchAll(/"(\w+Button)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, 24);
  assert.equal(ids[0], 'percentButton');
  assert.equal(ids[23], 'equalButton');
  assert.deepEqual(ids.filter(s => /^num/.test(s)), [...'7894561230'].map(n => 'num' + n + 'Button'));
  const colors = model.split('int[] Colors = [')[1].split('];')[0].match(/0x[0-9a-f]{6}/g);
  assert.equal(colors.length, 24);
  assert.deepEqual(colors.filter((_, i) => i % 4 === 0), [
    '0x831b48', '0x83451c', '0x70891f', '0x218929', '0x1a8376', '0x1c4693',
  ]);
});

test('Run real C# grid recognition and wave math on any .NET 10 SDK, offline', t => {
  const dotnet = process.env.DOTNET_EXE || 'dotnet';
  const sdk = spawnSync(dotnet, ['--list-sdks'], { encoding: 'utf8' });
  if (!/^10\./m.test(sdk.stdout || '')) return t.skip('Requires the .NET 10 SDK');
  const dir = mkdtempSync(join(tmpdir(), 'key-lights-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (name, body) => writeFileSync(join(dir, name), body);
  copyFileSync(new URL('Wave.cs', directory), join(dir, 'Wave.cs'));
  put('NuGet.Config', '<configuration><packageSources><clear /></packageSources></configuration>');
  put('Parity.csproj', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup>' +
    '<OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><Nullable>enable</Nullable>' +
    '<UseSharedCompilation>false</UseSharedCompilation><NuGetAudit>false</NuGetAudit>' +
    '</PropertyGroup></Project>');
  put('Program.cs', `
using KeyLights;
using System;
using System.Linq;
using System.Collections.Generic;
void Require(bool ok) { if (!ok) throw new Exception("Failed assertion"); }
foreach (bool mirrored in new []{false, true}) foreach (int scale in new[]{100,125,150,175,200,300}) {
  int px(int x) => (int)Math.Round(x*scale/100.0);
  var frame = new Box(-2870, -300, px(400), px(615));
  var map = new Dictionary<string,Box>();
  for (int i=0;i<24;i++) {
    int col = mirrored ? 3-i%4 : i%4;
    map.Add(Keypad.Ids[i],new Box(frame.Left+px(5+98*col),frame.Top+px(214+66*(i/4)),px(96),px(64)));
  }
  var pad = Keypad.Locate(frame,map) ?? throw new Exception("Missing grid");
  Require(pad.Keys.Length == 24 && pad.Area.Left == px(5) && pad.Area.Top == px(214));
  Require(pad.Keys.Min(b=>b.Left) == 0 && pad.Keys.Max(b=>b.Right) == pad.Area.Width);
  Require(pad.Keys.Max(b=>b.Bottom) == pad.Area.Height);
  var id = Keypad.Ids[9];
  var good = map[id];
  map[id] = map[Keypad.Ids[10]];
  Require(Keypad.Locate(frame,map) == null);
  map[id] = good with {Left = frame.Right+1};
  Require(Keypad.Locate(frame,map) == null);
  map.Remove(id); Require(Keypad.Locate(frame,map) == null);
}
for (int i=0;i<24;i++) {
  Require(Wave.Brightness(i,0,true) == 0 && Wave.Brightness(i,0,false) == 1);
  Require(Wave.Brightness(i,1.23,true) > 0.96);
  foreach(int shift in new[]{16,8,0}) {
    double before = (Wave.Background(i)>>shift)&255;
    double actual = before*(1-Wave.Alpha)+Wave.Alpha*Wave.Channel(i,shift);
    Require(Math.Abs(actual - ((Wave.Colors[i]>>shift)&255)) < 3);
  }
  for(int frame=0;frame<600;frame++) {
    double alpha = Wave.Brightness(i,frame/60.0,true)*Wave.Alpha;
    Require(alpha >= 0 && alpha <= 0.64);
  }
}
Require(Wave.Brightness(0,.28,true) > Wave.Brightness(1,.28,true));
Require(Wave.Brightness(4,.28,true) > Wave.Brightness(23,.28,true));
Console.WriteLine("12 layouts, 24 keys, 600 motion samples per key");
`);
  const result = spawnSync(dotnet, ['run', '--project', 'Parity.csproj', '--configuration', 'Release'], {
    cwd: dir, encoding: 'utf8', timeout: 65000,
    env: { ...process.env, DOTNET_NOLOGO: '1', DOTNET_PROCESSOR_COUNT: '2',
      DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE: '1' },
  });
  assert.equal(result.status, 0, [result.error, result.stdout, result.stderr].join('\n'));
  assert.match(result.stdout, /12 layouts, 24 keys, 600 motion samples/);
});
