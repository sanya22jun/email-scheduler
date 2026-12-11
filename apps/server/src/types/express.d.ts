// Augments Express's Request with the authenticated user set by requireAuth.
// Uses the global `Express` namespace that @types/express-serve-static-core merges into Request.

export interface AuthUser {
  id: string;
}

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth; absent on unauthenticated routes. */
      user?: AuthUser;
    }
  }
}
