import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const baseUrl = new URL("https://sawad.framer.website/");
const rootDir = process.cwd();
const rawHtmlPath = path.join(rootDir, "index.raw.html");
const maxResources = 1000;
const framerSiteId = "4NvJ7gAEhlQeY6Fifi8v9t";

const allowedAssetHosts = new Set([
  "sawad.framer.website",
  "framerusercontent.com",
  "fonts.gstatic.com",
  "fonts.googleapis.com",
]);

const assetExtensions = new Set([
  ".html",
  ".css",
  ".js",
  ".mjs",
  ".json",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".ico",
  ".avif",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".mp4",
  ".webm",
  ".mov",
  ".framercms",
  ".wasm",
]);

const textTypes = [
  "text/",
  "application/javascript",
  "application/json",
  "application/x-javascript",
  "image/svg+xml",
];

const manifest = [];
const seen = new Set();
const urlToLocal = new Map();
const queue = [];

function decodeCommonEscapes(value) {
  return value
    .replaceAll("\\/", "/")
    .replaceAll("\\u002F", "/")
    .replaceAll("\\u002f", "/")
    .replaceAll("&amp;", "&");
}

function normalizeCandidate(candidate, fromUrl) {
  if (!candidate) return null;
  let value = decodeCommonEscapes(String(candidate).trim());
  value = value.replace(/^['"]|['"]$/g, "");
  value = value.replace(/[`}\]),;]+$/g, "");
  if (!value || value.startsWith("#")) return null;
  if (/^(mailto|tel|javascript|data|blob):/i.test(value)) return null;

  try {
    if (value.startsWith("//")) {
      value = `${baseUrl.protocol}${value}`;
    }
    const resolved = new URL(value, fromUrl || baseUrl);
    resolved.hash = "";
    if (!/^https?:$/.test(resolved.protocol)) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function looksFetchable(urlString) {
  const url = new URL(urlString);
  const decodedPathname = decodeURIComponent(url.pathname);
  if (/[`"{},]|https?:/i.test(decodedPathname) || url.href.includes("%60")) return false;

  if (!allowedAssetHosts.has(url.hostname)) return false;

  if (url.hostname === "sawad.framer.website") {
    if (url.pathname === "/") return true;
    if (/^\/(projects|experience|tools|blog)(\/|$)/.test(url.pathname)) return true;

    const ext = path.extname(url.pathname).toLowerCase();
    return assetExtensions.has(ext);
  }

  if (url.hostname === "framerusercontent.com") {
    const ext = path.extname(url.pathname).toLowerCase();
    if (url.pathname.startsWith(`/sites/${framerSiteId}/`)) return assetExtensions.has(ext);
    if (url.pathname.startsWith("/cms/")) return assetExtensions.has(ext);
    if (url.pathname.startsWith("/modules/")) return assetExtensions.has(ext);
    if (url.pathname.startsWith("/images/")) return assetExtensions.has(ext);
    if (url.pathname.startsWith("/assets/")) return assetExtensions.has(ext);
    return false;
  }

  if (url.hostname === "fonts.gstatic.com" || url.hostname === "fonts.googleapis.com") {
    const ext = path.extname(url.pathname).toLowerCase();
    return url.hostname === "fonts.googleapis.com" || assetExtensions.has(ext);
  }

  const ext = path.extname(url.pathname).toLowerCase();
  return assetExtensions.has(ext);
}

function enqueue(urlString, discoveredFrom) {
  const normalized = normalizeCandidate(urlString, discoveredFrom);
  if (!normalized || seen.has(normalized) || !looksFetchable(normalized)) return;
  seen.add(normalized);
  queue.push({ url: normalized, discoveredFrom: discoveredFrom || baseUrl.toString() });
}

function extractUrls(text, fromUrl) {
  const candidates = new Set();

  const framerCmsRe =
    /new URL\(\s*`([^`]+\.framercms)`\s*,\s*`(https:\/\/framerusercontent\.com\/modules\/[^`]+\.js)`\s*\)\.href\.replace\(`\/modules\/`,`\/cms\/`\)/g;
  for (const match of text.matchAll(framerCmsRe)) {
    const resolvedCmsUrl = new URL(match[1], match[2]).href.replace("/modules/", "/cms/");
    candidates.add(resolvedCmsUrl);
  }

  const attrRe = /\b(?:href|src|poster|data-src|data-href)\s*=\s*["']([^"']+)["']/gi;
  for (const match of text.matchAll(attrRe)) candidates.add(match[1]);

  const metaContentUrlRe = /\bcontent\s*=\s*["'](https?:\/\/[^"']+)["']/gi;
  for (const match of text.matchAll(metaContentUrlRe)) candidates.add(match[1]);

  const srcsetRe = /\b(?:srcset|imagesrcset)\s*=\s*["']([^"']+)["']/gi;
  for (const match of text.matchAll(srcsetRe)) {
    for (const part of match[1].split(",")) {
      candidates.add(part.trim().split(/\s+/)[0]);
    }
  }

  const cssUrlRe = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
  for (const match of text.matchAll(cssUrlRe)) candidates.add(match[2]);

  const absoluteRe = /https?:\\?\/\\?\/[^\s"'<>\\)\]}`,;]+/gi;
  for (const match of text.matchAll(absoluteRe)) candidates.add(match[0]);

  const protocolRelativeRe = /(?<!:)\/\/[^\s"'<>\\)\]}`,;]+/g;
  for (const match of text.matchAll(protocolRelativeRe)) candidates.add(match[0]);

  const rootRelativeRe = /["'(]\s*(\/(?:projects|experience|tools|blog)(?:\/[^"'()<>\s]*)?|\/[^"'()<>\s]+\.(?:html|css|js|mjs|json|svg|png|jpe?g|webp|gif|ico|avif|woff2?|ttf|otf|mp4|webm|mov)(?:\?[^"'()<>\s]*)?)/gi;
  for (const match of text.matchAll(rootRelativeRe)) candidates.add(match[1]);

  for (const candidate of candidates) enqueue(candidate, fromUrl);
}

function safeSegment(segment) {
  return decodeURIComponent(segment || "")
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
    .replace(/\s+/g, "-")
    .slice(0, 120) || "_";
}

function localPathFor(urlString, contentType = "") {
  const url = new URL(urlString);
  const queryHash = url.search
    ? `-${createHash("sha1").update(url.search).digest("hex").slice(0, 8)}`
    : "";

  let segments = url.pathname.split("/").filter(Boolean).map(safeSegment);
  if (segments.length === 0) segments = ["index"];

  let last = segments[segments.length - 1];
  let ext = path.extname(last);

  if (!ext) {
    if (contentType.includes("text/html")) ext = ".html";
    else if (contentType.includes("text/css")) ext = ".css";
    else if (contentType.includes("javascript")) ext = ".js";
    else if (contentType.includes("json")) ext = ".json";
    else if (contentType.includes("svg")) ext = ".svg";
    else if (contentType.includes("png")) ext = ".png";
    else if (contentType.includes("jpeg") || contentType.includes("jpg")) ext = ".jpg";
    else if (contentType.includes("webp")) ext = ".webp";
    else if (contentType.includes("woff2")) ext = ".woff2";
    else if (contentType.includes("woff")) ext = ".woff";
    else ext = ".bin";
  }

  if (queryHash) {
    last = `${last.replace(new RegExp(`${ext.replace(".", "\\.")}$`), "")}${queryHash}${ext}`;
    segments[segments.length - 1] = last;
  } else if (!path.extname(last)) {
    segments[segments.length - 1] = `${last}${ext}`;
  }

  return path.join("assets", safeSegment(url.hostname), ...segments);
}

function isTextLike(contentType, urlString) {
  const type = contentType.toLowerCase();
  if (textTypes.some((prefix) => type.startsWith(prefix))) return true;
  const ext = path.extname(new URL(urlString).pathname).toLowerCase();
  return [".html", ".css", ".js", ".mjs", ".json", ".svg"].includes(ext);
}

async function saveUrl(urlString, discoveredFrom) {
  const started = Date.now();
  try {
    const response = await fetch(urlString, {
      redirect: "follow",
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36",
        accept: "*/*",
      },
    });

    const contentType = response.headers.get("content-type") || "";
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const relativePath = localPathFor(response.url || urlString, contentType);
    const fullPath = path.join(rootDir, relativePath);

    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, buffer);

    urlToLocal.set(urlString, relativePath.replaceAll(path.sep, "/"));
    if (response.url && response.url !== urlString) {
      urlToLocal.set(response.url, relativePath.replaceAll(path.sep, "/"));
    }

    manifest.push({
      url: urlString,
      finalUrl: response.url,
      status: response.status,
      ok: response.ok,
      contentType,
      bytes: buffer.length,
      localPath: relativePath.replaceAll(path.sep, "/"),
      discoveredFrom,
      ms: Date.now() - started,
    });

    if (response.ok && isTextLike(contentType, response.url || urlString)) {
      extractUrls(buffer.toString("utf8"), response.url || urlString);
    }
  } catch (error) {
    manifest.push({
      url: urlString,
      status: 0,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      discoveredFrom,
      ms: Date.now() - started,
    });
  }
}

function rewriteHtml(html) {
  let output = html;
  const entries = [...urlToLocal.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [urlString, localPath] of entries) {
    const absolute = urlString;
    const escaped = urlString.replaceAll("/", "\\/");
    output = output.split(absolute).join(localPath);
    output = output.split(escaped).join(localPath.replaceAll("/", "\\/"));
  }
  return output;
}

async function main() {
  await mkdir(path.join(rootDir, "assets"), { recursive: true });

  const html = await readFile(rawHtmlPath, "utf8");
  extractUrls(html, baseUrl.toString());
  enqueue(baseUrl.toString(), "seed");

  for (let index = 0; index < queue.length && manifest.length < maxResources; index += 1) {
    const item = queue[index];
    console.log(`[${index + 1}/${queue.length}] ${item.url}`);
    await saveUrl(item.url, item.discoveredFrom);
  }

  const rewritten = rewriteHtml(html);
  await writeFile(path.join(rootDir, "index.local.html"), rewritten, "utf8");
  await writeFile(path.join(rootDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  await writeFile(
    path.join(rootDir, "url-map.json"),
    JSON.stringify(Object.fromEntries([...urlToLocal.entries()].sort()), null, 2),
    "utf8",
  );

  const failed = manifest.filter((item) => !item.ok);
  console.log(`Saved ${manifest.length} resources. Failed: ${failed.length}.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
