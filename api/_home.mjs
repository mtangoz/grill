/**
 * Serve a static page when its address carries ?ref=. Plain / and plain /pr-review/ stay
 * the static files. A visit with a valid ?ref= adds one to the same per-label counter as
 * /start/?ref=, and sets the same first-touch cookie when /start would. It is not a /start
 * view. A crawler, a link-preview fetch, a script and any request that is not a GET get the
 * page and add nothing. The page is the built file, byte for byte: no redirect, no new
 * script, nothing echoed. Counts and one cookie only. A missing store still shows the page.
 */
import { readFileSync } from "node:fs";
import { countsAsVisit, firstTouchCookie, normalizeRef, recordStartRef } from "./_start.mjs";

/**
 * The built homepage. vercel.json bundles it with api/hosted.js (includeFiles). Vercel runs the
 * site build before it bundles the functions, so the file is there by then. Check a preview
 * deploy after a change to the build or to includeFiles: /?ref=x should be the homepage, not a 302.
 */
export const HOME_FILE = new URL("../_site/index.html", import.meta.url);

/** The built homepage's bytes. Throws when the file is not there. */
export function readHomePage(file = HOME_FILE) {
  return readFileSync(file);
}

let cachedHome = null;
/** The built homepage, read on the first tagged visit and then kept in memory. */
export function builtHomePage() {
  if (!cachedHome) cachedHome = readHomePage();
  return cachedHome;
}

/**
 * The built PR review page. Same includeFiles rule as the homepage: /pr-review/?ref=x should
 * be that page, not a 302.
 */
export const PR_REVIEW_FILE = new URL("../_site/pr-review/index.html", import.meta.url);

/** The built PR review page's bytes. Throws when the file is not there. */
export function readPrReviewPage(file = PR_REVIEW_FILE) {
  return readFileSync(file);
}

let cachedPrReview = null;
/** The built PR review page, read on the first tagged visit and then kept in memory. */
export function builtPrReviewPage() {
  if (!cachedPrReview) cachedPrReview = readPrReviewPage();
  return cachedPrReview;
}

/**
 * Show a tagged static page. Every GET visit by a browser with a valid label counts once, the
 * same as /start. The page is never cached: each tagged visit has to reach the counter, and a
 * shared cache must never replay one visitor's Set-Cookie to another.
 * `readPage` returns the page's bytes. `fallback` is the static address if those bytes are missing.
 */
async function serveTaggedRefPage(request, deps, readPage, fallback) {
  const ref = countsAsVisit(request) ? normalizeRef(new URL(request.url).searchParams.get("ref")) : "";
  if (ref) {
    try {
      await recordStartRef(deps, ref);
    } catch {
      // The page still loads. A missed counter is not a blocked visit.
    }
  }
  const cookie = firstTouchCookie(request, deps.env ?? {});
  let page;
  try {
    page = readPage();
  } catch {
    // Last resort, if the built page did not ship with the function: the count and the cookie are
    // already done, so send the visitor to the static address, which is the same page from the files.
    const headers = { Location: fallback, "Cache-Control": "no-store" };
    if (cookie) headers["Set-Cookie"] = cookie;
    try {
      const { stashBrowserRef } = await import("./_hosted.mjs");
      await stashBrowserRef(request, deps, cookie);
    } catch {
      // The redirect still happens. A missed pending label is not a blocked visit.
    }
    return new Response(null, { status: 302, headers });
  }
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    Vary: "Accept",
    "X-Content-Type-Options": "nosniff",
  };
  if (cookie) headers["Set-Cookie"] = cookie;
  try {
    const { stashBrowserRef } = await import("./_hosted.mjs");
    await stashBrowserRef(request, deps, cookie);
  } catch {
    // The page still loads. A missed pending label is not a blocked visit.
  }
  return new Response(page, { status: 200, headers });
}

/**
 * Show the homepage for /?ref=.
 * `deps.homePage` returns the page's bytes. Tests pass one in; it defaults to the built file.
 */
export async function handleHome(request, deps = {}) {
  return serveTaggedRefPage(request, deps, deps.homePage ?? builtHomePage, "/");
}

/**
 * Show the PR review page for /pr-review/?ref=.
 * `deps.prReviewPage` returns the page's bytes. Tests pass one in; it defaults to the built file.
 */
export async function handlePrReview(request, deps = {}) {
  return serveTaggedRefPage(request, deps, deps.prReviewPage ?? builtPrReviewPage, "/pr-review/");
}
