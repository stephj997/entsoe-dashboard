# ENTSO-e Data Explorer

<img src="img/logo.svg" width="72" alt="ENTSO-e Data Explorer logo">

Europe's electricity, hour by hour: an atlas of prices, generation, demand and cross-border flows from the ENTSO-E Transparency Platform.

A static dashboard (GitHub Pages) for exploring and downloading European electricity data from the
[ENTSO-E Transparency Platform](https://transparency.entsoe.eu): generation by type, load and forecasts,
day-ahead prices, installed capacity, cross-border flows and schedules, net positions, hydro reservoirs and
imbalance prices, with hourly detail across days, weeks or months.

**Live site:** https://stephj997.github.io/entsoe-dashboard/

## What it does

- **Charts: View data / Export**: the chips choose the charts (Balance first and on by default; any can be switched
  off, even all of them); each title names its ENTSO-E table, e.g. *Energy Prices [12.1.D]*. The Balance chart is the
  generation mix stacked by type, net imports in grey and demand as a line. *Export* saves the range shown.
- **Legend filter, every chart**: click a legend item to show only that item; Ctrl+click (Cmd+click on a Mac) adds
  more; clicking anywhere outside the charts shows everything again. Each chart has its own filter: filtering the
  Balance leaves the other charts as they are (Compare periods is the exception: its years share one filter).
- **Anomalies**: find the hours where a measure is above or below a threshold (value or percentile), by hour of day,
  weekday/weekend and minimum duration. Measures: demand, generation, shortfall, residual load, wind + solar, price,
  net import, every generation group of the Balance chart and every single production type. *Dunkelflaute* finds
  spells of little wind and sun lasting hours or days (several ready-made definitions or a custom one: threshold in
  % of capacity or of the period's average, rolling window, minimum duration, optionally only with high demand),
  ranked by the energy wind and solar didn't produce; clicking a row zooms every chart to the episode.
- **Generation groups** (with *Group fuels*; from `js/core/psr.js`, the same table for the chart and the anomalies):
  Nuclear; Coal = lignite + hard coal + coal-derived gas; Gas; Oil = oil + oil shale; Other fossil = peat;
  Other = waste + other; Bio = biomass; Other RES = geothermal + other renewable + marine; Hydro = run-of-river +
  reservoir; Storage = pumped storage + energy storage (pumping shown below zero as *Storage (consumption)*);
  Wind = offshore + onshore; Solar.

- **Explorer**: stacked panels (generation mix, prices, load and residual load, cross-border net imports,
  wind and solar vs forecast, capacity factors, installed capacity, net position, forecast errors, reservoirs,
  imbalance) on one shared time axis. It opens on Italy. Hover shows the same hour in every panel (cursor line and
  point; the values box only in the chart under the pointer); click to pin an hour; drag on any chart to zoom all of
  them (Ctrl + wheel also zooms, the slider under the last panel pans). Installed capacity is drawn as an area across
  each year when only yearly figures exist.
- **Period**: shortcuts (last 7 or 30 days, this or last month, this or last year, last 12 months), ◀ ▶ to move by one
  period, and a calendar with month and year drop-downs and « » to jump a year.
- **Units and resolution**: 15 min, hour, day, week, month; power MW / GW / TW (average over each interval, as the
  ENTSO-E website shows it) or energy MWh / GWh / TWh (total in each interval). Tooltips show two decimals, so values can
  be checked against ENTSO-E (same unit, same detail, same time zone). Times in the zone's local time, CET/CEST or UTC (DST days handled: 23/25-hour days).
- **Map** (flat, top-down, north up; dark land and thin borders, edges fading out): above the charts, the zone as a lit
  plate with a hub of light where thin glowing lines for the net flows with each neighbour meet (a comet travels in the
  flow direction; bright nodes on the neighbours), with flags. Hovering a country lights it up, runs a spark along its
  border and names it. Glass panels over the map show, for what the map shows, production by source (renewable vs
  fossil), production vs consumption with price and net imports, and the exchanges with neighbours.
  By default (Period) the map and its panels show the selected period's totals: energy summed, power and prices
  averaged. In the Hour view there is one shared hour: the map follows the pointer (or the pinned hour), and a blue line marks the map's hour
  on the time strip and on every chart. ▶ plays through the period (releasing any pin) and moves the charts along.
  Click a neighbour to open it. Phones get a lighter version (no bloom); "reduce motion" stops the animations.
- **Compare zones**: one metric (price, residual load, wind, renewable share, gas, net imports…) for up to
  8 zones, overlaid or one panel each, with a summary table.
- **Compare periods**: the same chart (Balance, price, load…) for the same dates in the period's year and up to three
  earlier years, most recent on top; older years are drawn on the latest year's calendar (tooltips show each real
  date). Drag on a chart to pick a window: a table gives each item's total (energy units) or average (power, prices) per
  year and the change `(year / year before) − 1`. Zoom and slider move every year together. Clicking legend items
  filters every year's chart and the table together. *Match weekdays* starts each earlier year on the nearest day with
  the same weekday (at most 3 days away).
- **Events → Compare years**: search the period on the left for stretches of at least N days (default 7) when
  several year-over-year conditions hold together, in up to six zones: each condition is an item (demand, total
  generation, wind + solar, any generation group of the Balance chart, net imports, average price), where (in each
  zone, zones added together, or one zone), lower or higher, by at least x %. Every N-day window inside a period meets
  all conditions; the table gives the changes over the whole period, *Show* opens it in Compare periods, and the
  list downloads as CSV. Dates can be matched by weekday. Logic in `js/core/yoy.js` (tested in `tests/run.mjs`).
- **Events → Week drops**: every calendar week (Monday–Sunday) of the period on the left against the week before,
  with the same conditions as Compare years (item, where, lower/higher, by at least x %) and a choice between *all*
  conditions or *at least one* (the default); faded cells show the conditions a week doesn't meet. *Show* opens both weeks in the
  Explorer; CSV download.
- **Generation by year** (tab): the totals of every Balance item (demand, generation groups or single types,
  storage pumping, net imports) over the period's dates (day and month) in several years, as clustered bars with the
  value in bold just outside each bar (size, boldness and gap: `BAR_LABEL` in `js/app/years.js`; the text turns
  by 90° when the bars are too narrow for it). The *Reference year* is chosen in a drop-down (any year from 2015); any number of other years,
  earlier or later, are ticked next to it (*all* / *none*). *Show* picks the items to draw (e.g. without demand, or
  generation only). A table gives the change of the reference year against each other year (CSV). Energy units give
  totals, power units averages; *Match weekdays* moves the other years to the reference year's weekdays. A yellow
  note above the chart lists the sources with missing hours, each checked on its own (rules in `js/core/coverage.js`,
  which the nightly download uses too: a month where one source is missing is asked again every week for 90 days).
- **Heatmap**: hour of day × day for any metric.
- **Events**: dunkelflaute finder (rolling wind/solar capacity factor below a threshold), extreme hours
  (prices, load, residual load, imports, renewable share) with context, negative-price runs. "Show" jumps the
  Explorer to the episode.
- **Statistics**: energy and share by type, capacity factors, capture prices and capture rates, base/peak/
  off-peak/load-weighted prices, negative hours, peak and minimum load and residual load.
- **Download**: Excel (an About sheet, a Series sheet listing every column with its unit, how many values are missing
  and min/mean/max/total, then one sheet per zone with real date cells and filters), wide CSV or long CSV; per-panel
  CSV/PNG too. Columns come in a fixed order (price, load, generation by type, exchanges, derived series). CSV files
  start with a UTF-8 BOM and use either `;` with decimal comma (Excel in Italian and most of Europe) or `,` with
  decimal point. A table shows which zones and years the daily copy holds, and where ENTSO-E has gaps.
  The daily copy goes back to January 2019; months with missing hours are fetched again weekly for 90 days, so late
  publications and corrections by the operators are picked up.

## How the data gets to the page

The ENTSO-E API sends no CORS headers, so a browser page cannot read it directly. The site therefore reads a
copy that GitHub downloads for it every night, and gets anything newer live through a small Cloudflare relay (point 2).

1. **Daily copy** (GitHub Actions, `ENTSOE_API_KEY` secret), **once a night**, at 00:17 Italian time (01:17 in
   summer). GitHub delays or skips some scheduled runs, so two spare attempts follow (02:17 and 05:17 UTC); they stop
   within seconds if the night's copy is already saved (job `tonight`). To change the times, edit the `cron` lines in
   `.github/workflows/deploy.yml` (UTC). Two parts:
   - **Open, no token needed**: only items on ENTSO-E's *List of Data Available for Free Re-use*
     (CC BY 4.0): cross-border physical flows (12.1.G), imbalance prices (17.1.G), imbalance volumes (17.1.H).
     Borders excluded from that list (GB interconnectors BritNed, IFA, Nemo Link; MD, TR, UA) are dropped.
     The script refuses any other dataset in this part.
   - **Private, encrypted**: prices, load, generation, capacity, wind/solar forecasts, net positions and
     reservoirs (`privateDatasets`) are written **only** as AES-256-GCM ciphertext (`*.json.gz.enc`), with a
     key derived from the `SNAPSHOT_PASSPHRASE` secret (PBKDF2-SHA256, 600,000 iterations, random salt in the
     manifest). The files are public but unreadable without the passphrase; the dashboard asks for it in
     **Setup** and decrypts in the browser. Without the secret, these datasets are skipped. Changing the
     passphrase makes the next run discard and re-download them. Keep the passphrase to yourself: this data is
     for your own use (re-use rights for these items can't be sub-licensed).

   Everything lives on the `snapshot-data` branch as a single version with no history, replaced each run, so the
   repository doesn't grow; only files that changed are uploaded.
   A run can also be started by hand: *Actions → Snapshot data & deploy site → Run workflow*.
   A run republishes the site only when it fetched something. It downloads for up to 5 hours (`SNAPSHOT_MINUTES`),
   saves, and if history is still missing starts the next run by itself, so a backfill doesn't wait for the schedule.
   Good data is never replaced by a worse answer: when a request gets no answer, or a month suddenly comes back empty,
   the saved file stays and the next run asks again. A run that gets nothing at all fails, so GitHub sends an email.
   Each run also confirms the schedule, which GitHub otherwise switches off after 60 days without code changes.
   Each run asks ENTSO-E only for what is new or may have changed: months settled more than 5 days ago are kept as
   they are, while months with missing hours are asked again weekly for up to 90 days after they end.
   Zones in the copy (`snapshot.config.json`, from January 2019): DE_LU, FR, ES, NL, IT and its zones IT_NORD,
   IT_CNOR, IT_CSUD, IT_SUD, IT_CALA, IT_SICI, IT_SARD, plus DK_1, DK_2, NO_1–NO_5, SE_1–SE_4, BE, AT, CH, GR, ME,
   and Germany (DE) and Luxembourg (LU) as countries (their own generation, load and the like; price from DE_LU).
   The other zones of the dashboard are shown with live data only. The copy is about 0.2 GB (December 2026, 30 zones),
   well within GitHub Pages' 1 GB limit. Some zones don't publish every item (e.g. Swiss and Montenegrin net positions,
   Belgian reservoirs, Luxembourg imbalance; Montenegrin prices only from 2023): those charts stay empty.
2. **Live data in the browser, through the Cloudflare relay.** The ENTSO-E API sends no CORS headers, so the
   site sends live requests (with each visitor's own token, never stored) through a small Cloudflare Worker
   (`worker/worker.js`, deployed automatically on every push through Cloudflare Workers Builds using the root
   `wrangler.toml`: don't remove that file). It is filled in by default in **Setup**.
3. **Optional: live data from your own computer.** `npm start` (Node 18+) serves the dashboard at
   `http://localhost:8787` and relays its live requests from your computer straight to ENTSO-E
   (`scripts/local-relay.mjs`, no dependencies). Page and relay share one origin, so **Setup** fills the relay URL
   in by itself; just paste your token. It listens on 127.0.0.1 only. Behind a company proxy, start it with
   `NODE_USE_ENV_PROXY=1 npm start` (Node 22.21+/24, uses `HTTPS_PROXY`).

If the relay can't be reached (company networks often block `*.workers.dev`), the page notices it at start
(`/health`, 6 s, while the charts already load from the copy), says so once and works from the daily copy only; the
badge reads *Live: blocked here*. The nightly run refreshes the recent months of the copy, so only the hours since then are missing. A live request that gets no
answer never replaces saved data: the saved copy is shown instead.

Chunks fetched live (dataset × zone × month) are cached in the browser (IndexedDB); when the daily copy holds a newer
version, the copy wins. *↻ Update* first looks for a newer daily copy, then (with live access) asks ENTSO-E. The map
and the data that colours it load only when the map is opened. The relay keeps nothing: no tokens, no answers.

## Setup

### Snapshot

Repository → *Settings → Secrets and variables → Actions* → *New repository secret*:
`ENTSOE_API_KEY` = your token, and optionally `SNAPSHOT_PASSPHRASE` = a long passphrase (at least 12
characters; a few random words is good) for the private, encrypted part. Then *Actions → Snapshot data & deploy site → Run workflow*.
The first run backfills from `from` in `snapshot.config.json` (newest first, up to 5 hours per run, restarting
itself until the history is complete; later runs keep the recent months fresh). To add a zone, add its key to `areas`
in `snapshot.config.json`; `areaDatasets` limits which datasets are saved for a zone (e.g. Germany and Luxembourg
alone, whose price comes from the DE-LU zone).

## Datasets

| id | ENTSO-E item | API document |
|---|---|---|
| `gen` | Actual generation per production type (16.1.B&C) | A75 / A16 |
| `load` | Actual total load (6.1.A) and day-ahead forecast (6.1.B) | A65 / A16, A01 |
| `price` | Day-ahead prices (12.1.D) | A44 (sequence 1 for DE-LU/AT; DE-AT-LU before Oct 2018) |
| `cap` | Installed capacity per production type (14.1.A) | A68 / A33 |
| `wsf` | Wind and solar day-ahead forecast (14.1.D) | A69 / A01 |
| `flows` | Physical cross-border flows, all borders (12.1.G) | A11 |
| `sched` | Scheduled commercial exchanges, total (12.1.F) | A09 / A05 |
| `netpos` | Net position, day-ahead (12.1.E) | A25 / B09 |
| `hydro` | Reservoir filling, weekly (16.1.D) | A72 / A16 |
| `imb` | Imbalance prices (17.1.G) | A85 (zip) |
| `imbvol` | Imbalance volumes (17.1.H) | A86 (zip) |

Parsing follows the conventions of [entsoe-py](https://github.com/EnergieID/entsoe-py): A03 curves repeat
the last value for missing positions; 15-minute SDAC prices are preferred from 1 Oct 2025; storage pumping
is shown as negative generation; net position is + export. Derived series: residual load
(load − wind − solar), net imports per border (+ import), renewable share, capacity factors, forecast errors.

## Development

On every publish the workflow runs `scripts/stamp-version.mjs`, which adds `?v=<commit>` to the links between the
site's own files, so browsers (Safari especially) can't mix old saved scripts with new ones after an update.

No build step: plain ES modules, ECharts and SheetJS from jsDelivr, `vendor/fflate.js` for zip/gzip.

```
node tests/run.mjs                      # parser, resampling, analysis and crypto tests
sh tests/snapshot_test.sh               # snapshot script end to end, mocked API (open vs encrypted)
ENTSOE_API_KEY=... node scripts/snapshot.mjs
npm start                               # site + local relay at http://localhost:8787
```

Zone and country shapes (`geo/zones.geojson`) come from OpenStreetMap: the
[geo-maps countries-land-1km](https://github.com/simonepri/geo-maps) borders, © OpenStreetMap contributors, under the
[ODbL](https://opendatacommons.org/licenses/odbl/1.0/). `scripts/build_world_osm.py` cuts the countries split into
several bidding zones (IT, DK, NO, SE, GB/Northern Ireland, RU/Kaliningrad) along the earlier zone shapes (first built from
[Natural Earth](https://www.naturalearthdata.com) by `scripts/build_zones.py`), then mapshaper simplifies the result (shared borders kept shared) and `scripts/smooth_topo.py` writes the GeoJSON. The map is drawn with
three.js from jsDelivr. Flags in `vendor/flags/` come from [flag-icons](https://github.com/lipis/flag-icons) (MIT, see
`vendor/flags/LICENSE`).

Ideas taken from: entsoe-py (chunking, quirks), python-entsoe (namespaced datasets), entsoe-api-client
(JS/zip handling), Transparency++ (forecast errors, data quality), Energy-Charts (fuel colours and stack order).

## Data licence

Source: ENTSO-E Transparency Platform (transparency.entsoe.eu). Items on ENTSO-E's *List of Data Available
for Free Re-use* (version of 18 October 2023, under the Terms of Use in force from 1 November 2023) are
CC BY 4.0: credit ENTSO-E and say that values were aggregated or derived. Other items, including day-ahead
prices (12.1.D, owned by the power exchanges), actual load (6.1.A), generation per type (16.1.B&C),
installed capacity (14.1.A) and reservoir filling (16.1.D), are not on that list. This repository never
republishes them in readable form: each user fetches them live with their own API token, and the owner's
private snapshot of them is encrypted. Check the current
list on the Transparency Platform before publishing figures made with them.
