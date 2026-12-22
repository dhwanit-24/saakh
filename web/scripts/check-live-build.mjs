// The last step of `npm run build:live` (Cloudflare's build for the live site). It stops the deploy, and leaves the
// site as it was, if the build would not work as the live site: a build variable is missing, or a test-only value
// got in (the always-pass bot-check key, the test Supabase project).
import { readdirSync, readFileSync } from 'node:fs';

const NEEDED = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'VITE_TURNSTILE_SITE_KEY'];
const TEST_ONLY = { '1x00000000000000000000AA': 'the always-pass test bot-check key', rckibulaecvojgzemwqz: 'the test Supabase project' };

const problems = NEEDED.filter(k => !process.env[k]).map(k => `${k} is not set (Cloudflare: Settings > Build > Variables and secrets)`);
const code = readdirSync('dist/assets').filter(f => f.endsWith('.js')).map(f => readFileSync(`dist/assets/${f}`, 'utf8')).join('\n');
for (const [value, what] of Object.entries(TEST_ONLY)) if (code.includes(value)) problems.push(`the build contains ${what}`);

if (problems.length) {
  console.error(`Not a live build, so nothing is deployed:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('Live build check passed.');
