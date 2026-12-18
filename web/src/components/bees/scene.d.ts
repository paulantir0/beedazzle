export interface BeeController {
  paused: boolean
  reset(): void
  dispose(): void
  readonly positions: { x: number; y: number; placed: boolean; visible: boolean; flying: boolean }[]
}

/** `hero`: while it is out of view the bees rest (their float stops). */
export function mountBees(layer: HTMLElement, imageUrl: string, initiallyPaused?: boolean, hero?: Element | null): BeeController
