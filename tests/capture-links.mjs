import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../site/index.html',import.meta.url),'utf8');
const target='https://valleytech-dragon-detector.pages.dev/captures.html';
assert.equal(html.split(`href="${target}"`).length-1,2);
assert.match(html,/<nav[^>]*>[\s\S]*?Radio captures[\s\S]*?<\/nav>/);
assert.doesNotMatch(html,/for badges, themes and file tools/);
console.log('PASS: direct saved-capture links in navigation and device help');
