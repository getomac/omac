import { WorkflowsForm, type Listing } from './Workflows.tsx';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';

const listing: Listing = {
  base: 'preprod',
  production: 'main',
  branches: ['main', 'preprod'],
  environments: ['preprod', 'production'],
  workflows: [
    {
      file: 'deploy.yml',
      name: 'Deploy',
      inputs: [
        { key: 'target', type: 'choice', description: 'Where to deploy', required: true, default: 'preprod', options: ['preprod', 'production'] },
        { key: 'dry_run', type: 'boolean', description: 'Build without publishing', required: false, default: 'false', options: [] },
        { key: 'note', type: 'string', description: '', required: false, default: '', options: [] },
      ],
    },
    { file: 'sync-airtable.yml', name: 'Sync Airtable', inputs: [] },
  ],
};

export const workflowsDemos: Demo[] = [
  {
    id: 'workflows', title: 'Workflows', note: 'The Actions dialog: the workflow started by hand, its branch (the project\'s base by default) and one field per input, a required one left empty blocks Continue; then a confirmation, where the production branch asks to type its name.',
    render: () => <WorkflowsForm root="/demo" listing={listing} loaded="preprod" onRef={() => {}} close={() => {}} />,
  },
];
