// Shared by the scanner and the browser engine, so it must stay free of dependencies.

const DESTRUCTIVE = /\b(delete|remove|erase|destroy|deactivate|unsubscribe|cancel|buy|pay|purchase|place order|log ?out|sign ?out)\b/i;
/** Risky as a button, but only the next page as a link. */
const CHECKOUT = /\bcheck ?out\b/i;
const UNSAFE_PATH = /(^|[/_-])(log-?out|sign-?out|delete|remove|destroy|unsubscribe|deactivate)([/_.-]|$)/i;

/** The name of an action a visitor should confirm first. `opens` is for links that only open a page. */
export const isDestructiveLabel = (label: string, opens = false) => DESTRUCTIVE.test(label) || (!opens && CHECKOUT.test(label));
/** Opening this address with a plain visit can change something. */
export const isUnsafePath = (path: string) => UNSAFE_PATH.test(path);
