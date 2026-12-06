// On Linux and Windows BeeDazzle runs on Electron's binary, which behaves as Node only while
// ELECTRON_RUN_AS_NODE=1 is set. The shell sets it for the companion; the companion takes it out of
// its own environment at once, so the agents and apps it starts never inherit it (an Electron app
// started with it would come up as bare Node), and adds it back only where it starts that same
// binary as Node: an agent's npm shim with no other node, and the MCP proxy config it hands out.
export const onElectron = Boolean(process.versions.electron);
export const nodeEnv = (file = process.execPath) => onElectron && file === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : {};
export function leaveElectronNode(env = process.env) { if (onElectron) delete env.ELECTRON_RUN_AS_NODE; }
