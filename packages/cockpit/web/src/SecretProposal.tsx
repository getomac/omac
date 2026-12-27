// omac — the card of a secret an agent asks for (#1878, the kind secret, packages/conversation/core/agentProposals.ts): its
// name, what it is for, where the user pastes its value too, and the routine whose script gets it. « Create » opens the
// vault's form filled from it (Secrets.tsx); saving creates the secret, gives it to that routine, and accepts the card: the
// agent is told it exists, never its value.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from './api.ts';
import { Button } from './Button.tsx';
import { t } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { registerProposalBody, type ProposalBodyProps } from './ProposalCard.tsx';
import { SecretForm, SecretMark, secretHandlers, type SecretHandlers, type SecretProject, type SecretRoutine } from './Secrets.tsx';
import { settings } from './settings.ts';
import { useSelector } from './store.ts';

// The card's body as drawn, the routines and projects given (the demo gives its own).
export function SecretAsked({ proposal, opened, onClose, routines, projects, handlers }: ProposalBodyProps & { routines: SecretRoutine[]; projects: SecretProject[]; handlers: SecretHandlers }) {
  const [creating, setCreating] = useState(false);
  const { fields } = proposal;
  const routine = fields.routine ? routines.find((one) => one.root === proposal.root && one.name === fields.routine) : undefined;
  const open = opened || creating;
  const close = () => { setCreating(false); onClose?.(); };
  return (
    <div className="secret-asked">
      <div className="secret-asked-head">
        <SecretMark secret={{ name: fields.name ?? '', note: `${fields.usage ?? ''} ${fields.where ?? ''}` }} />
        <b>{fields.name}</b>
      </div>
      <dl className="secret-asked-fields">
        <dt>{t('proposal.field.secret.usage')}</dt><dd>{fields.usage}</dd>
        {fields.where ? <><dt>{t('proposal.field.secret.where')}</dt><dd>{fields.where}</dd></> : null}
        {fields.routine ? <><dt>{t('proposal.field.secret.routine')}</dt><dd>{fields.routine}{fields.env ? <> {t('secrets.as')} <code>{fields.env}</code></> : null}</dd></> : null}
      </dl>
      {proposal.state === 'failed' && !open ? <Button tone="primary" className="sm" onClick={() => setCreating(true)}>{t('proposal.secret.create')}</Button> : null}
      {open ? (
        <SecretForm
          draft={{
            name: fields.name ?? '', note: fields.usage ?? '', root: routine?.root ?? proposal.root, proposal: proposal.id,
            ...(routine && fields.env ? { routine: { id: routine.id, name: routine.name }, env: fields.env } : {}),
          }}
          projects={projects} handlers={handlers} onClose={close}
        />
      ) : null}
      {proposal.state === 'done' ? <p className="proposal-outcome secret-asked-done"><Glyph name="check" />{t('proposal.secret.done')}</p> : null}
    </div>
  );
}

function SecretAskedLive(props: ProposalBodyProps) {
  const projects = (useSelector(settings, (state) => state.projects) ?? []).map((project): SecretProject => ({ path: String(project.path), label: String(project.label) }));
  const { data } = useQuery({ queryKey: ['routines'], queryFn: () => api<{ ok: boolean; routines: SecretRoutine[] }>('/api/routines'), enabled: Boolean(props.proposal.fields.routine) });
  return <SecretAsked {...props} routines={data?.routines ?? []} projects={projects} handlers={secretHandlers} />;
}

// The agent's reason for a refusal it is told: the user said no without a word.
const NOT_NOW = 'the user will not create it';

registerProposalBody('secret', {
  Body: SecretAskedLive,
  accept: () => t('proposal.secret.create'),
  editable: () => false,
  retry: true,
  actions: () => [
    { label: t('proposal.secret.create'), answer: 'open', tone: 'primary' },
    { label: t('proposal.refuse'), answer: 'refuse', tone: 'secondary', reply: NOT_NOW },
  ],
});
