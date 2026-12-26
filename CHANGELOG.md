# Changelog

## 0.1.0 (2026-12-26)

**Added**

- `signals.remove(source)` stops one source: its listeners, loops and
  stylesheets, and the properties nothing else in the instance wrote.
- `build-css.mjs --help`.

**Fixed**

- Disposing one of two instances with the same prefix and target no longer
  deletes the values the other one wrote, and an instance rewrites a value the
  other had changed.
- `pointer()` updates the position on `pointerdown`, so a touch tap counts.
- `dispose()` removes stylesheets installed with `context.adoptCss` even when
  the source did not return the remover.
- Types: `./sources` and `./css` declare only what they export, and
  `Symbol.dispose` no longer needs `esnext.disposable` in the consumer's `lib`.
- `date()` rejects an unusable `label` with an error that names it, and no
  longer arms a timer when created in a hidden tab.
- `cycle()` registers controls added after start.
- `input()` follows a form reset.
- `microphoneAnalyser()` no longer waits for `AudioContext.resume()`. Where
  audio is blocked that promise can stay pending, which kept `stop()` from the
  caller and the microphone open. The analyser reads silence until the context
  runs, and a rejected `resume()` is no longer an error.
- `microphoneAnalyser()` releases the microphone when setup throws after the
  stream opened (for example an invalid `fftSize`).

**Changed**

- `engines.node` is `>=26.0.0` (was `>=24.0.0`).
- `date()` writes `+` in a time zone name as `plus`, so `Etc/GMT+5` publishes
  `date-etc-gmt-plus-5-*` (it used to share `date-etc-gmt-5-*` with
  `Etc/GMT-5`).
- `build-css.mjs` writes `utils.css` next to `--out` by default, not to
  `css/utils.css` in the current directory, and refuses the same file for both.

**Upgrading**

- `^0.0.0` matches only `0.0.0`; change the range.
- Needs Node 26 or later (0.0.0 said 24). This concerns the `scripts/` and
  tests; browsers are not affected.
- `date()` with a zone such as `Etc/GMT+5`: rename `date-etc-gmt-5-*` in your
  CSS to `date-etc-gmt-plus-5-*`.
- `build-css.mjs` without a path for `utils.css` now writes it next to `--out`.
- TypeScript: `./sources` and `./css` no longer declare names that they do not
  export. Import those from `@johnhenry/css-signals`.

## 0.0.0 -- initial release (2026-09-20)

A rewrite, not a port, of the `johnhenry/lib` modules `css-model` and its
plugins, and the `css-variables-*` modules -- those were never published to
npm, so there is no earlier unscoped version to restart from and no
deprecation to issue; `0.0.0` is the first version under any name, not a
maturity signal.

**Added**

- `createSignals({ prefix, target, window, register, signal })` -- runtime
  prefix, batched per-frame writes, single-`AbortSignal` teardown, typed
  property registration, and `define()` for names only known at runtime.
- Sources: `pointer`, `scroll`, `viewport`, `keyboard`, `date`, `gamepad`,
  `audio` (+ `microphoneAnalyser`), `input`, `cycle`, `random`, `framed`.
- Native scroll progress via CSS scroll timelines, with a JS fallback, a
  cascade-layered rule, conflict detection, and one shared stylesheet per
  document.
- `sourcesCss()`, `functionsCss()` and `scripts/build-css.mjs` to generate
  static CSS (`css/signals.css`, `css/utils.css`) for any prefix.
- `--{prefix}-progress()`, `-lerp()`, `-map()` CSS functions (optional).
- `examples/demo.html` and `examples/verify.html` (a self-checking page).

**Fixed relative to the originals**

- Scroll ratio no longer becomes `NaN` / `Infinity` on a page that cannot
  scroll, and is clamped for rubber-band over-scroll.
- Scroll extent uses `scrollHeight - clientHeight` and refreshes on content
  resize via `ResizeObserver` (previously only on scroll/resize/load).
- Pointer uses Pointer Events (touch and pen), not `mousemove`.
- Keyboard releases held keys on blur, tab hide and Meta release; previously
  they could stick.
- Gamepad no longer logs to the console every 50 ms, and polls per frame only
  while a pad is connected instead of on a timer forever.
- Audio publishes a handful of values instead of one custom property per
  sample every frame.
- Date ticks on second boundaries, pauses while hidden, supports any time zone,
  and uses Temporal when available.
- Input reads controls at start instead of only after the first event.
- No side effects on import; nothing runs until `createSignals().use()`.
- Modules no longer import each other by pinned relative version path.

**Dropped, with reasons**

- `-str` twin variables: use `counter-set: n var(--x); content: counter(n)`
  for integers.
- Derived angle/magnitude, `random` scaling (`multiplier`/`floor`/`ceil`),
  audio colour encoding, gamepad `id`: CSS does these natively
  (`atan2()`, `hypot()`, `round()`, `color-mix()`).
- `style-animator` (a JS frame loop, and its `step` was ignored): registered
  properties take a plain CSS `transition`; verified in Chrome and Firefox.
- `css-model-output` (reflects variables back into DOM text via a
  MutationObserver): the inverse direction, not a signal source.
- `css-model-presentation` (slide layout from scroll position): scroll-driven
  animations with `view()` cover it natively.

**Found by testing in real browsers** (none showed up under jsdom)

- WebKit 18 rejects `<string>` registrations with any initial value. Strings
  now use `*`, and a refused registration warns instead of throwing.
- In a browser without `@function`, the "fallback declaration first" pattern
  silently produces `unset`; the docs and helpers use an `@supports` gate.
- jsdom's `CSS.supports()` reports scroll timelines as supported, and an
  iframe's window rejects a Node-realm `AbortSignal` (the core now builds its
  `AbortController` from the target window).

**Docs**

- Documented that there is no JS getter for a signal's value (`set()`,
  `name()`, `define()` only write) -- a deliberate one-way design, not a
  gap; see "One-way by design (no JS read-back)" in `README.md`. Confirmed
  `getComputedStyle(el).getPropertyValue("--sig-viewport-width")` is the
  correct, standard way to read one back, in real headless Chrome.
