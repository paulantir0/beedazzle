import os from 'node:os';
import path from 'node:path';

// Where the companion keeps state.json, jobs/ and connections/. The Mac app, the Linux
// shell and the Windows shell all run the same companion, so they agree on this in one place.
//   macOS    ~/Library/Application Support/BeeDazzle
//   Windows  %APPDATA%\BeeDazzle
//   Linux    $XDG_DATA_HOME/beedazzle (~/.local/share/beedazzle)
// BEEDAZZLE_DATA_DIR overrides all three (tests, a second library).
export function defaultDataDir({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (env.BEEDAZZLE_DATA_DIR) return env.BEEDAZZLE_DATA_DIR;
  if (platform === 'darwin') return path.join(home, 'Library/Application Support/BeeDazzle');
  if (platform === 'win32') {
    const appData = env.APPDATA && path.win32.isAbsolute(env.APPDATA) ? env.APPDATA : path.win32.join(home, 'AppData', 'Roaming');
    return path.win32.join(appData, 'BeeDazzle');
  }
  const xdg = env.XDG_DATA_HOME && path.posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.posix.join(home, '.local/share');
  return path.posix.join(xdg, 'beedazzle');
}
