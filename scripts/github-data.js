import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_FILES } from './data-files.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const overrides = ['public/data/stops_overrides.csv', 'public/data/routes_overrides.csv'];
const routeData = DATA_FILES.filter(file => file.source || file.name === 'route_intervals.json');

function git(cwd, args, options = {}) {
    return execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        ...options
    });
}

function pushOverrides(checkout, patch, pushUrl) {
    if (!patch) {
        console.log('No local override edits to publish.');
        return;
    }

    git(checkout, ['checkout', '--detach', 'FETCH_HEAD']);
    git(checkout, ['apply', '--3way', '-'], { input: patch });
    if (!git(checkout, ['diff', '--cached', '--name-only']).trim()) {
        console.log('GitHub already has these override edits.');
        return;
    }

    git(checkout, ['diff', '--cached', '--check']);
    git(checkout, ['commit', '-m', 'Update transit overrides'], { stdio: 'inherit' });
    git(checkout, ['push', pushUrl, 'HEAD:refs/heads/main'], { stdio: 'inherit' });
}

function pullData(checkout) {
    const dataDir = join(root, 'public/data');
    const staging = mkdtempSync(join(dataDir, '.github-data-'));
    try {
        const changed = [];
        for (const { name } of routeData) {
            const contents = git(checkout, ['show', `FETCH_HEAD:public/data/${name}`], { encoding: 'buffer' });
            JSON.parse(contents);
            const target = join(dataDir, name);
            if (!existsSync(target) || !readFileSync(target).equals(contents)) {
                writeFileSync(join(staging, name), contents);
                changed.push(name);
            }
        }
        for (const name of changed) renameSync(join(staging, name), join(dataDir, name));
        const commit = git(checkout, ['rev-parse', '--short', 'FETCH_HEAD']).trim();
        console.log(`Updated ${changed.length} route data files from GitHub main (${commit}).`);
    } finally {
        rmSync(staging, { recursive: true, force: true });
    }
}

const action = process.argv[2];
if (action !== 'pull' && action !== 'push-overrides') {
    throw new Error('Expected pull or push-overrides');
}
const patch = action === 'push-overrides'
    ? git(root, ['diff', '--full-index', '--binary', 'HEAD', '--', ...overrides])
    : null;
const remoteUrl = git(root, ['remote', 'get-url', 'origin']).trim();
const checkout = mkdtempSync(join(tmpdir(), 'ttc-github-data-'));
try {
    if (action === 'push-overrides') {
        git(root, ['clone', '--quiet', '--shared', '--no-checkout', root, checkout]);
    } else {
        git(checkout, ['init', '--quiet']);
    }
    git(checkout, ['fetch', '--quiet', '--depth=1', remoteUrl, 'refs/heads/main']);
    if (action === 'push-overrides') {
        const pushUrl = git(root, ['remote', 'get-url', '--push', 'origin']).trim();
        pushOverrides(checkout, patch, pushUrl);
    } else {
        pullData(checkout);
    }
} finally {
    rmSync(checkout, { recursive: true, force: true });
}
