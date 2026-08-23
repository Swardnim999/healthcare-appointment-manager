import crypto from "crypto";

const VALID_REQUEST_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/;

/**
 * Middleware that assigns or preserves a unique correlation/request ID for each request.
 * Sets `req.id` and the `X-Request-ID` response header.
 */
export function requestIdMiddleware(req, res, next) {
  const incomingId = req.headers["x-request-id"] || req.headers["x-correlation-id"];

  let requestId;
  if (typeof incomingId === "string" && VALID_REQUEST_ID_REGEX.test(incomingId)) {
    requestId = incomingId;
  } else {
    requestId = crypto.randomUUID();
  }

  req.id = requestId;
  res.setHeader("X-Request-ID", requestId);
  next();
}
