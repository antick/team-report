// Typed config. Node 26 loads it directly through built-in TypeScript type stripping.
import { defineConfig } from 'team-report';

export default defineConfig({
  title: 'Platform team',
  org: 'your-org',
  exclude: ['your-org/old-prototype'],
  members: [
    { login: 'octocat', name: 'Mona Lisa Octocat' },
    { login: 'hubot', name: 'Hubot Smith' },
  ],
  timezone: 'America/New_York',
  releaseBranches: ['main', 'your-org/api:production'],
  hideTitles: true,
});
