import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { logger } from '../logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../../data');
const COOKIES_PATH = path.join(DATA_DIR, 'cookies.txt');

export const hasCookies = () =>
  fs.existsSync(COOKIES_PATH) && fs.statSync(COOKIES_PATH).size > 0;

export const cookieArgs = () => (hasCookies() ? ['--cookies', COOKIES_PATH] : []);

export const registerProcess = (proc, options = {}) => {
  if (typeof options.onProcess === 'function') {
    options.onProcess(proc);
  }
};

export const spawnTool = ({ command, args, label, postId, options, onStdout }) =>
  new Promise((resolve, reject) => {
    const proc = spawn(command, args);
    registerProcess(proc, options);
    let stderr = '';

    proc.stdout.on('data', (data) => {
      const text = data.toString();
      logger.info(`${label} stdout`, { post_id: postId, output: text.trim() });
      onStdout?.(text);
    });

    proc.stderr.on('data', (data) => {
      const text = data.toString();
      stderr += text;
      logger.warn(`${label} stderr`, { post_id: postId, output: text.trim() });
    });

    proc.on('error', (error) => reject(error));

    proc.on('close', (code, signal) => {
      if (code !== 0) {
        reject(
          new Error(
            stderr.trim() ||
              `${label} failed${signal ? ` (${signal})` : ` (code ${code})`}`,
          ),
        );
      } else {
        resolve();
      }
    });
  });

export const spawnCapture = ({ command, args, label, options, env = {} }) =>
  new Promise((resolve, reject) => {
    const proc = spawn(command, args, { env: { ...process.env, ...env } });
    registerProcess(proc, options);
    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data) => {
      stdout += data.toString();
    });
    proc.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    proc.on('error', (error) => reject(error));
    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || `${label} failed (code ${code})`));
      } else {
        resolve(stdout);
      }
    });
  });

// Post metadata from yt-dlp without downloading. Cookies are sent unless
// options.useCookies is false.
export const getMetadata = (url, options = {}) => {
  return new Promise((resolve, reject) => {
    const cookies = options.useCookies === false ? [] : cookieArgs();
    const args = ['--dump-json', '--skip-download', '--no-warnings', ...cookies, url];

    const proc = spawn('yt-dlp', args);
    registerProcess(proc, options);
    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data) => {
      stdout += data.toString();
    });
    proc.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    proc.on('error', (error) => reject(error));
    proc.on('close', (code) => {
      if (code !== 0) {
        reject(
          new Error(
            stderr.trim() || `yt-dlp failed to get metadata (code ${code})`,
          ),
        );
      } else {
        try {
          resolve(JSON.parse(stdout));
        } catch (e) {
          reject(new Error(`Failed to parse metadata JSON: ${e.message}`));
        }
      }
    });
  });
};

// yt-dlp's message for a private post (TikTok status 10216). Account-level privacy
// ("This user's account is private") is deliberately not matched.
const PRIVATE_POST_PATTERN = /you do not have permission to view this post|private (video|post)/i;

export const isPrivatePostError = (message) => PRIVATE_POST_PATTERN.test(String(message || ''));

/**
 * Ask yt-dlp, anonymously, whether a post is private. Cookies stay off: a private
 * post the cookies account can see would otherwise look public. Never throws;
 * any failure other than the private-post message resolves false.
 */
export const probePrivate = async (url) => {
  try {
    await getMetadata(url, { useCookies: false });
    return false;
  } catch (error) {
    return isPrivatePostError(error.message);
  }
};

// Metadata only enriches a download, so a failed lookup is not fatal.
export const fetchOptionalMetadata = async (url, options = {}) => {
  try {
    return await getMetadata(url, options);
  } catch (error) {
    logger.warn('optional yt-dlp metadata unavailable', { url, error });
    return {};
  }
};
