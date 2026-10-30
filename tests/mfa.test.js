import test from 'node:test';
import assert from 'node:assert/strict';
import { base32,totp,matchingStep } from '../server/next/mfa.js';
test('authenticator uses standard time counters, rejects replay and bounds clock drift',()=>{
  const secret=base32(Buffer.from('12345678901234567890'));
  assert.equal(totp(secret,1),'287082'); // RFC 6238 SHA-1 vector at 59 seconds, truncated to six digits.
  assert.equal(matchingStep(secret,'287082',59000),1);
  assert.equal(matchingStep(secret,'287082',59000,1),null);
  assert.equal(matchingStep(secret,'287082',120000),null);
  assert.equal(matchingStep(secret,'wrong',59000),null);
});
