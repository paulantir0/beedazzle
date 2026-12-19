// Preserve the order used in the legacy standalone kit. Asset names, targets
// and descriptions come from the same source as the main app and extension.
import { feature } from '../extension/featured/index.mjs';

export const catalog = Object.fromEntries(
  ['pollinate', 'orbit', 'liftoff', 'alpine', 'shuffle', 'needle'].map((key) => {
    const { name, host, description } = feature(key);
    return [key, [name, host, description]];
  }),
);
