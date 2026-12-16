/*
 * Purpose: the landing page (/): logo, name and one line, no actions (D-04).
 * Added: v1.1.0
 * Notes: the markup is static in index.html; this module only fills in the translated line.
 */
export async function mount(ctx) {
  ctx.applyStrings();
}
