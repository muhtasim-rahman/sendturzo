/*
 * Purpose: read and shape-check JSON request bodies with a hard size cap.
 * Added: v1.1.0
 * Notes: the body is read as a stream and abandoned as soon as it passes the cap, so a lying Content-Length or a chunked
 *   upload cannot make the Worker buffer a large body. Only application/json is accepted (a plain HTML form cannot send it).
 */
const JSON_TYPE = /^application\/json\b/i;

export async function readJson(request, maxBytes = 8192) {
  if (!JSON_TYPE.test(request.headers.get('Content-Type') || '')) return null;
  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** True when `value` is a string of length min..max that matches `pattern` (when given). */
export const isText = (value, min, max, pattern) => typeof value === 'string' && value.length >= min && value.length <= max && (!pattern || pattern.test(value));
