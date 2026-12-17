# The Axiom design system

The design system is the part of the framework that makes every Axiom app look, read and move the same way. It is
live in every app at **`/design`**: open it to see each building block working, with the markup to copy.

| Page | What it is the reference for |
| --- | --- |
| `/` | The brand guide: colour, type, logo, voice, accessibility |
| `/design` | Overview and foundations: spacing, corners, light, type scale, timing |
| `/design/components` | Buttons, forms, cards, badges, messages, navigation, tables, progress and waiting |
| `/design/charts` | Figures, trend lines, line, area, bar, stacked, ranked and donut charts, gauges, meters |
| `/design/patterns` | Whole screens: page anatomy, a dashboard, a list, a form |
| `/design/motion` | Principles, reveal on scroll, hover and focus, always-on accents, timing |
| `/design/parallax` | Depth scenes, speed layers, pinned scenes, tilt |
| `/design/construct` | Seven ways for something to arrive |
| `/design/destroy` | Five ways for something to be removed |
| `/design/explode` | Burst, blow apart, exploded view, scroll-driven parts |

## Where things live

| File | Holds |
| --- | --- |
| `src/content/brand.js` | The brand in words: colours, type, logo, voice |
| `src/content/design.js` | The design system in words: pages, token tables, button list, chart rules, what each flow means |
| `public/css/app.css` | Tokens (`--ax-*`), base styles and every component. Loaded on every page |
| `public/css/motion.css` + `public/js/motion.js` | Reveal, parallax and the construct, destroy and explode flows. Loaded on every page |
| `public/css/charts.css` + `public/js/charts.js` | Charts. Loaded only when a route renders with `charts: true` |
| `public/js/boot.js` | One line, run before paint: marks that scripts are on |
| `src/views/design/` | The reference pages |
| `test/design.test.js` | Fails when the token tables and the stylesheet drift, when a page breaks the content security policy, or when a flow shown on a page is missing from the script |

Rule: **if something is missing, add it to the framework, not to one app.** An app that needs a new component
proposes it here, with a demo on the right `/design` page, so every app gets it.

## Tokens

Use the name, never the raw value.

* Colour: `--ax-blue`, `--ax-space`, `--ax-silver`, `--ax-cyan`; surfaces `--ax-panel`, `--ax-panel-2`,
  `--ax-field`, `--ax-deep`; text `--ax-text`, `--ax-muted`; status `--ax-success`, `--ax-warning`, `--ax-danger`.
* Chart series: `--ax-series-1` to `--ax-series-6`, always in that order.
* Spacing: `--ax-s-1` (4 px) to `--ax-s-9` (96 px). Bootstrap's spacing utilities (`p-4`, `g-4`, `mb-3`) sit on the
  same steps and are what views normally use.
* Corners: `--ax-r-sm` 6 px, `--ax-r-md` 10 px, `--ax-r-lg` 12 px, `--ax-r-xl` 14 px.
* Time: `--ax-t-fast` .15s, `--ax-t` .25s, `--ax-t-slow` .6s, `--ax-t-flow` .9s.
* Easing: `--ax-ease` (settle), `--ax-ease-in` (leave), `--ax-ease-io` (travel).
* Light: `--ax-glow-sm`, `--ax-glow`, `--ax-glow-lg`, `--ax-lift`.

## Motion in one table

| Attribute or call | Effect |
| --- | --- |
| `data-ax-reveal="up\|down\|left\|right\|zoom\|fade"` | Arrives once when scrolled into view |
| `data-ax-stagger` (on the parent) | Its reveal children arrive one after another |
| `data-ax-count="1284"` (`data-ax-decimals="2"`) | Counts up to the number |
| `data-ax-parallax="0.2"` | Drifts against the scroll. Negative lags (far), positive leads (near). Keep within -0.3 to 0.35 |
| `data-ax-scene` + `data-ax-depth="24"` | Layers shift with the pointer, by depth in pixels |
| `data-ax-progress="pin\|view"` | Sets `--ax-p` (0 to 1) from the scroll position for CSS to use |
| `data-ax-tilt="9"` | Leans towards the pointer, at most that many degrees |
| `data-ax-construct="tiles\|materialise\|boot\|wire\|chars\|decode\|expand"` | Builds itself when first seen |
| `Axiom.construct(el, type)` | The same, from a script. Returns a promise |
| `Axiom.destroy(el, type, { collapse, origin })` | `collapse`, `dissolve`, `powerdown`, `shatter`, `scatter`. The element stays in the page, hidden and marked `data-ax-gone`, until you remove it |
| `Axiom.explode(el)` | Blows the element apart with sparks and a ring |
| `Axiom.burst(x, y)` | Sparks from a point on screen |
| `data-ax-do="construct\|destroy\|explode\|burst\|toggle\|replay\|cycle"` with `data-ax-target`, `data-ax-type` | A button that runs a flow, no script needed |
| `Axiom.toast(message, { tone })` | A short message: `success`, `warning`, `danger`, `info` |

What each flow **means** (and so when it may be used) is on its page and in `src/content/design.js`:
parallax is depth, construct is arrival, destroy is removal, explode is release.

Guarantees, checked by tests where they can be:

* Every page reads and works with scripts off. Reveal content is hidden only under `html.ax-js`.
* With "reduce motion" set on the device, flows jump to their end state, parallax stops and continuous accents are
  removed. The busy spinner keeps turning, slowly, because a stopped spinner reads as broken.
* No inline styles or scripts. The scripts set positions through the CSS object model, which the app's content
  security policy allows; nothing in `helmet`'s policy was loosened for the design system.
* Flows animate `transform`, `opacity` and `clip-path`. Two (`boot`, `powerdown`) also use a brief brightness filter.
* `shatter`, `tiles` and `explode` copy the element once per shard (up to 70 copies). Use them on one card-sized,
  self-contained component, not on a table or a whole section.

## Charts

A chart is a `<figure class="ax-chart" data-ax-chart="…">` wrapped around an ordinary `<table>`. The table is the
data, the fallback without scripts, and what "Show the numbers" opens. Render the route with `charts: true` so the
chart files load:

```js
res.render('reports/income', { title: 'Income', charts: true, rows });
```

Charts are glass. Put the figure in `<div class="ax-card ax-glass p-4">` and the section in `.ax-ambient` (soft blue
light for the glass to blur); fills fade from the series colour to clear, lines glow, and the read-out is a blurred
panel. Where a browser has no `backdrop-filter`, `.ax-glass` falls back to the ordinary card surface. Every chart
answers the pointer: a read-out under it, the series picked out when its legend name is hovered or focused, and
arrow keys when the chart has focus. Gauges and trend lines carry a native hover title.

Options: `data-ax-prefix="R "`, `data-ax-suffix="%"`, `data-ax-height="280"`, `data-ax-target="120"` with
`data-ax-target-label="Capacity"`, `data-ax-label` for the spoken name when there is no caption. A cell can carry
the raw number in `data-value` and show formatted text. After adding charts to a page from a script, call
`Axiom.charts()`.

The six series colours were checked with the palette validator used for this work, against the card surface
`#111A24`: every colour sits in the same lightness band, clears 3:1 contrast, and neighbouring colours stay apart
for the common kinds of colour-blindness (worst neighbouring pair ΔE 11.1; the floor is 8). Series 1 is Axiom Blue
one step deeper (`#00ABEB`) because `#00AEEF` itself is just outside the band. Changing a series colour or the order
means running that check again.

## Known limits

* Dark only. A light theme is not part of the brand.
* The chart script covers the forms above. Scatter plots, maps and heatmaps are not included; add them here when an
  app first needs one.
* Pinned scenes rely on `position: sticky`; an ancestor with `overflow: hidden` breaks them. The page body uses
  `overflow-x: clip`, which does not.
* The flows have been checked in Chromium at desktop and phone widths. Safari and Firefox have not been tested in
  this repository yet; the features used (`@property`, Web Animations, `clip-path`, `overflow: clip`) are in the
  current versions of both.
