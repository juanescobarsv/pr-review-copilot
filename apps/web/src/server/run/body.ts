/**
 * Reads a request body as text and stops once it passes `maxChars`, so a chunked upload with no
 * Content-Length cannot make the server buffer an unbounded body. Returns null when too large.
 */
export async function readCappedText(request: Request, maxChars: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > maxChars) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
  }
  return text + decoder.decode();
}
