import bulk urls with files or tiktok data exports

input field for raw text input
drag and drop/file picker for file uploads (txt, csv, json)
tiktok data export files (raw zip, txt, json)

for tiktok data export files:
    comes in .zip files, either .txt or .json formats. 

    .txt formats come in seperate .txt files
    .json formats is a single file 

    if zip is given:
        if its txt:
            expose selector buttons, so user can select which files to process
            process the selected files 
        if its json:
            expose selector buttons, so user can select which files to process
            process the selected keys 

    links are shortened/anonymized: tiktokv/share/videoID, need to resolve to tiktok.com/@/video/videoID