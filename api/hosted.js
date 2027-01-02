// Hosted endpoints (/mcp, /account, /decisions, /judge, /redeem, /share/<token>,
// /decisions/calendar/<link>, /.well-known/oauth-protected-resource, including the /mcp
// path-inserted form, which serves the same metadata as the root path, and Clerk's
// authorization-server metadata at /.well-known/oauth-authorization-server and
// openid-configuration, including the /mcp path-inserted forms). 404 unless GRILL_HOSTED=on.
import { handleAccount, handleAuthorizationServer, handleCalendar, handleDecisions, handleFeedback, handleJudge, handleMcp, handleProtectedResource, handleRedeem, handleReview, handleShare, runImpactDigest } from "./_hosted.mjs";
import { handleTry } from "./_try.mjs";
import { handleHome, handlePrReview } from "./_home.mjs";
import { handlePricing } from "./_pricing.mjs";
import { handleStart } from "./_start.mjs";
import { handleWaitlist } from "./_waitlist.mjs";

export const maxDuration = 300;

function deps() {
  return { env: process.env, fetch: globalThis.fetch, now: Date.now() };
}

const PUBLIC_PATH = {
  account: "/account",
  redeem: "/redeem",
  calendar: "/decisions/calendar",
  share: "/share",
  decisions: "/decisions",
  judge: "/judge",
  try: "/try",
  prm: "/.well-known/oauth-protected-resource",
  oauth: "/.well-known/oauth-authorization-server",
  oidc: "/.well-known/openid-configuration",
  mcp: "/mcp",
};

function pick(request) {
  const url = new URL(request.url);
  const r = url.searchParams.get("__route");
  const p = url.pathname;
  // /start is served here, including the founding-spot count, so it does not add a function. It runs even when hosted mode is off.
  if (r === "start") return ["start", handleStart];
  // The homepage with ?ref= counts that label the way /start does, also with hosted mode off. Plain / stays the static file.
  if (r === "home") return ["home", handleHome];
  // /pr-review/ with ?ref= counts the same way. Plain /pr-review/ stays the static file.
  if (r === "pr-review") return ["pr-review", handlePrReview];
  if (r === "pricing") return ["pricing", handlePricing];
  if (r === "account" || p === "/account") return ["account", handleAccount];
  if (r === "redeem" || p === "/redeem") return ["redeem", handleRedeem];
  if (r === "waitlist") return ["waitlist", handleWaitlist];
  if (r === "feedback") return ["feedback", handleFeedback];
  if (r === "review") return ["review", handleReview];
  if (r === "digest") return ["digest", handleImpactDigest];
  if (r === "calendar" || p.startsWith("/decisions/calendar/")) return ["calendar", handleCalendar];
  if (r === "share" || p.startsWith("/share/")) return ["share", handleShare];
  if (r === "decisions" || p === "/decisions") return ["decisions", handleDecisions];
  if (r === "judge" || p === "/judge") return ["judge", handleJudge];
  if (r === "try" || p === "/try" || p === "/try/") return ["try", handleTry];
  if (r === "prm" || p.startsWith("/.well-known/oauth-protected-resource")) return ["prm", handleProtectedResource];
  if (r === "oauth" || p.startsWith("/.well-known/oauth-authorization-server")) return ["oauth", handleAuthorizationServer];
  if (r === "oidc" || p.startsWith("/.well-known/openid-configuration")) return ["oidc", handleAuthorizationServer];
  return ["mcp", handleMcp];
}

// Handlers never see __route. When the rewrite lands on this function, the
// public path is restored so a sign-in return goes to /account or /decisions.
function forHandler(request, route) {
  const url = new URL(request.url);
  url.searchParams.delete("__route");
  if ((url.pathname === "/api/hosted" || url.pathname === "/hosted") && PUBLIC_PATH[route]) url.pathname = PUBLIC_PATH[route];
  return new Request(url, request);
}

function handleImpactDigest() {
  return runImpactDigest({ env: process.env, fetch: globalThis.fetch, now: Date.now() }).then(
    (result) =>
      new Response(JSON.stringify(result), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      }),
    () => {
      console.error("[grill-impact] batch failed");
      return new Response("error", { status: 500, headers: { "Cache-Control": "no-store" } });
    },
  );
}

function run(request) {
  const [route, handler] = pick(request);
  return handler(forHandler(request, route), deps());
}

export const GET = (request) => run(request);
export const POST = (request) => run(request);
export const DELETE = (request) => run(request);
export const HEAD = (request) => run(request);

// Preflight is only meaningful on the authorization-server documents. Other
// routes keep answering 405, the same as when this function did not export OPTIONS.
export function OPTIONS(request) {
  const [route, handler] = pick(request);
  if (route === "oauth" || route === "oidc") return handler(forHandler(request, route), deps());
  return new Response("That request isn't supported.", {
    status: 405,
    headers: { Allow: "GET, POST, DELETE, HEAD", "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
  });
}
