# Breathgate: store listing (copy into the addons.mozilla.org submission form)

## Name
Breathgate

## Add-on URL slug
breathgate

## Summary (max 250 characters)
A breathing pause before distracting sites. Choose how long you stay, set daily limits, block sites by schedule, or lock them for a set time. Everything stays on your device.

## Description
Breathgate puts a short, calm pause between you and the sites that eat your time.

**The pause**
Open a site on your list and you land on a breathing screen with a countdown. The buttons to continue only appear when it finishes. The countdown only runs while the tab is in front, so you can't wait it out in the background. Each visit gets a little slower than the one before.

**Timed sessions**
Choose 1, 5, 15 or 30 minutes. When time's up, every tab on that site returns to the pause screen. A small timer sits in the corner while you browse, with a button to end early.

**Daily limits**
Cap how many times you open a site per day, how many minutes you spend there, or both. Over the limit, it stays locked unless you type out a sentence (pasting is disabled).

**Hard blocks**
- Always block: block a site permanently, with no pause and no override.
- Block for a set time: lock all your sites, or one, for a chosen time. It can't be cancelled or shortened once it starts.
- Schedules: block during set hours (for example 9–5 on weekdays), or only allow a site during set hours (for example 8–10pm). Windows can run past midnight.

**Strict mode and locked settings**
Changing settings means waiting out a countdown first. While a block or schedule is active, it can't be edited or turned off.

**Stats**
See visits, opens, times you turned back, and time spent, for today and the last 7 days. Time only counts while the tab is in front and you're active.

**Private by design**
No accounts, no servers, no analytics. All settings and stats are stored locally in your browser and never leave it.

Works with Firefox and Firefox-based browsers such as Zen.

## Categories (Firefox desktop)
- Other
- Privacy & Security (optional second choice)

## Tags
productivity, focus, site blocker, screen time, mindfulness, self-control, distraction

## Support
Support website: https://github.com/elohimuadi/breathgate/issues

## License
MIT License

## Privacy policy
Paste the contents of PRIVACY.md, or leave blank. The add-on collects no data, which is already declared in the manifest.

## Platforms
Choose Firefox desktop only. Leave Android unchecked; the add-on hasn't been tested there.

## Screenshots (upload in this order)
1. 01-pause.png: The breathing pause before a site opens
2. 02-blocked.png: A site blocked by a schedule, with a countdown to when it reopens
3. 03-settings.png: Sites, schedules, set-time blocks and limits
4. 04-popup.png: Today's stats and quick blocking from the toolbar

---

## Notes to reviewer (paste into "Notes to Reviewer")
Breathgate is a self-control tool. All code is plain, unminified JavaScript with no build step, no bundler and no remote code, so no source upload is needed.

Permissions:
- webRequest, webRequestBlocking, <all_urls>: redirects top-level navigations to sites on the user's list to the extension's own pause page (pages/pause.html). Only main_frame requests are inspected, and only the hostname is matched against the user's list.
- tabs: finds tabs on a site when a session expires or a block starts, so they can be sent back to the pause page. Also used for the toolbar's "gate this site" button.
- idle: time is only counted toward daily limits while the user is active.
- storage: settings and stats in storage.local.

The content script (content.js) runs on http/https pages. It asks the background script whether the current page is gated, which covers pages restored from back/forward cache. It shows a small shadow-DOM countdown during an active session. It reads no page content.

No network requests are made. data_collection_permissions is set to "none".

To test: install, open youtube.com (on the default list), wait out the 10-second pause, choose a duration. The settings page (Add-ons Manager → Preferences) starts with a 30-second countdown. Lower it under "Defaults" after unlocking.
