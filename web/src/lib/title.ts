/** Browser tab titles: most specific first, the product last ("Activity · BeeDazzle"). */
export function setTitle(...parts: (string | null | undefined | false)[]) {
  document.title = [...parts.filter(Boolean), 'BeeDazzle'].join(' · ')
}
