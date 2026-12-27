// omac — the Actions dialog's pure side (#955): what a workflow's inputs start with, which required one is empty, which branch asks for its name.

export type WorkflowInput = { key: string; type: string; description: string; required: boolean; default: string; options: string[] };
export type Workflow = { file: string; name: string; inputs: WorkflowInput[] };
export type Listing = { workflows: Workflow[]; base: string; production: string; branches: string[]; environments: string[] };
export type Values = Record<string, string | boolean>;

export const defaultsOf = (workflow: Workflow): Values =>
  Object.fromEntries(workflow.inputs.map((input) => [input.key, input.type === 'boolean' ? input.default === 'true' : input.type === 'choice' ? input.default || input.options[0] || '' : input.default]));

export const missingInputs = (workflow: Workflow, values: Values): WorkflowInput[] =>
  workflow.inputs.filter((input) => input.required && input.type !== 'boolean' && !String(values[input.key] ?? '').trim());

// The branch that decides the environment of a deploy: its confirmation asks for its name.
export const isProduction = (ref: string, listing: Listing) => !!ref && (ref === 'main' || ref === listing.production);

