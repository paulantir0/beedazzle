// Both the production user script and the optional local Studio add-on request
// the same immutable, data-only package. Do not accept a path from either caller.
export function isRecordRoomRequest(message, sender) {
  return (
    message?.beedazzle === 'record-room' &&
    sender.frameId === 0 &&
    sender.origin === 'https://open.spotify.com' &&
    Number.isInteger(sender.tab?.id) &&
    sender.tab.id >= 0
  );
}
export async function readRecordRoom() {
  const res = await fetch(chrome.runtime.getURL('featured/needle/record-room.bin'), {
    credentials: 'omit',
    redirect: 'error',
  });
  if (!res.ok) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > 16 * 1024 * 1024 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'BDR1') return null;
  if (bytes.toBase64) return bytes.toBase64();
  let raw = '';
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}
