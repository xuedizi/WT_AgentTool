import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const staging = process.argv[2];
const input = staging ? join(staging, 'original') : '.';
const read = name => readFileSync(join(input, name), 'utf8');
const pkg = JSON.parse(read('package.json'));
const sections = read('CHANGELOG.md').split(/(?=^##[ \t]+)/m);
const heading = section => section.split('\n', 1)[0].trimEnd();

function sectionFor(titles) {
  const matches = sections.filter(section => titles.includes(heading(section)));
  if (matches.length !== 1 || !/^- [^\S\n]*\S/m.test(matches[0])) {
    throw new Error(`请在 CHANGELOG.md 中保留一个「${titles.join('」或「')}」标题，并用「- 」列出本版功能改动。`);
  }
  return matches[0];
}

if (!staging) {
  console.log(sectionFor([`## ${pkg.version}`]).trimEnd());
} else {
  const match = /^(\d+\.\d+)\.(\d+)$/.exec(pkg.version);
  if (!match) throw new Error('package.json 中的版本号应为 主版本.次版本.补丁版本');
  const version = `${match[1]}.${BigInt(match[2]) + 1n}`;
  const title = `## ${version}`;
  const draft = sectionFor(['## 未发布', title]);
  const notes = draft.replace(/^##[^\r\n]*/, title);
  sections[sections.indexOf(draft)] = notes;
  const lock = JSON.parse(read('package-lock.json'));
  pkg.version = lock.version = lock.packages[''].version = version;

  const bundle = join(staging, 'ktv-demo');
  for (const [name, data] of [['package.json', pkg], ['package-lock.json', lock]]) {
    writeFileSync(join(bundle, 'app', name), JSON.stringify(data, null, 2) + '\n');
  }
  writeFileSync(join(staging, 'CHANGELOG.md'), sections.join(''));
  writeFileSync(join(bundle, 'CHANGELOG.md'), notes.trimEnd() + '\n');
}
