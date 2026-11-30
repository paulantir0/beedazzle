export interface BeeController {
  paused: boolean
  reset(): void
  dispose(): void
  readonly positions: { x: number; y: number; placed: boolean; visible: boolean }[]
}

export function mountBees(canvas: HTMLCanvasElement, model: ArrayBuffer, initiallyPaused?: boolean): BeeController
