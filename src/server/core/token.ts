import { randomBytes } from 'node:crypto';

/** For links that let their reader in. Too long to guess. */
export const newToken = () => randomBytes(24).toString('base64url');
