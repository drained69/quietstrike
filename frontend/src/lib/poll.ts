/**
 * Read until the answer is what a just-mined transaction should have produced. Public RPC nodes can lag a block or two
 * behind the receipt. Returns the last answer either way; the caller decides what an unexpected one means.
 */
export async function readUntil<T>(read: () => Promise<T>, ok: (x: T) => boolean, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const x = await read();
    if (ok(x) || Date.now() > end) return x;
    await new Promise((r) => setTimeout(r, 1_000));
  }
}
