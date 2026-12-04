# Attach files to a change request

The Mac popup now has one request box. App-interface/panel mode selection, **Try sample panel**, and **Show panel** have been removed. BeeDazzle selects the available engine for the current app. Saved custom UI still appears with its app; opening the bee toggle also reopens custom UI you previously closed.

Click **Attach files**, drag files into the request box, or copy files in Finder and paste them into the box. File chips show what is attached; use their × buttons to remove them. The main BeeDazzle window supports the same composer.

Example: **“Use the attached screenshot as a layout reference. Make this app’s sidebar more compact, preserve its controls, and save the change.”**

- Up to **6 files**, **10 MB each**, and **25 MB total** per request.
- Images are sent to the agent as visual previews. PDF documents provide extracted text, with a visible warning for scanned PDFs without text; OCR is not included. Text/code files support paged reading. Other formats remain available as original bytes, with no claim that the built-in preview understands them.
- Files are snapshotted when you send. Editing or moving the original afterward does not change the active request. Failed submissions retain the draft and selected files.
- Each app keeps its own attachment draft. Only the selected built-in agent job or the connected agent that claims the request can read that request’s attachments. The MCP tools accept opaque attachment IDs, not filesystem paths.
- BeeDazzle retains snapshots in memory until completion, cancellation, revocation or exit. It does not create a permanent upload folder. Agent/provider data policies still apply when your chosen agent reads a file. Files are not automatically added to account documents or sent as messages.
- To use a file again after the request ends, attach it again. An attachment ID is not a permanent asset URL.

In Chrome, requests go through the paired extension into the existing website. Reload the extension after updating BeeDazzle. Chrome never falls back to a separate companion window; missing pairing and restricted Chrome pages report an error. The selected tab and origin stay pinned throughout the request.

Local Claude/Codex subscription sign-ins and indefinite overall run duration are unchanged. Other connected agents receive file metadata from `next_request` and use `list_attachments`/`read_attachment` while that request is claimed. They must already be watching the request queue.

Verification covers request isolation, file snapshots, limits, binary/text reads, image MCP responses, PDF extraction, cancellation/revocation cleanup, and the real companion handoff. Interactive file-picker, drag/drop and floating-window focus still need hands-on Mac testing.

## Image backgrounds in 0.13.1

For an installed Discord/Notion/Electron frontend, the agent can use `save_image_background` with an attachment ID and a short CSS template. BeeDazzle decodes the image locally, preserves original PNG/JPEG/GIF/WebP bytes (HEIC uses the PNG preview), and inserts it directly into the renderer. The image does not need to be copied through model text or uploaded to a third-party image host.

Applied images are saved in the private state file, deduplicated by content hash, and retained while referenced by a saved mod or its Undo history. They survive request completion and app restart. Raw request attachments are still released at completion/cancellation. Agent-facing saved-mod results contain a small image descriptor and CSS marker, not the image bytes. Native Cocoa surfaces and Chrome do not support this direct-image tool yet.

The popup shows the current tool stage, elapsed time and last completed step. After 30 seconds without new app-tool activity, it says so and offers Stop without automatically ending the run. Simple background requests should inspect briefly, save the image once, verify once and finish. Provider response time still depends on the selected local subscription agent.
