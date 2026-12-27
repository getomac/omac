import { DEMO_AT } from '@omac/cockpit/web/ds/sample.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { ProjectEnvironmentView, type EnvironmentStatus } from './ProjectEnvironment.tsx';

const validatedText = 'version: 1\nprocesses:\n  web:\n    command: pnpm --filter @shop/web run dev\n    port: { arg: "--port {port} --strictPort", main: 3000 }\n    url_path: /\nsetup: pnpm run build\n';
const changedText = validatedText.replace('pnpm run build', 'pnpm run build && pnpm run seed').concat('copy: [".env"]\n');
const base = { sha: 'a'.repeat(64), errors: [], conflicts: [], draft: null, validated: { sha: 'b'.repeat(64), content: validatedText, at: DEMO_AT } };

const changed: EnvironmentStatus = { ...base, file: changedText, trust: { state: 'changed', commands: ['setup'] } };
const draft: EnvironmentStatus = {
  file: null, sha: '', errors: [], conflicts: [], validated: null, trust: { state: 'none', commands: [] },
  draftYaml: 'version: 1\nprocesses:\n  api:\n    command: pnpm run dev\n    port:\n      env: PORT\ncompose:\n  services:\n    postgres:\n      mode: data-copy\n      database: { engine: postgres, name: app }\n',
  draft: {
    environment: {}, missingVariables: [], blockers: ['worker: container_name shop-worker is fixed, so two worktrees cannot both run it'],
    unknowns: ['processes.api.port.main: the port the main checkout\'s api listens on'],
    notes: { 'processes.api.port.main': { source: 'package.json', confidence: 'unknown' }, 'compose.services.postgres': { source: 'docker compose config', confidence: 'sure' } },
  },
};
const unvalidated: EnvironmentStatus = {
  ...base, file: validatedText, validated: null, trust: { state: 'unvalidated', commands: [] },
  conflicts: [{ setting: 'PROJECT_DEV', value: 'pnpm run dev:all', key: 'dev', file: 'pnpm --filter @shop/web run dev' }],
};

const keptText = 'version: 1\nprocesses:\n  web:\n    command: pnpm run dev\n    port: { env: PORT, main: 5173 }\n    url_path: /dashboard\n    env:\n      HOST: 127.0.0.1\n      DATABASE_URL: ""\n      PUBLIC_BASE_URL: "{url:web}"\n';
const kept: EnvironmentStatus = { ...base, file: validatedText, kept: { sha: 'c'.repeat(64), content: keptText, at: DEMO_AT }, source: 'omac', trust: { state: 'validated', commands: [] } };

export const projectEnvironmentDemos: Demo[] = [
  {
    id: 'envfile-kept', title: 'Environment kept in omac', note: 'Project › Environment (#1809): the environment omac keeps itself, in the .omac.yml schema, with no file in the repository; it wins over the repository\'s .omac.yml, which can then be removed. Edited here, checked by the Core on save.',
    render: () => <ProjectEnvironmentView root="/omac-demo/shop" status={kept} onKeep={() => Promise.resolve()} />,
  },
  {
    id: 'envfile-changed', title: '.omac.yml changed since validated', note: 'Project › Environment › .omac.yml (#1221): a pull changed the file; omac runs none of its commands until the user validates this very file, its diff against the validated one and the commands that changed shown.',
    render: () => <ProjectEnvironmentView root="/omac-demo/shop" status={changed} onValidate={() => {}} />,
  },
  {
    id: 'envfile-unvalidated', title: '.omac.yml to validate', note: 'A file merged but not validated yet, and a setting outside the repository that contradicts it, which the file wins over once validated.',
    render: () => <ProjectEnvironmentView root="/omac-demo/shop" status={unvalidated} onValidate={() => {}} />,
  },
  {
    id: 'envfile-draft', title: '.omac.yml drafted from the project', note: 'No file yet: the detection\'s draft, editable, with what it could not tell and the brakes it found, kept in omac or proposed as a pull request.',
    render: () => <ProjectEnvironmentView root="/omac-demo/shop" status={draft} onPropose={() => {}} onKeep={() => Promise.resolve()} />,
  },
];
