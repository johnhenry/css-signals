/**
 * core.mjs -- createSignals(): the one object that owns a prefix, a target
 * element, and a lifecycle.
 *
 * Sources (pointer, scroll, viewport, ...) never touch the DOM directly. They
 * receive a context and call `set(key, value)`. The core:
 *
 *   - names the property from the *runtime* prefix (`--{prefix}-{key}`), so
 *     the prefix is a constructor argument, not something baked into the
 *     source or the stylesheet;
 *   - registers each declared property (`CSS.registerProperty`) under that
 *     prefix;
 *   - batches writes to one flush per animation frame and skips writes whose
 *     value has not changed;
 *   - gives each source its own AbortSignal, so one can be torn down with
 *     `remove()` and all of them with `dispose()`.
 */
import { installCss } from "./adopt.mjs";
import { propertyName } from "./properties.mjs";

const PREFIX = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const KEY = /^[A-Za-z0-9_-]+$/;

// What has been written to each target, shared by every instance on it: two
// instances with the same prefix write the same properties, so neither may
// cache or remove one as if it were the only writer.
const targets = new WeakMap(); // element -> Map(property -> { text, users })

export function createSignals({
  prefix = "sig",
  target,
  window: win = globalThis,
  register = true,
  signal: outer,
} = {}) {
  if (typeof prefix !== "string" || (prefix !== "" && !PREFIX.test(prefix))) {
    throw new TypeError(
      `createSignals: invalid prefix ${JSON.stringify(prefix)}. ` +
        `Use "" or a CSS identifier fragment (letters, digits, "-", "_"; not starting with a digit).`
    );
  }
  const doc = win.document;
  const root = target ?? doc?.documentElement;
  if (!root) {
    throw new TypeError("createSignals: no target element and no document.");
  }
  const isRoot = root === doc?.documentElement;

  const pending = new Map(); // property name -> next value
  const writers = new Map(); // property name -> who set it: source entries, or `api`
  let entries = []; // one per used source
  let written = targets.get(root);
  if (!written) targets.set(root, (written = new Map()));
  const user = {}; // identifies this instance in `written`
  let frame = null;
  let disposed = false;

  const name = (key) => propertyName(prefix, key);

  const flush = () => {
    frame = null;
    for (const [property, value] of pending) {
      const text = String(value);
      let record = written.get(property);
      if (!record) written.set(property, (record = { text: undefined, users: new Set() }));
      record.users.add(user);
      if (record.text === text) continue;
      root.style.setProperty(property, text);
      record.text = text;
    }
    pending.clear();
  };

  /** Stop using a property; the last instance to do so removes it. */
  const release = (property) => {
    const record = written.get(property);
    if (!record?.users.delete(user) || record.users.size) return;
    root.style.removeProperty(property);
    written.delete(property);
  };

  const schedule = () => {
    if (frame !== null) return;
    if (typeof win.requestAnimationFrame === "function") {
      frame = win.requestAnimationFrame(flush);
    } else {
      frame = 0;
      queueMicrotask(() => {
        if (frame === 0) flush();
      });
    }
  };

  const write = (writer, key, value) => {
    if (disposed || writer.removed) return;
    if (typeof key !== "string" || !KEY.test(key)) {
      throw new TypeError(`set: invalid key ${JSON.stringify(key)}.`);
    }
    if (typeof value === "boolean") value = value ? 1 : 0;
    // NaN and +/-Infinity are not valid <number>s; writing them would
    // invalidate the property. Leave the previous value in place.
    if (typeof value === "number" && !Number.isFinite(value)) return;
    const property = name(key);
    let by = writers.get(property);
    if (!by) writers.set(property, (by = new Set()));
    by.add(writer);
    pending.set(property, value);
    schedule();
  };

  const set = (key, value) => write(api, key, value);

  const registerProperties = (properties = {}) => {
    if (!register || typeof win.CSS?.registerProperty !== "function") return;
    for (const [key, def] of Object.entries(properties)) {
      const { syntax = "*", initialValue, inherits = true } = def;
      try {
        win.CSS.registerProperty({
          name: name(key),
          syntax,
          inherits,
          ...(initialValue !== undefined && { initialValue: String(initialValue) }),
        });
      } catch (error) {
        // Registration is per-document and permanent. A second instance using
        // the same prefix re-registers the same names; that is fine.
        if (error?.name === "InvalidModificationError") continue;
        // A browser that refuses a registration (WebKit 18 rejects `<string>`,
        // for one) can still run the source: the value is just an untyped
        // custom property. Warn rather than throw out of use().
        win.console?.warn?.(
          `css-signals: could not register ${name(key)} as ${syntax}: ${error?.message ?? error}. ` +
            `It will work as an untyped custom property.`
        );
      }
    }
  };

  /**
   * Register one property whose name is only known at runtime (a key code, a
   * gamepad button, an input's name). Idempotent.
   */
  const define = (key, def) => registerProperties({ [key]: def });

  const contextFor = (entry) =>
    Object.freeze({
      prefix,
      target: root,
      window: win,
      document: doc,
      signal: entry.controller.signal,
      isRoot,
      set: (key, value) => write(entry, key, value),
      name,
      define,
      // A stylesheet for as long as the source is in use. Returns a remover.
      adoptCss: (text) => {
        if (entry.removed) return () => {};
        const uninstall = installCss(win, doc, prefix, text);
        const remover = () => {
          if (entry.sheets.delete(remover)) uninstall();
        };
        entry.sheets.add(remover);
        return remover;
      },
    });

  const use = (...sources) => {
    if (disposed) throw new Error("createSignals: already disposed.");
    for (const source of sources) {
      registerProperties(source.properties);
      const entry = {
        source,
        // Built from the target window's realm: an iframe's (or jsdom's)
        // addEventListener rejects an AbortSignal created in another realm.
        controller: new (win.AbortController ?? AbortController)(),
        sheets: new Set(),
        cleanup: null,
        removed: false,
      };
      entries.push(entry);
      const cleanup = source.start(contextFor(entry));
      if (typeof cleanup === "function") entry.cleanup = cleanup;
    }
    return api;
  };

  const abort = (entry) => {
    entry.removed = true;
    entry.controller.abort();
  };

  const clean = (entry) => {
    entry.cleanup?.();
    for (const remover of [...entry.sheets]) remover();
  };

  const remove = (...sources) => {
    if (disposed) return api;
    const gone = entries.filter((entry) => sources.includes(entry.source));
    entries = entries.filter((entry) => !gone.includes(entry));
    for (const entry of gone) {
      abort(entry);
      clean(entry);
      for (const [property, by] of writers) {
        if (!by.delete(entry) || by.size) continue;
        writers.delete(property);
        pending.delete(property);
        release(property);
      }
    }
    return api;
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const entry of entries) abort(entry);
    if (frame !== null && frame !== 0 && typeof win.cancelAnimationFrame === "function") {
      win.cancelAnimationFrame(frame);
    }
    frame = null;
    pending.clear();
    for (const entry of entries.reverse()) clean(entry);
    entries = [];
    for (const property of writers.keys()) release(property);
    writers.clear();
  };

  const api = { prefix, target: root, name, set, define, use, remove, flush, dispose };
  if (Symbol.dispose) api[Symbol.dispose] = dispose;
  outer?.addEventListener("abort", dispose, { once: true });
  if (outer?.aborted) dispose();
  return api;
}
