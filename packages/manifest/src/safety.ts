// Shared by the scanner and the browser engine, so it must stay free of dependencies.

const DESTRUCTIVE = /\b(delete|remove|erase|destroy|deactivate|unsubscribe|cancel|buy|pay|purchase|checkout|check out|place order|log ?out|sign ?out)\b/i;
const UNSAFE_PATH = /(^|[/_-])(log-?out|sign-?out|delete|remove|destroy|unsubscribe|deactivate)([/_.-]|$)/i;

/** The name of an action a visitor should confirm first. */
export const isDestructiveLabel = (label: string) => DESTRUCTIVE.test(label);
/** Opening this address with a plain visit can change something. */
export const isUnsafePath = (path: string) => UNSAFE_PATH.test(path);
