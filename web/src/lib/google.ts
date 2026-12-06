// "Continue with Google" on the sign-in page. The server runs the whole flow (server/src/google.js): the
// button is a plain link to /api/auth/google, and a sign-in that didn't finish comes back as
// /signin?google=<reason>.

const PROBLEMS: Record<string, string> = {
  cancelled: 'Google sign-in was cancelled.',
  unverified: "Google hasn't verified that account's email address. Use your email below instead.",
  closed: "There's no BeeDazzle account with that Google email, and sign-ups are closed.",
  rate_limited: 'Too many tries. Wait a few minutes and try again.',
}

/** What to tell someone Google sent back without signing in (`?google=…`), or '' when nothing went wrong. */
export function googleProblem(reason: string | null | undefined): string {
  if (!reason) return ''
  return PROBLEMS[reason] ?? "Google sign-in didn't finish. Try again."
}
