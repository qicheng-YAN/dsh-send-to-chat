/**
 * Host half of the Send to DSH bundle.
 *
 * The plugin has no host-side work: its whole behaviour lives in the browser
 * half (`client.js`), which adds context-menu actions to file, folder and
 * document-preview selection targets. This entry only makes the bundle
 * loadable.
 */

/** Register nothing on the host side. */
export function apply() {}
