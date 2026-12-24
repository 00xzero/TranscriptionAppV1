/** The machine itself: the only place a stand-in engine may run. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Where an engine's API is. The browser tests set `override` to a stand-in on
 * the same machine. Any other address is refused, and so is any override on a
 * deployment, so audio and keys can never be sent somewhere else by a setting.
 */
export function engineAddress(name: string, realAddress: string): string {
    const override = process.env[name];
    if (!override) return realAddress;
    if (process.env.VERCEL_ENV || !LOOPBACK_HOSTS.has(new URL(override).hostname)) {
        throw new Error(`${name} is only for tests on this machine`);
    }
    return override.replace(/\/$/, "");
}
