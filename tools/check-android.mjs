// Static stand-in for the merged-manifest check when no Android SDK is available (`npm run check:android`).
// Every Capacitor plugin wired into android/capacitor.settings.gradle contributes its manifest to the
// merge; the result must carry VIBRATE (haptics) and nothing dangerous. CI re-checks the real merged
// manifest with aapt2 (.github/workflows/android.yml).
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const settings = fs.readFileSync(path.join(root, 'android/capacitor.settings.gradle'), 'utf8');
const dirs = [...settings.matchAll(/new File\('\.\.\/(node_modules\/[^']+)'\)/g)].map((m) => path.join(root, m[1]));
const manifests = [path.join(root, 'android/app/src/main/AndroidManifest.xml'), ...dirs.map((d) => path.join(d, 'src/main/AndroidManifest.xml'))].filter((f) => fs.existsSync(f));
const perms = new Set();
for (const f of manifests) for (const m of fs.readFileSync(f, 'utf8').matchAll(/uses-permission[^>]*android:name="([^"]+)"/g)) perms.add(m[1]);
const plugins = [...settings.matchAll(/include ':([^']+)'/g)].map((m) => m[1]).filter((n) => n !== 'capacitor-android');
const allowed = ['capacitor-app', 'capacitor-haptics', 'capacitor-share', 'capacitor-splash-screen', 'capacitor-status-bar'];
const bad = [...perms].filter((p) => /CAMERA|RECORD_AUDIO|LOCATION|READ_|WRITE_EXTERNAL|CONTACTS|SMS|CALL_PHONE|POST_NOTIFICATIONS|BLUETOOTH/.test(p));
const extra = plugins.filter((p) => !allowed.includes(p));
console.log(`plugins: ${plugins.join(', ')}`);
console.log(`merged permissions: ${[...perms].sort().join(', ')}`);
let fail = 0;
if (!perms.has('android.permission.VIBRATE')) { console.error('✗ VIBRATE missing'); fail++; } else console.log('✓ VIBRATE present (haptics)');
if (bad.length) { console.error(`✗ dangerous permissions: ${bad.join(', ')}`); fail++; } else console.log('✓ no dangerous permissions');
if (extra.length) { console.error(`✗ plugins outside the allow-list: ${extra.join(', ')}`); fail++; } else console.log('✓ plugins within the allow-list');
process.exit(fail ? 1 : 0);
