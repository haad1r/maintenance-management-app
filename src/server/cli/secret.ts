import { randomBytes } from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';

// Nothing is saved here. Copy these into the settings of the live app, once.
const { publicKey, privateKey } = generateVAPIDKeys();
console.log(`SESSION_SECRET=${randomBytes(48).toString('base64url')}\nVAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}`);
