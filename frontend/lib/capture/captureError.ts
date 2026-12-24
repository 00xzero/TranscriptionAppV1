/**
 * An upload failure whose message is ours, written for the person. Any other
 * error (a browser's "Failed to fetch", a server's text) goes to the console
 * and is shown as a fixed sentence instead.
 */
export class CaptureError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CaptureError'
  }
}
