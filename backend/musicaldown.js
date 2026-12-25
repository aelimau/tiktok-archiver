import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const MUSICALDOWN_TIMEOUT_MS = 120000;
const MUSICALDOWN_REFERER = 'https://musicaldown.com/';
const MUSICALDOWN_VIDEO_QUALITIES = ['hd', 'normal', 'watermark'];
const MIN_MEDIA_BYTES = 1000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Python helper that runs the musicaldown.com flow with curl_cffi (Chrome TLS
// impersonation). Modes:
//   page <tiktok_url>                         -> JSON {status, finalUrl, html}
//   download <media_url> <referer> <out_path> -> writes raw bytes to out_path
// The homepage GET, token extraction, and POST share one session so the token
// and the session_data cookie always belong together.
const MUSICALDOWN_SCRIPT = String.raw`
import json
import re
import sys
from curl_cffi import requests

USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36"
IMPERSONATE = "chrome124"
HOME_URL = "https://musicaldown.com/en"
DOWNLOAD_URL = "https://musicaldown.com/download"
VERIFY_URL = "https://musicaldown.com/verify"
TOKEN_RE = re.compile(r"[0-9a-fA-F]{32}")


def fail(message, code=2):
    sys.stderr.write(message + "\n")
    sys.exit(code)


def parse_attrs(tag):
    return dict(re.findall(r'([\w-]+)\s*=\s*"([^"]*)"', tag))


def fetch_page(tiktok_url):
    session = requests.Session(impersonate=IMPERSONATE)
    home = session.get(HOME_URL, headers={
        "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
        "accept-language": "en-GB,en-US;q=0.9,en;q=0.8,de;q=0.7",
        "user-agent": USER_AGENT,
    }, timeout=30)
    if home.status_code != 200:
        fail("musicaldown homepage HTTP " + str(home.status_code))

    # The site no longer ships a token in the form. The page JS gets one from
    # /verify (action=token), then exchanges it for a ticket (action=submit).
    ajax_headers = {
        "X-Requested-With": "XMLHttpRequest",
        "Origin": "https://musicaldown.com",
        "Referer": HOME_URL,
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
    }
    token_resp = session.post(VERIFY_URL, data={"action": "token", "lang": "en"},
                              headers=ajax_headers, timeout=30)
    if token_resp.status_code != 200:
        fail("musicaldown verify (token) HTTP " + str(token_resp.status_code))
    token = token_resp.json().get("token")
    if not token:
        fail("musicaldown verify returned no token")

    submit_resp = session.post(VERIFY_URL, data={
        "action": "submit", "url": tiktok_url, "lang": "en", "token": token,
    }, headers=ajax_headers, timeout=60)
    if submit_resp.status_code == 403:
        # Token expired or rejected: request a fresh one and retry once.
        token_resp = session.post(VERIFY_URL, data={"action": "token", "lang": "en", "retry": "1"},
                                  headers=ajax_headers, timeout=30)
        token = token_resp.json().get("token") if token_resp.status_code == 200 else None
        if not token:
            fail("musicaldown verify (retry token) failed")
        submit_resp = session.post(VERIFY_URL, data={
            "action": "submit", "url": tiktok_url, "lang": "en", "token": token,
        }, headers=ajax_headers, timeout=60)
    if submit_resp.status_code != 200:
        fail("musicaldown verify (submit) HTTP " + str(submit_resp.status_code))
    ticket = submit_resp.json().get("ticket")
    if not ticket:
        fail("musicaldown verify returned no ticket")

    post = session.post(DOWNLOAD_URL, data={
        "url": tiktok_url,
        "lang": "en",
        "token": token,
        "ticket": ticket,
    }, headers={
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
        "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,de;q=0.7",
        "Content-Type": "application/x-www-form-urlencoded",
        "Origin": "https://musicaldown.com",
        "Referer": HOME_URL,
        "Sec-Fetch-Site": "same-origin",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-User": "?1",
        "Sec-Fetch-Dest": "document",
        "Upgrade-Insecure-Requests": "1",
        "User-Agent": USER_AGENT,
    }, timeout=60, allow_redirects=True)
    return {"status": post.status_code, "finalUrl": post.url, "html": post.text}


def download(media_url, referer, output_path):
    response = requests.get(media_url, headers={
        "User-Agent": USER_AGENT,
        "Accept": "*/*",
        "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,de;q=0.7",
        "Accept-Encoding": "identity",
        "Referer": referer,
    }, impersonate=IMPERSONATE, timeout=120, allow_redirects=True)
    if response.status_code >= 400:
        fail("musicaldown media HTTP " + str(response.status_code))
    with open(output_path, "wb") as handle:
        handle.write(response.content)
    sys.stdout.write(json.dumps({"status": response.status_code, "bytes": len(response.content)}))


mode = sys.argv[1] if len(sys.argv) > 1 else ""
if mode == "page" and len(sys.argv) == 3:
    sys.stdout.write(json.dumps(fetch_page(sys.argv[2])))
elif mode == "download" and len(sys.argv) == 5:
    download(sys.argv[2], sys.argv[3], sys.argv[4])
else:
    fail("usage: page <tiktok_url> | download <media_url> <referer> <output_path>")
`;

const spawnBuffer = (command, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    const proc = spawn(command, args, { windowsHide: true });
    const stdout = [];
    const stderr = [];
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error(`${command} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    proc.stdout.on('data', (chunk) => stdout.push(chunk));
    proc.stderr.on('data', (chunk) => stderr.push(chunk));
    proc.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        code,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr).toString('utf8').trim(),
      });
    });
  });

const isMissingCurlCffi = (message) => /curl_cffi|No module named/i.test(message);

// Tries python3 first, then uv (same order as the VSCO helper in providers/vsco.js).
const runCurlCffi = async (args) => {
  const attempts = [
    ['python3', ['-c', MUSICALDOWN_SCRIPT, ...args]],
    ['uv', ['run', '--with', 'curl-cffi', 'python', '-c', MUSICALDOWN_SCRIPT, ...args]],
  ];
  let lastError = new Error('musicaldown helper could not start');

  for (const [command, commandArgs] of attempts) {
    let result;
    try {
      result = await spawnBuffer(command, commandArgs, MUSICALDOWN_TIMEOUT_MS);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      lastError = error;
      continue;
    }
    if (result.code === 0) return result.stdout;

    lastError = new Error(result.stderr || `musicaldown helper failed (code ${result.code})`);
    if (!isMissingCurlCffi(lastError.message)) break;
  }
  throw lastError;
};

const fetchMusicaldownPage = async (tiktokUrl) => {
  const stdout = await runCurlCffi(['page', tiktokUrl]);
  const result = JSON.parse(stdout.toString('utf8'));
  if (result.status !== 200) {
    throw new Error(`musicaldown returned HTTP ${result.status}`);
  }
  if (result.html.includes('Paste a TikTok video URL here')) {
    throw new Error('musicaldown rejected the TikTok URL');
  }
  return result;
};

const decodeHref = (href) => String(href || '').replace(/&amp;/g, '&').trim();

const readAttr = (attrs, name) => {
  const match = attrs.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i'));
  return match ? match[1] : null;
};

// Same rules as step4_extract_and_download in downloader_photo.py.
export const parseVideoLinks = (html) => {
  const events = {
    hd: 'hd_download_click',
    normal: 'mp4_download_click',
    watermark: 'watermark_download_click',
  };
  const links = {};
  for (const [quality, eventName] of Object.entries(events)) {
    const match = html.match(new RegExp(`href="([^"]+)"[^>]*data-event="${eventName}"`, 'i'));
    if (match) links[quality] = decodeHref(match[1]);
  }
  return links;
};

// Same rules as extract_photo_download_links in downloader_photo.py.
export const parsePhotoLinks = (html) => {
  const requiredClasses = ['btn', 'waves-effect', 'waves-light', 'orange'];
  const seen = new Set();
  const links = [];

  for (const [, attrs, inner] of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const classes = new Set((readAttr(attrs, 'class') || '').split(/\s+/));
    if (!requiredClasses.every((name) => classes.has(name))) continue;
    if (readAttr(attrs, 'data-event')) continue;
    if (inner.replace(/<[^>]+>/g, '').trim().toLowerCase() !== 'download') continue;

    const href = decodeHref(readAttr(attrs, 'href'));
    if (!href || seen.has(href)) continue;
    seen.add(href);
    links.push(href);
  }
  return links;
};

const pickVideoLink = (links, quality) => {
  const order = [quality, ...MUSICALDOWN_VIDEO_QUALITIES.filter((key) => key !== quality)];
  for (const key of order) {
    if (links[key]) return { quality: key, url: links[key] };
  }
  return null;
};

const maybeGunzip = (buffer) =>
  buffer.length > 2 && buffer[0] === 0x1f && buffer[1] === 0x8b
    ? zlib.gunzipSync(buffer)
    : buffer;

const detectImageExtension = (buffer) => {
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return '.jpg';
  if (buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return '.png';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return '.webp';
  }
  return '.jpeg';
};

const fetchMediaToPart = async (mediaUrl, partPath) => {
  await runCurlCffi(['download', mediaUrl, MUSICALDOWN_REFERER, partPath]);
  const size = fs.statSync(partPath).size;
  if (size < MIN_MEDIA_BYTES) {
    throw new Error(`musicaldown media is only ${size} bytes; likely an error page`);
  }
};

const downloadVideo = async (links, quality, outputDir, outputBase) => {
  const picked = pickVideoLink(links, quality);
  if (!picked) throw new Error('musicaldown returned no video download links');

  const finalPath = path.join(outputDir, `${outputBase}.mp4`);
  const partPath = `${finalPath}.part`;
  try {
    await fetchMediaToPart(picked.url, partPath);
    fs.renameSync(partPath, finalPath);
  } finally {
    fs.rmSync(partPath, { force: true });
  }
  return { type: 'video', files: [finalPath], quality: picked.quality };
};

const downloadPhotos = async (links, outputDir, username, postId) => {
  const safeUsername = String(username).replace(/[^a-zA-Z0-9._-]+/g, '_');
  const files = [];
  try {
    for (const [index, link] of links.entries()) {
      const number = String(index + 1).padStart(2, '0');
      const partPath = path.join(outputDir, `${safeUsername}_${postId}_${number}.part`);
      try {
        await fetchMediaToPart(link, partPath);
        const buffer = maybeGunzip(fs.readFileSync(partPath));
        const finalPath = path.join(
          outputDir,
          `${safeUsername}_${postId}_${number}${detectImageExtension(buffer)}`,
        );
        fs.writeFileSync(finalPath, buffer);
        files.push(finalPath);
      } finally {
        fs.rmSync(partPath, { force: true });
      }
    }
  } catch (error) {
    for (const file of files) fs.rmSync(file, { force: true });
    throw error;
  }
  return { type: 'photo', files };
};

/**
 * Decide from a musicaldown page which media to fetch.
 *
 * Photo cards are checked first, so a photo post is always saved as individual
 * images, never as the video links musicaldown may also show for it.
 * With `preferPhotos` (slideshows) the video branch is never considered: if the
 * page has no photo links, this throws so the caller can use another downloader.
 *
 * @returns {{type: 'photo', links: string[]} | {type: 'video', links: object}}
 */
export const planMusicaldownDownload = (html, { preferPhotos = false } = {}) => {
  const photoLinks = parsePhotoLinks(html);
  if (photoLinks.length > 0) return { type: 'photo', links: photoLinks };

  if (preferPhotos) {
    throw new Error('musicaldown returned no photo download links for this slideshow');
  }

  const videoLinks = parseVideoLinks(html);
  if (Object.keys(videoLinks).length > 0) return { type: 'video', links: videoLinks };

  throw new Error('musicaldown returned neither video nor photo download links');
};

/**
 * Download a TikTok video or photo post through musicaldown.com.
 * Throws on any failure; callers should fall back to yt-dlp / gallery-dl.
 *
 * The media type is decided from the musicaldown page (see planMusicaldownDownload),
 * not the URL: TikTok sometimes serves photo posts under /video/ URLs.
 *
 * @param {string} tiktokUrl
 * @param {object} options
 * @param {string} options.videoDir - folder for the video file
 * @param {string} options.photoDir - folder for photo files (created only if the post is photos)
 * @param {string} options.outputBase - base name for the video file (without extension)
 * @param {string} options.username - TikTok handle without @, used in photo file names
 * @param {string} options.postId - TikTok post id, used in photo file names
 * @param {string} [options.quality='hd'] - hd, normal, or watermark
 * @param {boolean} [options.preferPhotos=false] - slideshow: never download video
 * @returns {Promise<{type: 'video'|'photo', files: string[], quality?: string}>}
 */
export const downloadMusicaldownMedia = async (tiktokUrl, options) => {
  const {
    videoDir,
    photoDir,
    outputBase,
    username,
    postId,
    quality = 'hd',
    preferPhotos = false,
  } = options;

  const page = await fetchMusicaldownPage(tiktokUrl);
  const plan = planMusicaldownDownload(page.html, { preferPhotos });

  if (plan.type === 'photo') {
    fs.mkdirSync(photoDir, { recursive: true });
    return downloadPhotos(plan.links, photoDir, username, postId);
  }

  fs.mkdirSync(videoDir, { recursive: true });
  return downloadVideo(plan.links, quality, videoDir, outputBase);
};
