#!/usr/bin/env node
/**
 * Build the public onboarding site. The home page's one source is site/page.html. Every other page
 * is a file in site/ that one writePage call below registers, and it borrows the home page's styles.
 * Today those are terms, contribute, look-back, start, privacy, about, contact, support, demo, faq,
 * check-your-ai, how-we-test, data-flow, chatgpt and pr-review, plus miss when GRILL_MISS=1. The writePage calls are the list:
 * this comment is not.
 *
 * site/page.html is a page body (title, styles, markup, script) with no document skeleton, so the
 * same file publishes as a Claude artifact unchanged. This wraps it into a full document with the
 * link-preview tags a shared URL needs, and writes _site/index.html, which Vercel serves.
 *
 * A registered page lands in sitemap.xml, llms.txt and llms-full.txt, and gets a Markdown twin,
 * with no other edit. The build stops when a page does not open with its <title>, or has lost
 * the footer span that carries the live commit. How to add a page: CONTRIBUTING.md, "Add a page".
 *
 *   node scripts/build-site.mjs        # writes _site/index.html, a Markdown twin for every public page, llms.txt, llms-full.txt, and 404.md
 */
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { billingMode, couponId, starterAllowanceUsd } from "../api/_pro.mjs";
import { analyticsSnippet } from "./siteAnalytics.mjs";
import { renderContributorEntries } from "./contributorsCore.mjs";
import { INDEXNOW_KEY } from "./indexnow.mjs";
import { withRenderedResults } from "./resultsCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "_site");
// The page's own address. Vercel also serves it at grill-by-hold.vercel.app; this says which is canonical.
const SITE_URL = "https://grillyour.ai/";
const GITHUB_URL = "https://github.com/mtangoz/grill";
const TAGLINE = "Grill your AI before you send it to your boss.";
const HOME_TITLE = "Grill: grill your AI before you send it to your boss";
const DESCRIPTION =
  `${TAGLINE} An independent judge that isn't grading its own work argues the case against your plan and names one cheap test. Works with ChatGPT, Claude, Gemini and more.`;
// One schema.org block on the homepage. The description is the meta description above.
// ProductivityApplication is the closer category: Grill challenges a plan before you act.
// Nothing here is an offer, a rating, a review, or a claim the homepage does not already make.
// alternateName is what people search. keywords are product terms already visible on the page.
const SOFTWARE_APPLICATION = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Grill",
  alternateName: ["Grill your AI", "grillyour.ai"],
  url: SITE_URL,
  description: DESCRIPTION,
  keywords: "independent judge",
  applicationCategory: "ProductivityApplication",
  operatingSystem: "Any",
  sameAs: [GITHUB_URL],
};
const jsonLdScript = (data) => {
  const json = JSON.stringify(data, null, 2).replace(/</g, "\\u003c");
  return `<script type="application/ld+json">\n${json}\n</script>`;
};
// /check-your-ai/ is a how-to. The steps are the four checks already on the page.
// The FAQ block restates the three questions already on the page.
const CHECK_YOUR_AI_TITLE = "How to get better decisions from AI | Grill";
const CHECK_YOUR_AI_DESCRIPTION =
  "How to get a better decision from AI: name the assumption, check numbers and names against the source, say what would make it wrong, and pick one cheap test.";
const CHECK_YOUR_AI_HOWTO = {
  "@context": "https://schema.org",
  "@type": "HowTo",
  name: CHECK_YOUR_AI_TITLE,
  url: `${SITE_URL}check-your-ai/`,
  description: CHECK_YOUR_AI_DESCRIPTION,
  step: [
    {
      "@type": "HowToStep",
      position: 1,
      name: "Find the one assumption the whole draft rests on.",
      text: "Find the one assumption the whole draft rests on. Read the recommendation and name the thing that has to be true for it to work. In a made-up memo about moving support to a cheaper outside firm, that thing is the saving surviving the handover. If it is shaky, the rest of the draft is shaky too.",
    },
    {
      "@type": "HowToStep",
      position: 2,
      name: "Check every number and every name against the source.",
      text: "Check every number and every name against the source. Open the file, the email, or the page the draft used, and find each figure and each name there. If it is not in the source, take it out or mark it as not checked.",
    },
    {
      "@type": "HowToStep",
      position: 3,
      name: "Ask what would make the recommendation wrong.",
      text: "Ask what would make the recommendation wrong. Say it in one plain line. If you can’t say it, you don’t yet know the risk you are passing on. For the made-up memo, the line might be that the saving disappears once the new firm is doing the work.",
    },
    {
      "@type": "HowToStep",
      position: 4,
      name: "Pick one cheap test you could run before deciding.",
      text: "Pick one cheap test you could run before deciding. A cheap test is a small check you can do soon that would change your mind if it failed. For that same made-up memo, it is a short paid pilot on one queue. Do the test, or say why you are sending the draft without it.",
    },
  ],
};
const CHECK_YOUR_AI_FAQ = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  url: `${SITE_URL}check-your-ai/`,
  mainEntity: [
    {
      "@type": "Question",
      name: "When is an AI draft worth challenging?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Challenge an AI draft when someone is about to act on it. A sure tone is not proof the draft is right. If it names a plan or a next step, check the assumption, the facts, and what would make it wrong.",
      },
    },
    {
      "@type": "Question",
      name: "Why doesn't asking the same AI to double-check work?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "The assistant that wrote the draft is grading its own work. Asking it to double-check leaves the same writer in charge of checking the draft. An independent judge that did not write the draft can argue the other side.",
      },
    },
    {
      "@type": "Question",
      name: "How do you know if an AI-assisted decision held up?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Write down the decision, the key assumption, and what would prove it wrong, then look back later at what happened. If the thing that would prove it wrong happened, it did not hold up. The look-back page is for that later check.",
      },
    },
  ],
};
// /pr-review/ is the GitHub Action. DeveloperApplication is the closer category.
const PR_REVIEW_TITLE = "Grill pull request review | Grill";
const PR_REVIEW_DESCRIPTION =
  "An independent judge that isn't grading its own work posts one advisory comment on risky pull requests. The check stays green and does not block a merge.";
const PR_REVIEW_APPLICATION = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: PR_REVIEW_TITLE,
  url: `${SITE_URL}pr-review/`,
  description: PR_REVIEW_DESCRIPTION,
  applicationCategory: "DeveloperApplication",
  operatingSystem: "Any",
  sameAs: [GITHUB_URL],
};
// The pitchfork mark. Sizes are generated from the owner's logo into site/brand/ and copied to _site/brand/.
// Google's favicon service, which Claude's connector list uses for a custom connector's icon, only
// takes an icon whose size is a multiple of 48px, so the 192px one is declared too.
const ICONS = [
  '<link rel="icon" href="/favicon.ico" sizes="any">',
  '<link rel="icon" type="image/png" sizes="32x32" href="/brand/favicon-32.png">',
  '<link rel="icon" type="image/png" sizes="192x192" href="/brand/icon-192.png">',
  '<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">',
];
const OG_IMAGE = `${SITE_URL}brand/og-image.png`;
// Attribute values, same escapes as the miss page's option labels.
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// The public page, as Markdown, for an agent that sends Accept: text/markdown.
// Headings, paragraphs, lists and links stay. Nav chrome and styles go. Nothing new is written.
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const INLINE_TAGS = new Set(["a", "strong", "b", "em", "i", "code", "span", "small", "br", "abbr", "sub", "sup", "img", "input", "button", "wbr"]);

function decodeEntities(value) {
  return String(value)
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function parseAttrs(raw) {
  const attrs = {};
  for (const match of raw.matchAll(/([^\s=\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+)))?/g)) {
    attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

function parseHtml(html) {
  let i = 0;
  function parseNodes(stopTag) {
    const nodes = [];
    while (i < html.length) {
      if (html.startsWith("<!--", i)) {
        const end = html.indexOf("-->", i);
        i = end === -1 ? html.length : end + 3;
        continue;
      }
      if (html[i] !== "<") {
        const next = html.indexOf("<", i);
        const text = html.slice(i, next === -1 ? html.length : next);
        if (text) nodes.push({ type: "text", text });
        i = next === -1 ? html.length : next;
        continue;
      }
      if (html.startsWith("</", i)) {
        const gt = html.indexOf(">", i);
        const tag = html.slice(i + 2, gt === -1 ? html.length : gt).trim().toLowerCase().split(/[^a-z0-9:-]/)[0];
        i = gt === -1 ? html.length : gt + 1;
        if (!stopTag || tag === stopTag) return nodes;
        continue;
      }
      const gt = html.indexOf(">", i);
      if (gt === -1) break;
      const raw = html.slice(i + 1, gt);
      i = gt + 1;
      const tag = (raw.match(/^[a-zA-Z0-9:-]+/) || [""])[0].toLowerCase();
      const attrs = parseAttrs(raw.slice(tag.length).replace(/\/\s*$/, ""));
      const children = /\/\s*$/.test(raw) || VOID_TAGS.has(tag) ? [] : parseNodes(tag);
      nodes.push({ type: "el", tag, attrs, children });
    }
    return nodes;
  }
  return parseNodes(null);
}

function classList(el) {
  return (el.attrs.class || "").split(/\s+/).filter(Boolean);
}

function skipped(el) {
  if (["script", "style", "nav", "noscript"].includes(el.tag)) return true;
  if (classList(el).includes("top")) return true;
  return Object.hasOwn(el.attrs, "hidden");
}

function absoluteUrl(href) {
  if (!href) return "";
  if (/^(https?:|mailto:)/i.test(href)) return href;
  if (href.startsWith("/")) return `https://grillyour.ai${href}`;
  if (href.startsWith("#")) return `https://grillyour.ai/${href}`;
  return href;
}

function inline(nodes) {
  let out = "";
  for (const node of nodes) {
    const piece = node.type === "text" ? decodeEntities(node.text) : inlineEl(node);
    if (!piece) continue;
    if (out && !/\s$/.test(out) && node.type === "el" && /^[[(*A-Za-z0-9]/.test(piece)) out += " ";
    out += piece;
  }
  return out.replace(/[ \t]*\n[ \t]*/g, "\n").replace(/[ \t]{2,}/g, " ").trim();
}

function inlineEl(node) {
  if (node.type !== "el" || skipped(node)) return "";
  if (node.tag === "br") return "\n";
  if (node.tag === "a") {
    const text = inline(node.children);
    const href = absoluteUrl(node.attrs.href || "");
    if (!text) return "";
    return href ? `[${text}](${href})` : text;
  }
  if (node.tag === "strong" || node.tag === "b") {
    const text = inline(node.children);
    return text ? `**${text}**` : "";
  }
  if (node.tag === "em" || node.tag === "i") {
    const text = inline(node.children);
    return text ? `*${text}*` : "";
  }
  if (node.tag === "code") {
    const text = inline(node.children);
    if (!text) return "";
    const fence = text.includes("`") ? "``" : "`";
    return `${fence}${text}${fence}`;
  }
  if (node.tag === "img") return node.attrs.alt?.trim() || "";
  if (node.tag === "input") return node.attrs.value?.trim() || "";
  if (classList(node).includes("who") || classList(node).includes("k")) {
    const text = inline(node.children);
    return text ? `${text}\n` : "";
  }
  return inline(node.children);
}

function rawText(nodes) {
  let out = "";
  for (const node of nodes) {
    if (node.type === "text") out += decodeEntities(node.text);
    else if (!skipped(node)) out += rawText(node.children);
  }
  return out;
}

function renderList(el, ordered) {
  const items = [];
  for (const child of el.children) {
    if (child.type !== "el" || child.tag !== "li" || skipped(child)) continue;
    const body = renderItem(child).replace(/\n/g, "\n  ");
    items.push(`${ordered ? `${items.length + 1}. ` : "- "}${body}`);
  }
  return items.join("\n");
}

function renderItem(li) {
  const parts = [];
  let inlineBuf = [];
  const flush = () => {
    const text = inline(inlineBuf);
    inlineBuf = [];
    if (text) parts.push(text);
  };
  for (const child of li.children) {
    if (child.type === "text" || (child.type === "el" && INLINE_TAGS.has(child.tag))) inlineBuf.push(child);
    else {
      flush();
      const block = renderBlock(child).trim();
      if (block) parts.push(block);
    }
  }
  flush();
  return parts.filter(Boolean).join("\n\n");
}

function fence(text) {
  const tick = text.includes("```") ? "````" : "```";
  return `${tick}\n${text.replace(/\n$/, "")}\n${tick}`;
}

function renderBlock(node) {
  if (node.type === "text") {
    const text = decodeEntities(node.text).replace(/\s+/g, " ").trim();
    return text ? `\n\n${text}` : "";
  }
  if (skipped(node)) return "";
  const tag = node.tag;
  if (/^h[1-6]$/.test(tag)) return `\n\n${"#".repeat(Number(tag[1]))} ${inline(node.children)}`;
  if (tag === "p" || tag === "label" || tag === "summary") {
    const text = inline(node.children);
    return text ? `\n\n${text}` : "";
  }
  if (tag === "ul" || tag === "ol") return `\n\n${renderList(node, tag === "ol")}`;
  if (tag === "pre") return `\n\n${fence(rawText(node.children).replace(/\n$/, ""))}`;
  if (tag === "blockquote") {
    const inner = renderBlocks(node.children).trim();
    return inner ? `\n\n${inner.split("\n").map((line) => `> ${line}`).join("\n")}` : "";
  }
  if (tag === "textarea") {
    const text = rawText(node.children).trim();
    const hint = node.attrs.placeholder?.trim() || "";
    const parts = [text, hint && hint !== text ? hint : ""].filter(Boolean);
    return parts.length ? `\n\n${parts.join("\n\n")}` : "";
  }
  if (tag === "select") {
    const options = [];
    const walk = (nodes) => {
      for (const child of nodes) {
        if (child.type !== "el" || skipped(child)) continue;
        if (child.tag === "option") {
          const text = inline(child.children);
          if (text) options.push(text);
        } else walk(child.children);
      }
    };
    walk(node.children);
    return options.length ? `\n\n${options.map((option) => `- ${option}`).join("\n")}` : "";
  }
  if (tag === "li") return "";
  if (tag === "br") return "\n";
  if (tag === "hr") return "\n\n---";
  if (tag === "input") {
    const value = node.attrs.value?.trim();
    return value ? `\n\n${value}` : "";
  }
  if (tag === "button") {
    const text = inline(node.children);
    return text ? `\n\n${text}` : "";
  }
  if (tag === "img") {
    const alt = node.attrs.alt?.trim();
    return alt ? `\n\n${alt}` : "";
  }
  if (INLINE_TAGS.has(tag) || tag === "span" || tag === "small") {
    const text = inline([node]);
    return text ? `\n\n${text}` : "";
  }
  return renderBlocks(node.children);
}

function renderBlocks(nodes) {
  return nodes.map(renderBlock).join("");
}

function htmlToMarkdown(html) {
  const stripped = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  const body = stripped.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? stripped;
  return `${renderBlocks(parseHtml(body)).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

// Cookieless page counts for the website only, plus PostHog when GRILL_POSTHOG_KEY is set (see
// scripts/siteAnalytics.mjs). Not added to site/page.html itself: that file is also published as a
// Claude artifact, and the Grill tool never loads this script.
const ANALYTICS = analyticsSnippet(process.env);

// The commit this deploy was built from. Vercel builds the site and the server functions from one
// commit, so this is also the code a Grill account in chat runs. Every footer names it, linked to
// the public source. A local build, or anything that isn't a full commit hash, shows nothing.
const LIVE_COMMIT = /^[0-9a-f]{40}$/.test(process.env.VERCEL_GIT_COMMIT_SHA ?? "") ? process.env.VERCEL_GIT_COMMIT_SHA : "";
const MADE_AT = '<span>Made at <a href="https://hold.quest">Hold</a>';
// The commit goes in by replacing that span. A page without it would ship with no commit and no
// error, so the build stops instead, on a local build as well as on a deploy.
const withLiveCommit = (body, label) => {
  if (!body.includes(MADE_AT)) throw new Error(`${label} must keep the footer span ${MADE_AT}</span>: the live commit is written into it`);
  return LIVE_COMMIT
    ? body.replace(
        MADE_AT,
        `<span>Live commit <a href="https://github.com/mtangoz/grill/commit/${LIVE_COMMIT}">${LIVE_COMMIT.slice(0, 7)}</a> · Made at <a href="https://hold.quest">Hold</a>`,
      )
    : body;
};

const page = readFileSync(join(ROOT, "site/page.html"), "utf8");
const headFor = ({ description, url, title = "Grill" }) => {
  const safeTitle = esc(title);
  // Escaped like the title, so a quote or an ampersand in a description cannot cut the attribute short.
  const safeDescription = esc(description);
  return [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="theme-color" content="#f7f4ef" media="(prefers-color-scheme: light)">',
    '<meta name="theme-color" content="#161513" media="(prefers-color-scheme: dark)">',
    ...ICONS,
    `<meta name="description" content="${safeDescription}">`,
    `<link rel="canonical" href="${url}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:title" content="${safeTitle}">`,
    `<meta property="og:description" content="${safeDescription}">`,
    '<meta property="og:type" content="website">',
    `<meta property="og:image" content="${OG_IMAGE}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta property="og:image:alt" content="Grill: a pitchfork mark and the words Grill your AI before you send it to your boss. A second opinion before you decide. grillyour.ai">',
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${safeTitle}">`,
    `<meta name="twitter:image" content="${OG_IMAGE}">`,
    "<style>body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>",
  ].join("\n");
};

// Pages other than home open with <title>…</title>. The preview title is that text.
function openingTitle(source, label) {
  const tag = source.match(/^<title>[^<]*<\/title>/)?.[0];
  if (!tag) throw new Error(`${label} must open with its <title>`);
  return { tag, text: tag.slice("<title>".length, -"</title>".length) };
}

// The page opens with its <title>, font links and <style>; those belong in <head>, where link
// previews and search engines read them. Everything after the first </style> is the body.
const cut = page.indexOf("</style>");
if (cut === -1) throw new Error("site/page.html must open with its <title>, links and <style>");
const pageHead = page.slice(0, cut + "</style>".length);
const pageBody = page.slice(cut + "</style>".length);
const doc = (head, title, body, label) =>
  `<!doctype html>\n<html lang="en">\n<head>\n${head}\n${title}\n</head>\n<body>${withLiveCommit(body, label)}\n${ANALYTICS}\n</body>\n</html>\n`;

// The offer, the paywall and the launch-list form are build-time switches.
// GRILL_PRO_COUPON set means 50% off is on the page. GRILL_PRO_BILLING=subscription shows
// the paid plans. GRILL_PRO_NOTIFY=1 keeps the launch-list form and removes the starter-key
// button. Unset strips those attributes even if the source had them.
function notifyOn(env) {
  const value = typeof env.GRILL_PRO_NOTIFY === "string" ? env.GRILL_PRO_NOTIFY.trim().toLowerCase() : "";
  return value === "1" || value === "true" || value === "on" || value === "yes";
}

function stripClass(html, className) {
  const re = new RegExp(`\\n[ \\t]*<(div|p)\\b[^>]*\\bclass="[^"]*\\b${className}\\b[^"]*"[^>]*>[\\s\\S]*?<\\/\\1>`);
  const next = html.replace(re, "");
  if (next === html) throw new Error(`site build could not find .${className}`);
  return next;
}

if (!/<main\b[^>]*\bid="top"/.test(pageBody)) throw new Error('site/page.html must contain <main id="top">');
let homeBody = pageBody;
const mainAttrs = ['id="top"'];
if (notifyOn(process.env)) mainAttrs.push("data-notify");
if (couponId(process.env)) mainAttrs.push("data-offer");
if (billingMode(process.env) === "subscription") mainAttrs.push('data-billing="subscription"');
homeBody = homeBody.replace(/<main\b[^>]*>/, `<main ${mainAttrs.join(" ")}>`);
const starterLabel = `$${starterAllowanceUsd(process.env).toFixed(2)}`;
if (homeBody.includes('class="starter-amount"')) {
  homeBody = homeBody.replace(/(<span class="starter-amount">)[^<]*/, (match, open) => open + starterLabel);
}
// Pro checkout and the launch list live on /pricing. Strip them here only if a homepage still has that section.
if (homeBody.includes('id="pro"')) {
  if (notifyOn(process.env)) {
    homeBody = stripClass(homeBody, "starter");
    homeBody = stripClass(homeBody, "accounts-line");
  } else {
    homeBody = stripClass(homeBody, "notify");
    homeBody = stripClass(homeBody, "notify-line");
  }
}

/** The text of every file this build has written, by path. */
const builtText = new Map();

/**
 * Write one built file whole. The text goes to a scratch file beside the target, and the
 * scratch file is then renamed over it. A rename swaps the file in one step, so anything that
 * reads _site while a build runs gets the file as it was or as it now is, never an empty or
 * half-written one. The tests need this: several test files build into _site at the same time
 * and read it back. If the swap cannot be made, the file is written in place.
 *
 * The text is also kept, so a later step of this build reads its own page and not the folder,
 * where another build may have put a page of its own since.
 */
function writeBuilt(path, text) {
  builtText.set(path, text);
  const scratch = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(scratch, text);
    renameSync(scratch, path);
  } catch {
    rmSync(scratch, { force: true });
    writeFileSync(path, text);
  }
}

mkdirSync(OUT, { recursive: true });
cpSync(join(ROOT, "site/brand"), join(OUT, "brand"), { recursive: true });
cpSync(join(ROOT, "site/brand/favicon.ico"), join(OUT, "favicon.ico"));
writeBuilt(
  join(OUT, "index.html"),
  doc(headFor({ description: DESCRIPTION, url: SITE_URL, title: HOME_TITLE }), `${pageHead}\n${jsonLdScript(SOFTWARE_APPLICATION)}`, homeBody, "site/page.html"),
);
// Every public page. The sitemap and /llms.txt both read this list, so a new page lands in both.
// Google has to crawl the home page before its favicon service knows the icon; until then Claude
// shows a letter in place of the logo.
const publicPages = [];
function addPublicPage({ url, name, blurb }) {
  if (!url || !name || !blurb) throw new Error("a public page needs a url, a name and a one-line blurb");
  if (/[\r\n]/.test(blurb)) throw new Error(`blurb for ${url} must be one line`);
  publicPages.push({ url, name, blurb });
}
addPublicPage({
  url: SITE_URL,
  name: "Home",
  blurb: "Get the strongest case against your plan from an independent judge that isn't grading its own work, right in the chat you already use. Then you decide.",
});

// Other pages are a <title> and a body; they borrow the main page's styles.
const style = pageHead.slice(pageHead.indexOf("<style>"));
function withContributorEntries(source) {
  const marker = "<!-- CONTRIBUTORS -->";
  if (source.split(marker).length !== 2) throw new Error("site/contribute.html must include <!-- CONTRIBUTORS --> once");
  const entries = JSON.parse(readFileSync(join(ROOT, "data/contributors.json"), "utf8"));
  return source.replace(marker, () => renderContributorEntries(entries));
}

// /how-we-test/ shows data/results.json, the public counts-only file. The page has one marker,
// and scripts/resultsCore.mjs renders what takes its place. The build stops when the marker is
// not there exactly once, and when the file breaks any rule of its shape.
function withResults(source) {
  const results = JSON.parse(readFileSync(join(ROOT, "data/results.json"), "utf8"));
  return withRenderedResults(source, results);
}

function writePage(file, { description, url, outDir, name, blurb, jsonLd }) {
  let source = readFileSync(join(ROOT, "site", file), "utf8");
  if (file === "contribute.html") source = withContributorEntries(source);
  if (file === "how-we-test.html") source = withResults(source);
  const title = openingTitle(source, `site/${file}`);
  mkdirSync(join(OUT, outDir), { recursive: true });
  addPublicPage({ url, name, blurb });
  const jsonLdBlocks = jsonLd == null ? [] : [].concat(jsonLd);
  const titleBlock = jsonLdBlocks.length ? `${title.tag}\n${jsonLdBlocks.map(jsonLdScript).join("\n")}` : title.tag;
  writeBuilt(
    join(OUT, outDir, "index.html"),
    doc(headFor({ description, url, title: title.text }), `${titleBlock}\n${style}`, source.slice(title.tag.length), `site/${file}`),
  );
}
writePage("terms.html", {
  description: "Grill terms, in plain words.",
  url: `${SITE_URL}terms/`,
  outDir: "terms",
  name: "Terms",
  blurb: "Grill terms. Short and plain.",
});
writePage("contribute.html", {
  description: "How to improve Grill.",
  url: `${SITE_URL}contribute/`,
  outDir: "contribute",
  name: "Contribute",
  blurb: "Grill is open source. If you'd like a change, you can make it.",
});
writePage("look-back.html", {
  description: "Turn a judge's answer into a decision record, and look back on how it turned out. Nothing is stored.",
  url: `${SITE_URL}look-back/`,
  outDir: "look-back",
  name: "Look back",
  blurb: "For the copy-and-paste route. Turn the judge's answer into a decision record, then come back and say what happened. Nothing is sent and nothing is stored.",
});
writePage("start.html", {
  description: "Pick your AI, then connect Grill and paste one message.",
  url: `${SITE_URL}start/`,
  outDir: "start",
  name: "Start",
  blurb: "Pick your AI, then connect.",
});
writePage("privacy.html", {
  description: "What Grill sends, what it counts, and what it never keeps.",
  url: `${SITE_URL}privacy/`,
  outDir: "privacy",
  name: "Privacy",
  blurb: "The free tool has no account. Grill keeps a grill from it only when you send that one. Grill in chat keeps your account, a 15-minute encrypted copy of each grill that gets a verdict, and a log and counts of your use. It keeps a record of a decision only if you say yes, encrypted, and you can delete it.",
});
writePage("about.html", {
  description: "Hear the strongest case against your plan, then decide for yourself. Grill is made by Hold.",
  url: `${SITE_URL}about/`,
  outDir: "about",
  name: "About",
  blurb: "Hear the strongest case against your plan, then decide for yourself. Grill is made by Hold.",
});
writePage("contact.html", {
  description: "Write to support@grillyour.ai for your account, sign-in, privacy, or deleting your data.",
  url: `${SITE_URL}contact/`,
  outDir: "contact",
  name: "Contact",
  blurb: "Write to support@grillyour.ai for your account, sign-in, privacy, or deleting your data.",
});
writePage("support.html", {
  description: "Write to support@grillyour.ai. How to delete your data, and links to the FAQ, terms and privacy.",
  url: `${SITE_URL}support/`,
  outDir: "support",
  name: "Support",
  blurb: "Write to support@grillyour.ai. How to delete your data.",
});
writePage("demo.html", {
  description: "Four made-up decisions, and what Grill said about each.",
  url: `${SITE_URL}demo/`,
  outDir: "demo",
  name: "Demo",
  blurb: "Four made-up decisions, and what Grill said about each.",
});
writePage("faq.html", {
  description: "Plain answers: how Grill differs from a pre-mortem, a decision matrix, asking the same AI again, and a crux finder. Where it works, and what has not been measured yet.",
  url: `${SITE_URL}faq/`,
  outDir: "faq",
  name: "FAQ",
  blurb: "How Grill differs from a pre-mortem, a decision matrix, asking the same AI again, and a crux finder. Where it works, and what has not been measured yet.",
});
writePage("check-your-ai.html", {
  description: "How to get a better decision from AI: name the assumption, check numbers and names against the source, say what would make it wrong, and pick one cheap test.",
  url: `${SITE_URL}check-your-ai/`,
  outDir: "check-your-ai",
  name: "How to get better decisions from AI",
  blurb: "The guide to getting a better decision from AI: four quick checks before you act on an AI draft.",
  jsonLd: [CHECK_YOUR_AI_HOWTO, CHECK_YOUR_AI_FAQ],
});
writePage("chatgpt.html", {
  description: "Add the Grill plugin to ChatGPT and get the strongest case against your plan from an independent judge that isn't grading its own work. Then you decide.",
  url: `${SITE_URL}chatgpt/`,
  outDir: "chatgpt",
  name: "Grill in ChatGPT",
  blurb: "Add the Grill plugin to ChatGPT. An independent judge that isn't grading its own work gives the strongest case against your plan. Then you decide.",
});
writePage("pr-review.html", {
  description: "An independent judge that isn't grading its own work posts one advisory comment on risky pull requests. The check stays green and does not block a merge.",
  url: `${SITE_URL}pr-review/`,
  outDir: "pr-review",
  name: "Grill pull request review",
  blurb: "Posts one advisory comment on a risky pull request. It adds no labels, the check stays green, and it does not block a merge.",
  jsonLd: PR_REVIEW_APPLICATION,
});
// The description, the blurb and so the llms.txt line open with the independent judge and the published counts.
writePage("how-we-test.html", {
  description: "An independent judge that isn't grading its own work. Catch and false-alarm counts from the latest published check, with caveats.",
  url: `${SITE_URL}how-we-test/`,
  outDir: "how-we-test",
  name: "How Grill tests its judge",
  blurb: "An independent judge that isn't grading its own work. Catch and false-alarm counts from the latest published weekly check, with caveats. Whether that judge catches more than the same model starting fresh is not a claim Grill makes.",
});
// /data-flow/ says where a decision goes on each route, and what is kept and for how long.
// scripts/dataFlow.test.mjs holds its whole text and checks its numbers against the code.
writePage("data-flow.html", {
  description: "Where your decision goes when you grill it, who sees it, and what Grill keeps and for how long, route by route.",
  url: `${SITE_URL}data-flow/`,
  outDir: "data-flow",
  name: "Where your decision goes",
  blurb: "Route by route: what leaves your assistant when you grill a decision, who sees it, and what Grill keeps and for how long.",
});
// The miss page is built only when GRILL_MISS=1, the same switch that opens /miss/send. Its fields
// and its in-browser check come from scripts/missCore.mjs, the module the server checks with.
if (process.env.GRILL_MISS === "1") {
  const core = await import("./missCore.mjs");
  const fields = Object.entries(core.MISS_CHOICES)
    .map(([key, values]) => {
      const options = values.map((v) => `      <option value="${v}">${esc(core.MISS_LABELS[key][v])}</option>`).join("\n");
      return `    <label for="miss-${key}">${esc(core.MISS_QUESTIONS[key])}</label>\n    <select id="miss-${key}" name="${key}" required>\n      <option value="">Choose one</option>\n${options}\n    </select>`;
    })
    .join("\n");
  const inlined = readFileSync(join(ROOT, "scripts/missCore.mjs"), "utf8").replace(/^export /gm, "");
  const source = readFileSync(join(ROOT, "site/miss.html"), "utf8")
    .replace("<!-- MISS_FIELDS -->", fields)
    .replace("/* MISS_CORE */", () => inlined);
  const title = openingTitle(source, "site/miss.html");
  mkdirSync(join(OUT, "miss"), { recursive: true });
  addPublicPage({
    url: `${SITE_URL}miss/`,
    name: "Share a miss",
    blurb: "Share a miss, not your decision. When AI got a decision wrong, tell Grill how it went wrong.",
  });
  writeBuilt(
    join(OUT, "miss", "index.html"),
    doc(headFor({ description: "Share how AI got a decision wrong, without the decision.", url: `${SITE_URL}miss/`, title: title.text }), `${title.tag}\n${style}`, source.slice(title.tag.length), "site/miss.html"),
  );
}
writeBuilt(join(OUT, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\n`);
// IndexNow's public key file, at the site root. The body is the key. A trailing newline is allowed.
// text/plain comes from the vercel.json route. Not a page, so it is not added to publicPages.
writeBuilt(join(OUT, `${INDEXNOW_KEY}.txt`), `${INDEXNOW_KEY}\n`);
// OpenAI's public domain-verification token. The body is these bytes and nothing else:
// no newline, and text/plain comes from the vercel.json route for this path.
mkdirSync(join(OUT, ".well-known"), { recursive: true });
writeBuilt(join(OUT, ".well-known", "openai-apps-challenge"), "qUFqSGmOG8CWwJUnLKQuZ-6pUmSzTgCZRDsib-tA2j0");
const GLAMA_CLAIM = '{"$schema":"https://glama.ai/mcp/schemas/connector.json","claim":"glama_claim_u8q92pgpzX_SmH4dkc5wJaj5Jr9LQBxK"}';
// Glama's connector claim for the hosted /mcp server. The body is this JSON and nothing else:
// no newline, and application/json comes from the vercel.json route for this path, which
// answers before the /mcp rewrite and its OAuth discovery. Not a page, so not in publicPages.
mkdirSync(join(OUT, "mcp", ".well-known"), { recursive: true });
writeBuilt(join(OUT, "mcp", ".well-known", "glama.json"), GLAMA_CLAIM);
const SERVER_CARD =
  '{"serverInfo":{"name":"grill","title":"Grill","version":"0.2.0"},' +
  '"description":"Grill your decisions: an independent judge that isn\'t grading its own work argues the strongest case against a decision or forecast. Sign-in uses OAuth.",' +
  '"transport":{"type":"streamable-http","url":"https://grillyour.ai/mcp"},' +
  '"authentication":{"required":true,"schemes":["oauth2"]}}';
// The MCP server card that scanners such as Smithery read. One fixed string, no newline. The
// name, title and version are what hosted /mcp reports on initialize. application/json comes
// from the vercel.json route for this path, which serves this file before any function runs,
// so there is no auth and no redirect. Not a page, so not in publicPages.
mkdirSync(join(OUT, ".well-known", "mcp"), { recursive: true });
writeBuilt(join(OUT, ".well-known", "mcp", "server-card.json"), SERVER_CARD);
writeBuilt(
  join(OUT, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${publicPages.map((p) => `  <url><loc>${p.url}</loc></url>`).join("\n")}\n</urlset>\n`,
);
// llmstxt.org: a short plain-text brief for agents. The page links are publicPages, same as the sitemap.
// The "when" lines are sentences already on the homepage. index.md is a separate brief and stays as it is.
function faqForAgents(html) {
  const main = html.slice(html.indexOf("<h1>"), html.indexOf('class="footer"'));
  const lines = ["## FAQ", ""];
  for (const token of main.matchAll(/<h2>([\s\S]*?)<\/h2>|<p class="note">([\s\S]*?)<\/p>/g)) {
    const raw = (token[1] ?? token[2] ?? "").replace(/<[^>]+>/g, "");
    const text = decodeEntities(raw).replace(/\s+/g, " ").trim();
    if (!text) continue;
    lines.push(token[1] != null ? `### ${text}` : text, "");
  }
  return lines.join("\n");
}
const FAQ_FOR_AGENTS = faqForAgents(readFileSync(join(ROOT, "site/faq.html"), "utf8"));
const WHEN_TO_USE = [
  "Grill your AI before you send it to your boss.",
  "Get the strongest case against your plan from an independent judge that isn't grading its own work, right in the chat you already use.",
  "Then you decide.",
];
// Shared by llms.txt and llms-full.txt so the two files cannot drift on the opening.
const LLMS_HEADER = [
  "# Grill",
  "",
  "> Grill your AI before you send it to your boss. An independent judge that isn't grading its own work gives the strongest case against a decision. When Grill can tell which AI wrote the plan, the judge is from a different company.",
  "",
  "Anyone can sign up and connect Grill to the AI they use at https://grillyour.ai/mcp.",
  "",
  "In Claude, open Customize → Connectors → Add custom connector and paste https://grillyour.ai/mcp. Asking Claude in a chat to connect it does not work.",
  "",
  "## When to use Grill",
  "",
  ...WHEN_TO_USE.map((line) => `- ${line}`),
  "",
  "The guide to getting a better decision from AI is at https://grillyour.ai/check-your-ai/.",
];
writeBuilt(
  join(OUT, "llms.txt"),
  [
    ...LLMS_HEADER,
    "",
    "The full text of the public pages is at https://grillyour.ai/llms-full.txt.",
    "",
    "## Pages",
    "",
    ...publicPages.map((p) => `- [${p.name}](${p.url}): ${p.blurb}`),
    `- [GitHub](${GITHUB_URL}): The code, the tests and the judge prompt.`,
    "",
    FAQ_FOR_AGENTS,
  ].join("\n"),
);
// Every other public page: the same words as its HTML, minus the nav chrome and styles.
// A new page added to publicPages is covered here without a hand-written twin. The homepage
// brief below stays as it is: that is the Markdown agents already fetch for /.
for (const p of publicPages) {
  if (p.url === SITE_URL) continue;
  const rel = p.url.slice(SITE_URL.length);
  const html = builtText.get(join(OUT, rel, "index.html"));
  if (html === undefined) throw new Error(`no page was built for ${p.url}, so it cannot get a Markdown twin`);
  const md = htmlToMarkdown(html);
  writeBuilt(join(OUT, rel, "index.md"), md);
}
// Same words as the homepage, for an agent that sends Accept: text/markdown. vercel.json
// routes / to this file only for that header. Nothing here is a new claim.
writeBuilt(
  join(OUT, "index.md"),
  [
    "# Grill your AI before you send it to your boss.",
    "",
    "Get the strongest case against your plan from an independent judge that isn't grading its own work, right in the chat you already use. Then you decide.",
    "",
    "[Add Grill to ChatGPT or Claude](https://grillyour.ai/start/)",
    "",
    "5 free checks for a new account. No card.",
    "",
    "Before",
    "",
    "Your AI agrees with your plan. A flaw can slip through.",
    "",
    "After",
    "",
    "An independent judge names the case against it, before you send it.",
    "",
    "Example (made up)",
    "",
    "Shaky. It assumes the 30% saving survives handover and rework, and nothing in the memo checks that. Cheap test: ask the firm for a two-week paid pilot on one queue and compare cost per resolved ticket.",
    "",
    "[Grill only uses your decisions to give you a verdict and your later look-backs. We don't read them, share them or use them for anything else, so we can't learn what's working unless you tell us.](https://grillyour.ai/terms)",
    "",
    "[Where your decision goes →](https://grillyour.ai/data-flow/)",
    "",
    "[Pricing](https://grillyour.ai/pricing) · [Demo](https://grillyour.ai/demo/) · [Guide](https://grillyour.ai/check-your-ai/) · [PR review](https://grillyour.ai/pr-review/)",
    "",
    "[llms.txt](https://grillyour.ai/llms.txt)",
    "",
  ].join("\n"),
);
// One file with the Markdown twins of the registered public pages. The homepage twin is the
// summary, then the check-your-ai guide, then the rest. Miss and 404 stay out, even when
// GRILL_MISS=1 builds /miss/. vercel.json already serves a root .txt as a static file.
function markdownTwin(page) {
  const path = page.url === SITE_URL ? join(OUT, "index.md") : join(OUT, page.url.slice(SITE_URL.length), "index.md");
  const md = builtText.get(path);
  if (md === undefined) throw new Error(`no Markdown twin for ${page.url}, so llms-full.txt cannot include it`);
  return md;
}
const llmsFullHome = publicPages.find((page) => page.url === SITE_URL);
const llmsFullGuide = publicPages.find((page) => page.url === `${SITE_URL}check-your-ai/`);
if (!llmsFullHome || !llmsFullGuide) throw new Error("llms-full.txt needs the homepage and the check-your-ai guide");
const llmsFullPages = [
  llmsFullHome,
  llmsFullGuide,
  ...publicPages.filter((page) => page !== llmsFullHome && page !== llmsFullGuide && page.url !== `${SITE_URL}miss/`),
];
writeBuilt(
  join(OUT, "llms-full.txt"),
  `${LLMS_HEADER.join("\n")}\n\n${llmsFullPages.map((page) => `${page.url}\n\n${markdownTwin(page).trim()}`).join("\n\n---\n\n")}\n`,
);
writeBuilt(
  join(OUT, "404.md"),
  [
    "# This page doesn’t exist",
    "",
    "This page doesn’t exist.",
    "",
    "- [llms.txt](https://grillyour.ai/llms.txt)",
    "- [sitemap.xml](https://grillyour.ai/sitemap.xml)",
    "",
  ].join("\n"),
);
console.log(`built _site/index.html and the terms, contribute, look-back, start, privacy and demo pages, plus about, contact, support, faq, check-your-ai, how-we-test, data-flow, chatgpt and pr-review${process.env.GRILL_MISS === "1" ? " and _site/miss/index.html" : ""}, plus llms.txt and llms-full.txt`);
