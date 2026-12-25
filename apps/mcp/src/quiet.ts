/**
 * Over stdio, stdout carries the MCP protocol and nothing else. Anything the shared code logs goes
 * to stderr instead, where MCP clients show it as the server's log. Imported first.
 */
const toStderr = (...args: unknown[]) => console.error(...args);
console.log = toStderr;
console.info = toStderr;
console.debug = toStderr;
