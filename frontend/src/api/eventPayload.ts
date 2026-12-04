/**
 * The text of a server-sent event. The DOM types `MessageEvent.data` as `any`,
 * which would leak `any` into every handler that parses it. Reading it as
 * `unknown` and keeping only text lets the compiler check what the handler does
 * next. A payload that is not text reads as an empty string, which no parser
 * accepts.
 */
export function eventText(message: MessageEvent<unknown>): string {
  const { data } = message;
  return typeof data === 'string' ? data : '';
}
