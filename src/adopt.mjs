/**
 * Install a stylesheet: a constructable stylesheet where available, a <style>
 * element otherwise. Returns a function that removes it. Whoever calls this
 * owns the removal; sources get the tracked `context.adoptCss` instead.
 */
export const installCss = (win, doc, prefix, text) => {
  if (win.CSSStyleSheet && doc && "adoptedStyleSheets" in doc) {
    try {
      const sheet = new win.CSSStyleSheet();
      sheet.replaceSync(text);
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
      return () => {
        doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((s) => s !== sheet);
      };
    } catch {
      // fall through to <style>
    }
  }
  const style = doc.createElement("style");
  style.dataset.cssSignals = prefix;
  style.textContent = text;
  (doc.head ?? doc.documentElement).append(style);
  return () => style.remove();
};
