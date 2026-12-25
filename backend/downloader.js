import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { cookieArgs, registerProcess } from './providers/shared.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// yt-dlp plugin folder: holds the liked-videos extractor used by profile scans.
const YT_DLP_PLUGIN_DIR = path.join(__dirname, 'yt-dlp-plugins');

// Fetch all video entries in a profile (flat-playlist scan)
export const scanProfile = (profileUrl, options = {}) => {
  return new Promise((resolve, reject) => {
    const args = [
      '--plugin-dirs',
      YT_DLP_PLUGIN_DIR,
      '--flat-playlist',
      '--dump-json',
      '--no-warnings',
      ...cookieArgs(),
      profileUrl,
    ];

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
            stderr.trim() || `yt-dlp profile scan failed (code ${code})`,
          ),
        );
      } else {
        try {
          const lines = stdout
            .trim()
            .split('\n')
            .filter((line) => line.trim() !== '');
          const entries = lines.map((line) => JSON.parse(line));
          resolve(entries);
        } catch (e) {
          reject(
            new Error(`Failed to parse profile scan output: ${e.message}`),
          );
        }
      }
    });
  });
};
