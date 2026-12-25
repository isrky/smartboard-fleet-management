import { boardUrl } from './fake-board';

// Settings the API reads when it is first imported. Every test file imports this one first, because
// `bun test` runs them all in one process.
process.env.BETTER_AUTH_SECRET ??= 'mobile-api-tests-only-secret-0123456789';
process.env.ADDRESS_HEADER = 'x-test-ip';
process.env.WEB_ORIGIN = 'https://console.test';
process.env.GATEWAY_INTERNAL_URL = boardUrl;
delete process.env.MOBILE_DEV_TUNNEL;
