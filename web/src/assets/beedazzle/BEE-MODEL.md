# Bee-cat mascot

`bee-cat.png` is the selected bee-cat illustration, cleaned up from the image supplied by Diana and prepared with a transparent background. The homepage uses this image for its draggable floating mascots. The white face, ears and paws remain opaque in both light and dark themes.

`components/bees/scene.js` uses native image elements with gentle floating and tilting motion. Mouse/touch dragging, keyboard movement, pause/reset and reduced-motion support remain available without WebGL.

## Archived square bee

`bee.glb` is the exact model embedded in the user's earlier `bee-preview.html`, restored at their request on 4 December 2026. Its animated wings, geometry and colours are unchanged. The earlier site renderer added draggable placement and floating motion. This model is no longer loaded by the homepage.

- Size: 127,044 bytes
- SHA-256: `e81bffa0d7b77f78574196429e90fe89c1b1d5969aa59a18fada6428fc1b1fd7`
- Preview credit: recreated from [Astral Star's Cute Minecraft Bee reference](https://sketchfab.com/3d-models/cute-minecraft-bee-8c084ec12ae64a48993e3b285d6b659e), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Keep this archived-model attribution in the website's Credits dialog. The legacy `scripts/bees/make_bee.py` generates a different, rounded mascot and must not overwrite this asset.
