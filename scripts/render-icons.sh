#!/usr/bin/env bash
# Generate all shipped brand icons from the shared cat-bee artwork.
set -euo pipefail
node "$(cd "$(dirname "$0")" && pwd)/render-icons.mjs"
