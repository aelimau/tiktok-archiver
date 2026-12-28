import bulk urls with files or tiktok data exports

input field for raw text input
drag and drop/file picker for file uploads (txt, csv, json)
tiktok data export files (raw zip, txt, json)

for tiktok data export files:
    comes in .zip files, either .txt or .json formats. 

    .txt formats come in seperate .txt files
    .json formats is a single file 

    if zip is given:
        if its txt: (TikTok_Data_1798239787.zip)
            expose selector buttons, so user can select which files to process
            process the selected files 
        if its json: (TikTok_Data_1798239786.zip)
            expose selector buttons, so user can select which files to process
            process the selected keys 

    links are shortened/anonymized: tiktokv/share/videoID, need to resolve to tiktok.com/@/video/videoID

## Archiver v1

Shipped path: Download tab **Export** mode. User unzips the official export locally and drops extracted `Like List.txt`, `Favorite Videos.txt`, or `user_data_tiktok.json`. Zip member picking is deferred.

- Plan: `plans/completed/tiktok-export-import.plan.md`
- Resolver spec / CLI: `debug/resolver/` (`resolve.py`)
- Production resolver: `backend/tiktok-export-resolver.js`
- Fixtures: `example_data/raw/`
