/** Browser tab titles: most specific first, the product last ("Activity · TamperAgent"). */
export function setTitle(...parts: (string | null | undefined | false)[]) {
  document.title = [...parts.filter(Boolean), 'TamperAgent'].join(' · ')
}
