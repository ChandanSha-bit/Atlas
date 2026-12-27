import passport from 'passport';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import { Strategy as GitHubStrategy } from 'passport-github2';
import User from '../models/User';
import { getEnvValue, isEnvConfigured } from '../utils/env';

passport.serializeUser((user: any, done) => {
  done(null, user.id);
});

passport.deserializeUser(async (id, done) => {
  try {
    const user = await User.findById(id);
    done(null, user);
  } catch (error) {
    done(error, undefined);
  }
});

if (isEnvConfigured('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET')) {
  passport.use(
    new GoogleStrategy(
      {
        clientID: getEnvValue('GOOGLE_CLIENT_ID')!,
        clientSecret: getEnvValue('GOOGLE_CLIENT_SECRET')!,
        callbackURL: `${(process.env.BACKEND_URL || 'http://localhost:5000').trim().replace(/\/+$/, '')}/api/auth/google/callback`,
        proxy: true,
        scope: ['profile', 'email'],
      },
      async (_accessToken: string, _refreshToken: string, profile: any, done: (error: any, user?: any) => void) => {
        try {
          const email = profile.emails && profile.emails[0] ? profile.emails[0].value : null;

          if (!email) {
            return done(new Error('No email found in Google profile'), undefined);
          }

          let user = await User.findOne({ 'linkedAccounts.providerId': profile.id });

          if (!user) {
            user = await User.findOne({ email });
          }

          if (user) {
            const alreadyLinked = user.linkedAccounts?.some(
              (a: any) => a.providerId === profile.id
            );
            if (!alreadyLinked) {
              user.linkedAccounts = [
                ...(user.linkedAccounts || []),
                { provider: 'google', providerId: profile.id, linkedAt: new Date() },
              ];
            }
            if (profile.photos && profile.photos[0] && !user.avatarUrl) {
              user.avatarUrl = profile.photos[0].value;
            }
            await user.save();
            return done(null, user);
          }

          user = await User.create({
            name: profile.displayName || 'Atlas User',
            email,
            password: Math.random().toString(36).slice(-16) + Math.random().toString(36).slice(-8),
            avatarUrl: profile.photos && profile.photos[0] ? profile.photos[0].value : '',
            bio: 'Joined Atlas via Google',
            provider: 'google',
            providerId: profile.id,
            linkedAccounts: [{ provider: 'google', providerId: profile.id, linkedAt: new Date() }],
          });

          done(null, user);
        } catch (error) {
          done(error, undefined);
        }
      }
    )
  );
}

if (isEnvConfigured('GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET')) {
  passport.use(
    new GitHubStrategy(
      {
        clientID: getEnvValue('GITHUB_CLIENT_ID')!,
        clientSecret: getEnvValue('GITHUB_CLIENT_SECRET')!,
        callbackURL: `${(process.env.BACKEND_URL || 'http://localhost:5000').trim().replace(/\/+$/, '')}/api/auth/github/callback`,
        scope: ['user:email'],
      },
      async (_accessToken: string, _refreshToken: string, profile: any, done: (error: any, user?: any) => void) => {
        try {
          let email = profile.emails && profile.emails[0] ? profile.emails[0].value : null;

          if (!email) {
            email = `${profile.username}@github.Atlas.ai`;
          }

          let user = await User.findOne({ 'linkedAccounts.providerId': profile.id });

          if (!user) {
            user = await User.findOne({ email });
          }

          if (user) {
            const alreadyLinked = user.linkedAccounts?.some(
              (a: any) => a.providerId === profile.id
            );
            if (!alreadyLinked) {
              user.linkedAccounts = [
                ...(user.linkedAccounts || []),
                { provider: 'github', providerId: profile.id, linkedAt: new Date() },
              ];
            }
            if (profile.photos && profile.photos[0] && !user.avatarUrl) {
              user.avatarUrl = profile.photos[0].value;
            }
            await user.save();
            return done(null, user);
          }

          user = await User.create({
            name: profile.displayName || profile.username || 'Atlas User',
            email,
            password: Math.random().toString(36).slice(-16) + Math.random().toString(36).slice(-8),
            avatarUrl: profile.photos && profile.photos[0] ? profile.photos[0].value : '',
            bio: 'Joined Atlas via GitHub',
            provider: 'github',
            providerId: profile.id,
            linkedAccounts: [{ provider: 'github', providerId: profile.id, linkedAt: new Date() }],
          });

          done(null, user);
        } catch (error) {
          done(error, undefined);
        }
      }
    )
  );
}

export default passport;
