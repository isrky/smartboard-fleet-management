// The web console's channel test: `core/notify.ts` bound to this process's environment.
import { env } from '$env/dynamic/private';
import { channelTester } from '../core/notify';

export { testNotice } from '../core/notify';
export const { sendTest, notifyCapabilities } = channelTester(() => env);
