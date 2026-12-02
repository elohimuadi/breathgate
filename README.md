# Breathgate

A breathing pause before distracting sites, for Firefox and Firefox-based browsers like Zen.

![The breathing pause](store/screenshots/01-pause.png)

## Features
- **The pause:** a breathing countdown before a site on your list opens. It only runs while the tab is in front, and each visit gets a little slower.
- **Timed sessions:** choose 1, 5, 15 or 30 minutes. When time's up, every tab on that site goes back to the pause screen.
- **Daily limits:** cap opens per day, minutes per day, or both.
- **Hard blocks:** always block a site, lock sites for a set time, or block (or only allow) them on a schedule.
- **Locked settings:** changing settings means waiting out a countdown first, and active blocks can't be edited.
- **Stats:** visits, opens, times you turned back, and time spent, for today and the last 7 days.

## Privacy
No accounts, no servers, no analytics, no network requests. Settings and stats stay in your browser's local storage. See [PRIVACY.md](PRIVACY.md).

## Install from source
1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on** and pick `src/manifest.json`

## Build
Zip the contents of `src/` (not the folder itself) for upload to addons.mozilla.org:

```bash
cd src && zip -r ../breathgate.zip . -x '.*'
```

Or with Mozilla's [web-ext](https://github.com/mozilla/web-ext): `npx web-ext build -s src` and `npx web-ext lint -s src`.

## Support
Found a bug or have an idea? [Open an issue](https://github.com/elohimuadi/breathgate/issues/new/choose).

## License
[MIT](LICENSE)
