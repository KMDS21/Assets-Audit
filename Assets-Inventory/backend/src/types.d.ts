import type { AccessContext } from "./lib/access.ts";

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      actor?: AccessContext;
      /** Set by optionalAuth when an Authorization header was supplied but invalid. */
      authError?: Error;
      refreshToken?: string;
    }
  }
}

export {};
