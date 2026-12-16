import { SetMetadata } from "@nestjs/common";

export const SKIP_ORIGIN_CHECK_KEY = "skipOriginCheck";

/**
 * Opt a route out of the OriginGuard CSRF allowlist. Only for public routes that a
 * third-party site legitimately POSTs the browser to and that change no state
 * (e.g. the myPOS return redirect).
 */
export const SkipOriginCheck = () => SetMetadata(SKIP_ORIGIN_CHECK_KEY, true);
