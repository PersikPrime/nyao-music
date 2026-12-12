import { createRemoteJWKSet, jwtVerify } from 'jose';

export class GoogleOIDC {
  constructor({ clientId, clientSecret, redirectUri, fetchFn = fetch, keys } = {}) {
    Object.assign(this, { clientId, clientSecret, redirectUri, fetchFn });
    this.keys = keys || createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
  }

  get configured() { return !!(this.clientId && this.clientSecret && this.redirectUri); }

  authUrl({ state, challenge, nonce }) {
    const params = new URLSearchParams({
      client_id: this.clientId, redirect_uri: this.redirectUri, response_type: 'code',
      scope: 'openid', state, nonce, code_challenge: challenge, code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + params;
  }

  async exchange(code, verifier, nonce) {
    if (!code) throw new Error('Missing authorization code');
    const res = await this.fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code, code_verifier: verifier,
        client_id: this.clientId, client_secret: this.clientSecret, redirect_uri: this.redirectUri,
      }),
    });
    if (!res.ok) throw new Error('Google token exchange failed');
    const { id_token: token } = await res.json();
    const { payload } = await jwtVerify(token, this.keys, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: this.clientId,
      algorithms: ['RS256'], requiredClaims: ['sub', 'iat', 'exp', 'nonce'], maxTokenAge: '10m',
    });
    if (payload.nonce !== nonce || (payload.azp && payload.azp !== this.clientId) ||
        (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== this.clientId) ||
        typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 255) {
      throw new Error('Invalid Google identity claims');
    }
    return payload.sub;
  }
}
