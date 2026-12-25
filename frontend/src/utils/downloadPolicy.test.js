import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_DOWNLOAD_POLICY, resolveDownloadPolicy } from "./downloadPolicy.js";

test("a profile with no saved policy shows ytdlp, gallery-dl, and fallback on", () => {
  assert.deepEqual(resolveDownloadPolicy(null), {
    video: { provider: "ytdlp", fallback: true },
    photo: { provider: "gallery-dl", fallback: true },
  });
  assert.deepEqual(resolveDownloadPolicy(undefined), DEFAULT_DOWNLOAD_POLICY);
});

test("a saved kind overrides only the fields it sets", () => {
  assert.deepEqual(resolveDownloadPolicy({ photo: { provider: "musicaldown", fallback: false } }), {
    video: { provider: "ytdlp", fallback: true },
    photo: { provider: "musicaldown", fallback: false },
  });
});
