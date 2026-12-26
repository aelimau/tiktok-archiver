import { spawn } from 'child_process';
import { browserPlayableFromVideoCodec } from './browser-playback.js';

const runFfprobeJson = (filePath) => new Promise((resolve, reject) => {
  const args = [
    '-v',
    'error',
    '-show_streams',
    '-of',
    'json',
    filePath,
  ];
  const proc = spawn('ffprobe', args);
  let stdout = '';
  let stderr = '';

  proc.stdout.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  proc.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  proc.on('error', reject);
  proc.on('close', (code) => {
    if (code !== 0) {
      reject(new Error(stderr.trim() || `ffprobe failed (code ${code})`));
      return;
    }
    try {
      resolve(JSON.parse(stdout));
    } catch (error) {
      reject(error);
    }
  });
});

/**
 * @param {string} filePath
 * @returns {Promise<{ video_codec: string|null, audio_codec: string|null, browser_playable: boolean|null }|null>}
 */
export const probeVideoCodecs = async (filePath) => {
  try {
    const data = await runFfprobeJson(filePath);
    const streams = data?.streams || [];
    const video = streams.find((stream) => stream.codec_type === 'video');
    const audio = streams.find((stream) => stream.codec_type === 'audio');
    const videoCodec = video?.codec_name || null;
    const audioCodec = audio?.codec_name || null;
    return {
      video_codec: videoCodec,
      audio_codec: audioCodec,
      browser_playable: browserPlayableFromVideoCodec(videoCodec),
    };
  } catch {
    return null;
  }
};