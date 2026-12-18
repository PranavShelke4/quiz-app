export const APP_NAME = "Daily Quiz";

/**
 * Optional logo files in public/. Both are null: the app uses its own trophy mark and must
 * not show a third party's logo (that got the site flagged as phishing by Safe Browsing).
 *  - mark:          a square symbol (for light backgrounds)
 *  - wordmarkLight: a white wordmark (for navy/dark backgrounds only)
 *
 * These are fixed paths on purpose: on Vercel, files in public/ are served from the CDN
 * and are not on the server function's disk, so checking for them at runtime would fail.
 */
export interface BrandLogos {
  mark: string | null;
  wordmarkLight: string | null;
}

const LOGOS: BrandLogos = {
  mark: null,
  wordmarkLight: null,
};

export function brandLogos(): BrandLogos {
  return LOGOS;
}
