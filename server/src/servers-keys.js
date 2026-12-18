// SSH keys for agent servers: ed25519 key pairs in OpenSSH's own formats (the public line
// "ssh-ed25519 AAAA… comment" and an unencrypted "-----BEGIN OPENSSH PRIVATE KEY-----" file), made
// with node:crypto so neither the API nor the gateway needs ssh-keygen. The API keeps only the
// public halves; a private key is handed out once.
import crypto from 'node:crypto';

const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const str = (b) => Buffer.concat([u32(Buffer.byteLength(b)), Buffer.from(b)]);

export const KEY_LINE = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2}( [\w.@-]{0,60})?$/;

/** "SHA256:…" as `ssh-keygen -l` prints it, from the key blob (the base64 part of the public line). */
export const fingerprintOf = (blob) => `SHA256:${crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;

/** A new ed25519 key pair: { publicKey (one line), privateKey (OpenSSH file), fingerprint }. */
export function sshKeyPair(comment = '') {
  comment = String(comment).replace(/[^\w.@-]/g, '').slice(0, 60);
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url');
  const blob = Buffer.concat([str('ssh-ed25519'), str(pub)]);
  const check = crypto.randomBytes(4);
  let secret = Buffer.concat([check, check, str('ssh-ed25519'), str(pub), str(Buffer.concat([seed, pub])), str(comment)]);
  const pad = [];
  for (let i = 1; (secret.length + pad.length) % 8; i++) pad.push(i);
  secret = Buffer.concat([secret, Buffer.from(pad)]);
  const body = Buffer.concat([Buffer.from('openssh-key-v1\0'), str('none'), str('none'), str(''), u32(1), str(blob), str(secret)]);
  const lines = body.toString('base64').match(/.{1,70}/g).join('\n');
  return {
    publicKey: `ssh-ed25519 ${blob.toString('base64')}${comment ? ` ${comment}` : ''}`,
    privateKey: `-----BEGIN OPENSSH PRIVATE KEY-----\n${lines}\n-----END OPENSSH PRIVATE KEY-----\n`,
    fingerprint: fingerprintOf(blob),
  };
}

/** The fingerprint of a public key line, or null if it isn't an ed25519 key line. */
export function publicKeyFingerprint(line) {
  if (!KEY_LINE.test(String(line))) return null;
  return fingerprintOf(Buffer.from(String(line).split(' ')[1], 'base64'));
}
