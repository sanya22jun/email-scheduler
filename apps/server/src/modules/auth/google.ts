import type { PrismaClient, User } from '@prisma/client';
import { OAuth2Client } from 'google-auth-library';

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string;
  picture: string | null;
}

/** The two OAuth steps the routes need. An interface, so tests can swap in a fake. */
export interface GoogleAuth {
  authUrl(state: string): string;
  /** Exchanges the authorization code and returns the verified ID-token profile. */
  exchangeCode(code: string): Promise<GoogleProfile>;
}

export interface GoogleAuthOptions {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function createGoogleAuth(opts: GoogleAuthOptions): GoogleAuth {
  const client = new OAuth2Client({
    clientId: opts.clientId,
    clientSecret: opts.clientSecret,
    redirectUri: opts.redirectUri,
  });

  return {
    authUrl(state) {
      return client.generateAuthUrl({
        scope: ['openid', 'email', 'profile'],
        state,
        prompt: 'select_account',
      });
    },

    async exchangeCode(code) {
      const { tokens } = await client.getToken(code);
      if (!tokens.id_token) throw new Error('Google did not return an id_token');

      const ticket = await client.verifyIdToken({
        idToken: tokens.id_token,
        audience: opts.clientId,
      });
      const payload = ticket.getPayload();
      if (!payload?.sub || !payload.email) throw new Error('id_token is missing sub or email');

      return {
        sub: payload.sub,
        email: payload.email,
        name: payload.name ?? payload.email,
        picture: payload.picture ?? null,
      };
    },
  };
}

/** Creates the user on first login; refreshes name/email/avatar on later logins. */
export function upsertGoogleUser(prisma: PrismaClient, profile: GoogleProfile): Promise<User> {
  const data = { email: profile.email, name: profile.name, avatarUrl: profile.picture };
  return prisma.user.upsert({
    where: { googleSub: profile.sub },
    create: { googleSub: profile.sub, ...data },
    update: data,
  });
}
