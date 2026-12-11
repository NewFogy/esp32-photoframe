// Time limits for requests to the frame.

// A signal that aborts after ms. AbortSignal.timeout is missing from browsers
// older than Safari 16, where using it would fail every upload.
export function timeoutSignal(ms) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

// Whether a fetch error is the timeout above (named differently by each way of making it)
export function isTimeout(error) {
  return !!error && (error.name === "TimeoutError" || error.name === "AbortError");
}
