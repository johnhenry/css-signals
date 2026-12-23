import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  audio, createSignals, cycle, date, input, microphoneAnalyser, pointer, scroll, viewport,
} from "../src/index.mjs";
import {
  closeWindows, installedCss, makeWindow, nextFrame, read, setScrollGeometry, stubAnimationName,
} from "./_dom.mjs";

after(closeWindows);

const resize = (win, width) => {
  Object.defineProperty(win, "innerWidth", { value: width, configurable: true });
  win.dispatchEvent(new win.Event("resize"));
};

const nativeWindow = () => {
  const win = makeWindow();
  win.CSS = { supports: () => true };
  stubAnimationName(win);
  return win;
};

const fakeAnalyser = () => ({
  fftSize: 32,
  frequencyBinCount: 16,
  getByteTimeDomainData: (a) => a.fill(255),
  getByteFrequencyData: (a) => a.fill(255),
});

// ---- instances sharing a prefix and target ---------------------------------

test("same prefix: disposing one instance keeps the other's values", () => {
  const win = makeWindow();
  resize(win, 800);
  const a = createSignals({ window: win }).use(viewport());
  const b = createSignals({ window: win }).use(viewport());
  a.flush();
  b.flush();
  a.dispose();
  resize(win, 800);
  b.flush();
  assert.equal(read(win, "--sig-viewport-width"), "800");
  b.dispose();
  assert.equal(read(win, "--sig-viewport-width"), "", "the last user removes it");
});

test("same prefix: a value is rewritten after another instance changed it", () => {
  const win = makeWindow();
  const a = createSignals({ window: win });
  const b = createSignals({ window: win });
  for (const [instance, value] of [[a, 1], [b, 2], [a, 1]]) {
    instance.set("x", value);
    instance.flush();
  }
  assert.equal(read(win, "--sig-x"), "1");
});

// ---- pointer ---------------------------------------------------------------

test("pointer: a tap (pointerdown with no pointermove) sets the position", () => {
  const win = makeWindow();
  const s = createSignals({ window: win }).use(pointer());
  win.document.dispatchEvent(new win.MouseEvent("pointerdown", { clientX: 123, clientY: 45 }));
  s.flush();
  assert.equal(read(win, "--sig-pointer-x"), "123");
  assert.equal(read(win, "--sig-pointer-y"), "45");
  assert.equal(read(win, "--sig-pointer-x-progress"), String(123 / win.innerWidth));
  assert.equal(read(win, "--sig-pointer-y-progress"), String(45 / win.innerHeight));
  assert.equal(read(win, "--sig-pointer-inside"), "1");
  assert.equal(read(win, "--sig-pointer-down"), "1");
});

// ---- adoptCss --------------------------------------------------------------

test("dispose removes stylesheets a source installed and did not return a remover for", () => {
  const win = makeWindow();
  const s = createSignals({ window: win }).use({
    name: "styled",
    start: ({ adoptCss }) => void adoptCss(":root { color: red }"),
  });
  assert.equal(installedCss(win).length, 1);
  s.dispose();
  assert.equal(installedCss(win).length, 0);
});

test("native scroll: disposing the first instance leaves the shared rule for the second", () => {
  const win = nativeWindow();
  const a = createSignals({ window: win, prefix: "a" }).use(scroll());
  const b = createSignals({ window: win, prefix: "b" }).use(scroll());
  a.dispose();
  assert.equal(installedCss(win).length, 1);
  assert.match(installedCss(win)[0], /b-scroll-y-progress/);
  b.dispose();
  assert.equal(installedCss(win).length, 0);
});

// ---- remove ----------------------------------------------------------------

test("remove: stops one source and clears what only it wrote", async () => {
  const win = makeWindow();
  const mic = audio({ analyser: fakeAnalyser() });
  let cancelled = 0;
  const cancel = win.cancelAnimationFrame.bind(win);
  win.cancelAnimationFrame = (id) => ((cancelled += 1), cancel(id));
  const s = createSignals({ window: win }).use(viewport(), mic);
  s.flush();
  assert.equal(read(win, "--sig-audio-bass"), "1");

  s.remove(mic);
  assert.ok(cancelled > 0, "the audio loop was cancelled");
  assert.equal(read(win, "--sig-audio-bass"), "");
  await nextFrame(win);
  await nextFrame(win);
  assert.equal(read(win, "--sig-audio-bass"), "", "nothing writes it again");

  resize(win, 640);
  s.flush();
  assert.equal(read(win, "--sig-viewport-width"), "640", "other sources keep running");
  s.remove(mic); // a second remove is a no-op
  s.use(mic);
  s.flush();
  assert.equal(read(win, "--sig-audio-bass"), "1", "can be added again");
  s.dispose();
});

test("remove: runs the cleanup, aborts the source's signal and removes its stylesheets", () => {
  const win = makeWindow();
  const calls = [];
  let context;
  const source = {
    name: "custom",
    start(ctx) {
      context = ctx;
      ctx.adoptCss(":root { color: red }");
      ctx.set("custom", 1);
      return () => calls.push("cleanup");
    },
  };
  const s = createSignals({ window: win }).use(source);
  s.flush();
  assert.equal(s.remove(source), s);
  assert.equal(context.signal.aborted, true);
  assert.deepEqual(calls, ["cleanup"]);
  assert.equal(installedCss(win).length, 0);
  context.set("custom", 2);
  s.flush();
  assert.equal(read(win, "--sig-custom"), "");
  s.dispose();
  assert.deepEqual(calls, ["cleanup"], "cleanup does not run twice");
});

test("remove: keeps a property another source or set() also wrote", () => {
  const win = makeWindow();
  const writer = (value) => ({ name: "w", start: ({ set }) => set("x", value) });
  const first = writer(1);
  const second = writer(2);
  const s = createSignals({ window: win }).use(first, second);
  s.flush();
  s.remove(second);
  assert.equal(read(win, "--sig-x"), "2");
  s.set("x", 3);
  s.flush();
  s.remove(first);
  assert.equal(read(win, "--sig-x"), "3");
  s.dispose();
  assert.equal(read(win, "--sig-x"), "");
});

test("remove: native scroll releases its rule", () => {
  const win = nativeWindow();
  setScrollGeometry(win, {});
  const source = scroll();
  const s = createSignals({ window: win }).use(source);
  s.remove(source);
  assert.equal(installedCss(win).length, 0);
  s.dispose();
});

// ---- date ------------------------------------------------------------------

const fields = (options) => Object.keys(date(options).properties);

test("date: an unusable label is rejected with an error that names it", () => {
  assert.throws(() => date({ label: "New York" }), /date: invalid label "New York"/);
});

test("date: zones that differ only in sign get different names", () => {
  assert.ok(fields({ timeZone: "Etc/GMT+5" }).includes("date-etc-gmt-plus-5-second"));
  assert.ok(fields({ timeZone: "Etc/GMT-5" }).includes("date-etc-gmt-5-second"));
});

test("date: no timer is armed when created in a hidden tab", () => {
  const win = makeWindow();
  const timers = [];
  win.setTimeout = (fn, ms) => (timers.push({ fn, ms }), timers.length);
  win.clearTimeout = () => {};
  Object.defineProperty(win.document, "hidden", { value: true, configurable: true });
  const s = createSignals({ window: win }).use(date({ utc: true, temporal: false, now: () => 0 }));
  s.flush();
  assert.equal(timers.length, 0);
  assert.equal(read(win, "--sig-date-utc-year"), "1970", "initial values are still published");

  Object.defineProperty(win.document, "hidden", { value: false, configurable: true });
  win.document.dispatchEvent(new win.Event("visibilitychange"));
  assert.equal(timers.length, 1);
  s.dispose();
});

// ---- cycle and input -------------------------------------------------------

test("cycle: a control added after start is registered on its first click", () => {
  const win = makeWindow();
  const names = [];
  win.CSS = { supports: () => false, registerProperty: (def) => names.push(def.name) };
  const s = createSignals({ window: win }).use(cycle());
  win.document.body.innerHTML = `<button data-signal-cycle="late" data-signal-values="a;b">go</button>`;
  win.document.querySelector("button").click();
  s.flush();
  assert.deepEqual(names, ["--sig-cycle-late", "--sig-cycle-late-index"]);
  assert.equal(read(win, "--sig-cycle-late"), "a");
  s.dispose();
});

test("input: values follow a form reset", async () => {
  const win = makeWindow();
  win.document.body.innerHTML = `<form>
    <input type="range" data-signal="v" min="0" max="100" value="10">
    <input type="checkbox" data-signal="c">
    <input type="radio" name="r" data-signal="r" value="a">
  </form>`;
  const s = createSignals({ window: win }).use(input());
  const [range, box, radio] = win.document.querySelectorAll("input");
  range.value = "90";
  box.checked = true;
  radio.checked = true;
  for (const el of [range, box, radio]) el.dispatchEvent(new win.Event("input", { bubbles: true }));
  s.flush();
  assert.equal(read(win, "--sig-input-v"), "90");

  win.document.querySelector("form").reset();
  await new Promise((done) => win.setTimeout(done, 5));
  s.flush();
  assert.equal(read(win, "--sig-input-v"), "10");
  assert.equal(read(win, "--sig-input-c"), "0");
  assert.equal(read(win, "--sig-input-r"), "", "no radio is checked, as at start");
  s.dispose();
});

// ---- build-css -------------------------------------------------------------

const script = resolve("scripts/build-css.mjs");
const run = (cwd, ...args) =>
  execFileSync(process.execPath, [script, ...args], { cwd, stdio: "pipe" }).toString();

test("build-css: utils.css goes next to --out, not into the current directory", () => {
  const dir = mkdtempSync(join(tmpdir(), "css-signals-"));
  run(dir, "--prefix", "app", "--out", "public/signals.css");
  assert.ok(existsSync(join(dir, "public/utils.css")));
  assert.ok(!existsSync(join(dir, "css")));
  rmSync(dir, { recursive: true });
});

test("build-css: --out and --utils-out may not be the same file", () => {
  const dir = mkdtempSync(join(tmpdir(), "css-signals-"));
  assert.throws(() => run(dir, "--out", "utils.css"), /same file/);
  assert.ok(!existsSync(join(dir, "utils.css")));
  rmSync(dir, { recursive: true });
});

test("build-css: --help prints usage and writes nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "css-signals-"));
  assert.match(run(dir, "--help"), /--utils-out/);
  assert.ok(!existsSync(join(dir, "css")));
  rmSync(dir, { recursive: true });
});

// ---- microphoneAnalyser ------------------------------------------------------

const fakeMic = ({ resume, createAnalyser = () => ({ fftSize: 2048 }) }) => {
  const log = [];
  class FakeAudioContext {
    state = "suspended";
    resume = () => resume(log);
    close = async () => log.push("closed");
    createAnalyser = createAnalyser;
    createMediaStreamSource = () => ({ connect: () => log.push("connected") });
  }
  const win = {
    navigator: {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [{ stop: () => log.push("track stopped") }] }),
      },
    },
    AudioContext: FakeAudioContext,
  };
  return { win, log };
};

test("microphoneAnalyser: returns stop() while AudioContext.resume() is still pending", async () => {
  const { win, log } = fakeMic({ resume: () => new Promise(() => {}) });
  const timeout = new Promise((done) => setTimeout(done, 200, "hung"));
  const result = await Promise.race([microphoneAnalyser({ window: win }), timeout]);
  assert.notEqual(result, "hung", "microphoneAnalyser() waited on resume()");
  await result.stop();
  assert.deepEqual(log, ["connected", "track stopped", "closed"]);
});

test("microphoneAnalyser: a rejected resume() is not an error", async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  const { win } = fakeMic({ resume: () => Promise.reject(new Error("not allowed to start")) });
  const { stop } = await microphoneAnalyser({ window: win });
  await new Promise((done) => setTimeout(done, 0));
  process.off("unhandledRejection", onUnhandled);
  assert.deepEqual(unhandled, []);
  await stop();
});

test("microphoneAnalyser: releases the microphone when setup throws", async () => {
  const { win, log } = fakeMic({
    resume: async () => {},
    createAnalyser: () => {
      throw new Error("no analyser");
    },
  });
  await assert.rejects(microphoneAnalyser({ window: win }), /no analyser/);
  assert.deepEqual(log, ["track stopped", "closed"]);

  const tracks = [];
  const noContext = {
    navigator: {
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => tracks.push("stopped") }] }) },
    },
    AudioContext: class {
      constructor() {
        throw new Error("no context");
      }
    },
  };
  await assert.rejects(microphoneAnalyser({ window: noContext }), /no context/);
  assert.deepEqual(tracks, ["stopped"]);
});

// ---- types -----------------------------------------------------------------

const pkg = JSON.parse(readFileSync("package.json", "utf8"));

test("types: each subpath declares exactly what it exports at runtime", async () => {
  for (const subpath of ["./sources", "./css"]) {
    const { types, default: entry } = pkg.exports[subpath];
    const text = readFileSync(types, "utf8");
    const declared = [...text.matchAll(/export \{([^}]*)\}/g)]
      .flatMap((m) => m[1].split(","))
      .map((name) => name.trim())
      .filter(Boolean)
      .sort();
    const actual = Object.keys(await import(pathToFileURL(resolve(entry)).href)).sort();
    assert.deepEqual(declared, actual, subpath);
  }
});

test("types: Symbol.dispose is declared without extra consumer lib settings", () => {
  assert.match(readFileSync(pkg.types, "utf8"), /\/\/\/ <reference lib="esnext\.disposable" \/>/);
});
