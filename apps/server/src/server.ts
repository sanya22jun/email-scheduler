// Entry point: HTTP API + Bull Board. Implemented in Phase 2.
import type { ApiErrorBody } from '@app/shared';

const notImplemented: ApiErrorBody = {
  error: { code: 'NOT_IMPLEMENTED', message: 'API server is scaffolded; see Phase 2.' },
};

console.log(JSON.stringify(notImplemented));
