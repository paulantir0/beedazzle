# Landing bee

`bee.glb` is the blocky bee from the BeeDazzle HTML prototype, restored from commit `3208a51ede20a29151ffd25b15787d03bee5140a`.

The model reconstructs [Astral Star’s Cute Minecraft Bee!](https://sketchfab.com/3d-models/cute-minecraft-bee-8c084ec12ae64a48993e3b285d6b659e), credited under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Geometry, pixel colours and animation were recreated. The landing page’s Credits dialog carries this attribution.

The interactive renderer in `components/bees/scene.js` supplies dragging, keyboard movement, pause/reset and reduced-motion behavior. The rounded bees used elsewhere remain separate artwork. Running `scripts/bees/make_bee.py` can replace this asset with the rounded model; preserve this landing model when regenerating the crew artwork.
