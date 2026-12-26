# Domain Context

This file defines the domain language used in code, tests, architecture
documentation, and future refactors.

## Archive

The durable collection of acquired media. An Archive consists of catalog rows
in SQLite and media files beneath `DOWNLOADS_DIR`. These two representations
must agree.

## Archive Item

One cataloged post or generic media result. An Archive Item has a stable ID,
source, media type, original URL, stored path, optional thumbnail, and
acquisition metadata.

## Archive Catalog

The module that owns the invariant between Archive Item rows and files. It
searches items, resolves media, validates download paths, reports storage,
finds orphan files, and performs catalog maintenance.

## Acquisition

The process of discovering or downloading remote media. Profile scans use
`yt-dlp`. Post downloads go through a Provider and its Fallback chain, and
`ffmpeg` generates video thumbnails.

## Provider

A download adapter that declares the media kinds it serves (`video`, `photo`)
and whether it supports a URL. The current providers are `ytdlp`,
`musicaldown`, and `gallery-dl`. A Provider acquires files into a staging
directory and reports their kind and metadata. It never writes to the archive.

## Fallback chain

The ordered list of Providers one post download may try. The preferred Provider
comes first. With fallback on, the other Providers that support the URL and
kind follow in registry order. With fallback off, the chain is the preferred
Provider alone. The first successful attempt is committed, and any failure is
listed in the job's error.

One exception applies with fallback off. When a video attempt fails on a
Provider other than `ytdlp`, and an anonymous yt-dlp probe reports the post as
private, the chain gets one more attempt on `ytdlp` with cookies. This is the
private-video rescue. Public failures and photo posts never get it.

## Download Policy

The per-kind choice of preferred Provider and fallback setting, for example
`{ video: { provider: "ytdlp", fallback: true }, photo: { provider: "gallery-dl", fallback: true } }`.
A Monitored Profile stores one, and each Download Job carries the one it was
queued with. Missing parts use the defaults.

## Download Job

A durable request for Acquisition. A Download Job is one of:

- `channel`: scan a Monitored Profile and create post jobs.
- `post`: acquire one media URL through its Download Policy and Fallback chain.

Explicit `gallery-dl` jobs from earlier versions are now `post` jobs with a
gallery-dl Download Policy.

## Download Queue

The module that owns Download Job lifecycle, persistence orchestration,
progress, cancellation, retry policy, wake-up scheduling, and dispatch to
Acquisition.

## Monitored Profile

A TikTok profile selected for recurring scans. Its active state is represented
in both `data/channels.txt` and the SQLite `channels` table.

## Profile Reconciliation

The policy that keeps `channels.txt` and SQLite synchronized. The text file
supports operator edits; SQLite supports queries, history, and the web UI.

## Monitor

The timing behavior inside the Monitored Profiles module. It periodically
requests `channel` Download Jobs for active profiles.

## Presentation Module

A frontend module that owns markup, behavior, responsive rules, and visual
states for one user-facing concept. The App Shell, Archive Filters, and Archive
Viewer are presentation modules.
