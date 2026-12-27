import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, session, toast } from '@omac/cockpit/web/api.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { agoText } from '@omac/cockpit/web/cardWords.ts';
import { agoOf } from '@omac/cockpit/web/deckCard.ts';
import { aboutDemo } from '@omac/cockpit/web/demo.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { useImageViewer } from '@omac/cockpit/web/ImageViewer.tsx';
import { Pill } from '@omac/cockpit/web/Pill.tsx';
import { queryClient } from '@omac/cockpit/web/query.ts';
import { sectionId } from './projectSections.ts';
import './EnvironmentProof.css';

// Whether a project's environment really starts for an agent (#2059, docs/ENVIRONMENTS.md § 10), as /api/environment/proof
// says it: the state, its sentence and what to do are the Core's (packages/code/core/envProof.ts), only drawn here.
export type ProofState = 'never' | 'running' | 'ready' | 'repair' | 'old';
export type ProofView = {
  machine: string; label: string; state: ProofState; proved: Exclude<ProofState, 'running'>; at: number | null; since: number | null; reason: string;
  why: string; fix: string; note: string; page: string; http: number | null; seconds: number | null; shot: string; shotWhy?: string; byHand?: string; changed: boolean;
};
export type ProjectProof = { root: string; machines: ProofView[]; here: boolean; ignoredFile: boolean };

const undeclared = (proof: ProofView) => proof.state === 'repair' && proof.reason === 'front_undeclared';
const toneOf = (proof: ProofView) => (undeclared(proof) ? 'dim' : ({ ready: 'good', repair: 'bad', old: 'warn', running: 'accent', never: 'dim' } as const)[proof.state]);
const stateText = (proof: ProofView) =>
  undeclared(proof) ? t('envproof.state.none')
    : proof.state === 'ready' ? t('envproof.state.ready')
      : proof.state === 'repair' ? t('envproof.state.repair')
        : proof.state === 'old' ? t('envproof.state.old')
          : proof.state === 'running' ? t('envproof.state.running') : t('envproof.state.never');
const took = (seconds: number) => (seconds < 90 ? t('envproof.took', { seconds: String(Math.round(seconds)) }) : t('envproof.took_minutes', { minutes: String(Math.round(seconds / 60)) }));
const shotOf = (root: string, proof: ProofView) =>
  (proof.shot.startsWith('data:') ? proof.shot : `/api/environment/proof/shot?${new URLSearchParams({ root, machine: proof.machine, at: String(proof.at ?? 0), token: session.get().token ?? '' })}`);

// What the state means, in a sentence, then what to do: a failure's from the Core, the others' said here.
function sentences(proof: ProofView, now: number): { said: string; next: string } {
  const ago = proof.at ? agoText(agoOf(proof.at, now), proof.at) : '';
  if (proof.state === 'running') return { said: t('envproof.running'), next: proof.at === null ? '' : proof.proved === 'repair' ? t('envproof.before_repair', { ago }) : t('envproof.before_ready', { ago }) };
  if (proof.state === 'never') return { said: t('envproof.never'), next: '' };
  if (proof.state === 'old') return { said: proof.changed ? t('envproof.old_changed') : t('envproof.old_aged'), next: '' };
  return { said: proof.why, next: proof.fix };
}

// One machine: its state, when, the sentence, the action, and the page it opened. COMPACT (the project's page): no action,
// the capture small. IGNOREDFILE: the repository's .omac.yml waits for the user, said beside a failure; onReview shows it.
export function ProofCard({ root, proof, now, name, compact = false, ignoredFile = false, onTry, onReview }: {
  root: string; proof: ProofView; now: number; name?: string; compact?: boolean; ignoredFile?: boolean; onTry?: (machine: string) => Promise<unknown>; onReview?: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const { show, viewer } = useImageViewer();
  const { said, next } = sentences(proof, now);
  const label = t('envproof.shot', { page: proof.page || '/' });
  const image = proof.shot ? shotOf(root, proof) : '';
  // A failure's sentence says its page and its code already.
  const facts = compact || proof.proved === 'repair' || !proof.http ? '' : [
    t('envproof.opened', { page: proof.page || '/', http: String(proof.http) }), proof.seconds ? took(proof.seconds) : '',
  ].filter(Boolean).join(' · ');
  const unvalidated = ignoredFile && proof.state === 'repair';
  const ask = () => {
    setAsking(true);
    void onTry?.(proof.machine).finally(() => setAsking(false));
  };
  return (
    <div className={`envproof${compact ? ' compact' : ''}`} data-state={proof.state}>
      <div className="envproof-main">
        <p className="envproof-head">
          <Pill tone={toneOf(proof)} working={proof.state === 'running'}>{stateText(proof)}</Pill>
          <span className="envproof-where">
            {[name, t('envproof.on', { machine: proof.label }), proof.at && proof.state !== 'running' ? agoText(agoOf(proof.at, now), proof.at) : ''].filter(Boolean).join(' · ')}
          </span>
        </p>
        {said ? <p className="envproof-said">{said}</p> : null}
        {next ? <p className="envproof-next">{next}</p> : null}
        {unvalidated ? <p className="envproof-note">{t('envproof.ignored_file')}</p> : null}
        {!proof.shot && proof.shotWhy && proof.state !== 'running' ? <p className="envproof-facts">{t('envproof.no_shot', { why: proof.shotWhy })}</p> : null}
        {proof.byHand && proof.state !== 'running' && (!compact || proof.state === 'never' || proof.state === 'old') ? <p className="envproof-facts">{proof.byHand}</p> : null}
        {proof.note ? <p className="envproof-note" role="status">{proof.note}</p> : null}
        {facts && proof.state !== 'running' ? <p className="envproof-facts">{facts}</p> : null}
        {onTry && !compact && proof.state !== 'running' ? (
          <div className="envproof-acts">
            <Button tone={proof.state === 'ready' ? undefined : 'primary'} disabled={asking} onClick={ask}>{proof.at === null ? t('envproof.try') : t('envproof.again')}</Button>
            {unvalidated && onReview ? <Button onClick={onReview}>{t('envproof.review_file')}</Button> : null}
          </div>
        ) : null}
      </div>
      {image ? (
        <button type="button" className="envproof-shot" title={label} onClick={(event) => {
          event.stopPropagation();
          show([{ url: image, name: label, download: 'environment.png' }], 0);
        }}>
          <img src={image} alt={label} loading="lazy" />
        </button>
      ) : null}
      {viewer}
    </div>
  );
}

export function EnvironmentProofView({ proof, now, onTry, onReview }: { proof: ProjectProof; now: number; onTry?: (machine: string) => Promise<unknown>; onReview?: () => void }) {
  if (proof.here) return <p className="envproof-server">{t('envproof.server')}</p>;
  return <div className="envproof-list">{proof.machines.map((one) => <ProofCard key={one.machine} root={proof.root} proof={one} now={now} ignoredFile={proof.ignoredFile} onTry={onTry} onReview={onReview} />)}</div>;
}

export const PROOF_KEY = 'environment-proof';
const underWay = (proofs: ProjectProof[] | undefined) => !!proofs?.some((proof) => proof.machines.some((one) => one.state === 'running'));

export function useProofs(roots: string[], { fresh = false, away = false }: { fresh?: boolean; away?: boolean } = {}) {
  const asked = roots.filter((root) => !aboutDemo(root));
  return useQuery({
    queryKey: [PROOF_KEY, fresh, ...asked], enabled: asked.length > 0,
    queryFn: async () => (await api<{ ok: boolean; proofs: ProjectProof[] }>(`/api/environment/proof?${new URLSearchParams([...asked.map((root) => ['root', root]), ...(fresh ? [['fresh', '1']] : [])])}`)).proofs,
    refetchInterval: (query) => (away ? false : underWay(query.state.data) ? 4000 : 60000),
    placeholderData: (previous) => previous,
  });
}

async function tryOn(root: string, proof: ProofView) {
  try {
    await api('/api/environment/proof/run', { root, machine: proof.machine });
    toast(t('envproof.asked', { machine: proof.label }));
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), true);
  }
  await queryClient.invalidateQueries({ queryKey: [PROOF_KEY] });
}

// The project's .omac.yml and its button to validate it, further down the same settings.
const showFile = () => { document.getElementById(sectionId('environment', 'description'))?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

export function EnvironmentProofPanel({ root }: { root: string }) {
  const { data, error } = useProofs([root], { fresh: true });
  const proof = data?.[0];
  if (error) return <p className="none">{error instanceof Error ? error.message : String(error)}</p>;
  if (!proof) return data ? null : <p className="none">{t('envproof.loading')}</p>;
  return <EnvironmentProofView proof={proof} now={Date.now() / 1000} onTry={(machine) => tryOn(root, proof.machines.find((one) => one.machine === machine)!)} onReview={showFile} />;
}
