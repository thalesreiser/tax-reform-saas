// Share links of a simulation (FE-03.4, BE-02.6).
/** Public URL of the business owner view (FE-03.4) for a token. */
export const shareUrl = (origin: string, token: string): string =>
  `${origin}/s/${encodeURIComponent(token)}`
