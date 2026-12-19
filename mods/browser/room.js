// Only serve the set while this profile has explicitly enabled Record room.
import { isRecordRoomRequest, readRecordRoom } from './featured/needle/asset.js';

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!isRecordRoomRequest(message, sender)) return;
  (async () => {
    const [entry] = await chrome.scripting.getRegisteredContentScripts({ ids: ['studio-needle'] });
    if (
      entry?.matches?.[0] !== 'https://open.spotify.com/*' ||
      !(await chrome.permissions.contains({ origins: entry.matches }))
    )
      return null;
    return readRecordRoom();
  })().then(reply, () => reply(null));
  return true;
});
