export interface BeeController {
  paused: boolean
  reset(): void
  dispose(): void
  readonly positions: { x: number; y: number; placed: boolean; visible: boolean; flying: boolean }[]
}

export function mountBees(layer: HTMLElement, imageUrl: string, initiallyPaused?: boolean): BeeController
