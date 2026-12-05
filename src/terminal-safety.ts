/** Visible escape for terminal controls and bidi formatting. Keep newlines and
 * tabs; never interpret model/provider/preview content as terminal commands.
 * This is not redaction and does not change the underlying tool arguments. */
export function terminalText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
}
