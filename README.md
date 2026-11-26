# Avito Loader for Tampermonkey

A userscript that downloads the **photos, video and description** of listings on [avito.ru](https://www.avito.ru).
It runs right on the listing page in your own browser: a small panel appears in the bottom-right corner.
Everything is saved as a ZIP file with a ready-made folder structure.

This is the in-browser version of the Avito Loader desktop app and uses the same folder naming and `data.json` format.

> The script's interface is in Russian. Russian documentation: [README.md](README.md).

## Features

- Download a single listing with one click.
- A link **queue** with **Start** and **Stop**: the script moves from listing to listing on its own, with a pause in between.
- **"Со страницы" (From page)** button: adds every listing found on a search, category or seller page to the queue.
- Full-size photos, in gallery order.
- Video in the quality you choose (1080p, 720p, 480p, 360p).
- Description and all listing data: price, address, parameters, seller, categories.
- Runs in your own browser and account, so captchas are rare. If one appears, solve it yourself: the script waits and then continues.
- The queue and settings are remembered, so page changes and browser restarts do not lose progress.

## Installation

1. Install the **Tampermonkey** extension for your browser (Chrome, Edge, Firefox, Opera, Safari).
2. In Chrome and Edge, turn on **Developer mode** on the extensions page
   (`chrome://extensions` or `edge://extensions`). Without it Tampermonkey cannot run userscripts.
3. Install the script in one of two ways:
   - **Drag** `avito_loader.user.js` into the browser window and click "Install" in the Tampermonkey tab.
   - Or open Tampermonkey → **Create a new script**, delete everything, paste the file's code and press **Ctrl+S**.
4. Open any listing on avito.ru. A round **⬇** button appears in the bottom-right corner.

## Usage

### One listing

1. Open the listing page.
2. Click **⬇** → **"Скачать это объявление" (Download this listing)**.
3. Wait for the "Готово" (Done) message. The file `<name>.zip` appears in your Downloads folder.

### Several listings

1. Paste links into the queue box, one per line, and click **"Добавить" (Add)**. Extra text around the links is fine.
2. Click **"▶ Старт" (Start)**. The script opens each listing, downloads it and moves on to the next one.
3. You can keep adding links while the queue is running.
4. **"■ Стоп" (Stop)** stops the work. **Start** again resumes where you left off.

Statuses in the list: **Ожидает** (waiting), **Скачивается** (downloading), **Нужна капча** (captcha needed),
**Готово** (done), **Ошибка** (error), **Остановлено** (stopped). The ✕ removes a row; **"Убрать готовые"** removes finished ones
and **"Очистить всё"** clears the whole queue.

### All listings from a results page

1. Open a search, category or seller page.
2. Click **⬇** → **"Со страницы"**: links to every listing on the page are added to the queue.
3. For more results, go to the next page and click the button again. Duplicates are skipped.
4. Click **"▶ Старт"**.

## Output

Each listing is saved as `<name>.zip`, where the name comes from the link, for example
`aleksandrit_1.7_kt_ne_gretyy_8531300390.zip`. Inside the archive:

```
avito_img/
    001.jpg
    002.jpg
    …
avito_video/
    1080p.mp4
avito_text/
    description.txt
data.json
```

To get the same layout as the desktop app, extract the archives into `AVITO_DATA/avito_new_files/`.
On Windows, **"Extract All"** creates a folder named after the listing:

```
AVITO_DATA/
    avito_new_files/
        aleksandrit_1.7_kt_ne_gretyy_8531300390/
            avito_img/…
            avito_video/…
            avito_text/description.txt
            data.json
```

### What `data.json` contains

Title, price (`price`, `price_text`), currency, description, address, publication date, views,
parameters (`params`), categories (`breadcrumbs`), seller (no phone number), listing URL, id,
saved files (`saved_images`, `saved_videos`), detected video qualities (`video_qualities`)
and download time (`downloaded_at`).

## Settings

Open the **"Настройки" (Settings)** section of the panel.

| Setting | What it does | Default |
|---|---|---|
| Video quality | Preferred quality; if it is missing, the nearest lower one is used | 1080p |
| Pause between listings, from / to | Random pause in seconds between queue items | 5 and 12 |
| Video larger than, MB | Larger videos are saved as a separate file instead of going into the ZIP | 300 |
| Download video | Turn off if you only need photos and text | on |
| Re-download finished listings | On the next **Start**, finished listings are downloaded again | off |

Avoid very short pauses: frequent page changes make a captcha more likely.

## Troubleshooting

**The panel does not appear.**
Check that Tampermonkey is enabled, the script is enabled in its list and (Chrome/Edge) Developer mode is on. Reload the page after installing.

**Only the first archive of the queue was saved.**
The browser asks permission for multiple downloads. Click **Allow** in the download icon in the address bar. In Chrome: site settings for avito.ru → "Automatic downloads" → "Allow".

**Tampermonkey asks about access to other sites.**
Photos and video are hosted on other domains, so the script needs your permission. Choose **"Always allow"** (or "Allow all domains").

**There is no video in the archive.**
- The listing may have no video.
- Video may be turned off in the settings.
- The script catches the file address when the player starts loading it. If the player did not start, open the listing, click the video, then download.
- The video may exceed the size limit and be saved as a separate file `<name>_1080p.mp4` next to the archive.
- The reason is always recorded in `data.json` (`video_error`, `video_file`, `video_hls`).

**There are fewer photos than in the listing.**
The script opens every gallery thumbnail. Do not page through the gallery by hand while it works: the page must stay in place.

**A captcha appeared.**
The status becomes "Нужна капча". Solve the check on the page and the download continues on its own (the script waits up to 15 minutes).

**A listing is marked "Ошибка" (error).**
The reason is shown in the queue row, for example "не нашёл название объявления" (title not found). This is usually a removed listing or a page that did not load in time. The rest of the queue keeps going.

**The queue stopped after I closed the tab.**
The script only works while an Avito tab is open. Closing the tab stops the download; the next time you open Avito the queue resumes from the same place (if it was running).

## Limitations

- There is no audio or preview: the script only downloads files. View them in a file manager or in the Avito Loader desktop app.
- If a video is served only as an HLS stream (`.m3u8`), the script saves the playlist link in `data.json` (`video_hls`) but does not assemble the file.
- The archive is built in browser memory, so very large videos are saved as separate files (see the size setting).

## Privacy

The script sends nothing to third-party servers. All requests go only to Avito and its photo/video servers; the queue and settings
are stored locally in Tampermonkey. Seller phone numbers are not collected.

## Terms of use

Download only content you are allowed to use, and respect the website's rules and the copyright of photos, video and text.
Do not use very short pauses or run very large queues back to back: it puts load on the site and may get you blocked.
