import { useRef, useState } from 'react';
import { CardStore, newCardStore, useAwayCards, useCardStore } from '@omac/cockpit/web/cardStore.tsx';
import { useFollowed } from '@omac/cockpit/web/cardWords.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { CardRun, DecisionList, DecisionsEmpty, pointItem, proposalItem } from '@omac/cockpit/web/DecisionList.tsx';
import type { CardPoint } from '@omac/cockpit/web/decisionPoints.ts';
import { deckOrder, isBack } from '@omac/cockpit/web/decisionDeck.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import type { AgentProposal, AgentProposals, ProposalSource } from '@omac/cockpit/web/ProposalCard.tsx';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { homeDecisions } from './companionBubble.ts';
import '@omac/cockpit/web/LessonsProposal.tsx';
import './MergeProposal.tsx';
import './TaskProposal.tsx';

const ROOT = '/omac-demo/acme-shop';
const NOW = 1795403600;
const field = (label: string, editable = false, multiline = false) => ({ label, editable, multiline });
const KINDS: AgentProposals['kinds'] = {
  merge: { title: 'merge', key: 'proposal.kind.merge', fields: { feedback: field('feedback', true, true) } },
  task: { title: 'omac task', key: 'proposal.kind.task', fields: { title: field('title', true), body: field('body', true, true), mode: field('mode', true) } },
  manual: { title: 'action for the user', key: 'proposal.kind.manual', fields: { action: { ...field('action'), key: 'proposal.field.manual.action' }, where: { ...field('where'), key: 'proposal.field.manual.where' }, steps: { ...field('steps', false, true), key: 'proposal.field.manual.steps' } } },
  lessons: { title: 'lessons', key: 'proposal.kind.lessons', fields: { items: field('items'), skip: field('skip', true) } },
  mail: { title: 'mail draft', key: 'proposal.kind.mail', fields: { to: field('to', true), subject: field('subject', true), body: field('body', true, true) } },
};
const base = { root: ROOT, path: '', source: '', proposed: null, result: '', by: '', answered: null, ranAt: null, group: '', state: 'pending' as const };
const checks = (...names: string[]) => JSON.stringify(names.map((name) => ({ name, ok: true, detail: '12 cas' })));
const PROPOSALS: AgentProposal[] = [
  { ...base, id: 61, kind: 'merge', created: NOW - 240, why: 'Relue et testée.', fields: {
    label: 'Acme Shop', pr: '214', pr_url: 'https://github.com/example/acme-shop/pull/214', issue: '208', title: 'Codes promo dans le panier', recommend: 'merge', after: 'none', tree: 'main et la PR réunis',
    verdict: 'Je te recommande de fusionner : la remise se calcule juste, essayée sur ordinateur et téléphone.',
    changes: JSON.stringify(['Un client saisit son code dans le panier et voit la remise.', 'Le total et la TVA suivent la remise.', 'Un code inconnu est expliqué sous le champ.']),
    risk: 'Un code expiré est refusé, mais sans dire depuis quand.', review: 'Le calcul est fait à un seul endroit, dans `cart.ts`, et le total du paiement le reprend. J’ai essayé un code valable, un code inconnu et un panier vide.',
    tests: checks('Calcul de la remise', 'Panier, du produit au total', 'Vérification des types'), captures: JSON.stringify(['https://github.com/example/acme-shop/pull/214/panier.png']),
  } },
  { ...base, id: 62, kind: 'merge', created: NOW - 660, why: 'Relue.', fields: {
    label: 'Acme Shop', pr: '215', title: 'Date de livraison sur la fiche produit', recommend: 'fix', verdict: 'À corriger d’abord : la date se trompe les jours fériés.', changes: JSON.stringify(['La fiche dit quand le colis arrive.']),
    risk: 'Une date fausse le 25 décembre.', review: 'Le calcul saute les dimanches, pas les jours fériés.', tests: checks('Dates'), feedback: 'Saute aussi les jours fériés, et ajoute le 25 décembre au test.',
  } },
  { ...base, id: 64, kind: 'task', created: NOW - 1920, why: 'Je te propose de la lancer : le total oublie les frais de port sous 390 px.', fields: { project: ROOT, label: 'Acme Shop', repos: '[]', title: 'Corriger le total du panier sur mobile', body: 'Sous 390 px de large, le total du panier n’ajoute pas les frais de port.', mode: 'code', mode_why: 'Une seule ligne à corriger dans cart.ts.' } },
  { ...base, id: 65, kind: 'manual', created: NOW - 3600, why: 'Toi seul peux le faire : Camille doit modifier la page d’accueil aujourd’hui.', fields: { action: 'Rendre l’accès au back-office à Camille', where: 'https://mail.google.com/mail/u/0/#inbox/1', steps: '1. Vérifier que le back-office n’est plus en maintenance\n2. Redonner le rôle « Éditeur » à camille@acme.test\n3. Lui envoyer un lien pour changer son mot de passe\n4. Répondre à Camille que c’est rétabli' } },
  { ...base, id: 67, kind: 'lessons', created: NOW - 5400, why: 'Les leçons du projet arrivent à leur limite : deux ne servent plus, deux disent la même chose.', fields: { items: JSON.stringify([
    { op: 'archive', ids: [4], why: 'L’ancien panier n’existe plus.', lessons: [{ id: 4, text: 'Le panier garde ses articles dans un cookie.', repo: '' }] },
    { op: 'merge', ids: [7, 9], text: 'Les prix se calculent dans cart.ts, jamais dans une page.', why: 'Elles disent la même chose.', lessons: [{ id: 7, text: 'Calcule un prix dans cart.ts.', repo: '' }, { id: 9, text: 'Aucun prix calculé dans une page.', repo: '' }] },
  ]) } },
  { ...base, id: 66, kind: 'mail', created: NOW - 7200, why: 'Camille demande où en est sa commande.', fields: { to: 'camille@acme.test', subject: 'Re: Ma commande', thread: 'https://mail.google.com/mail/u/0/#inbox/2', body: 'Bonjour Camille,\n\nTa commande part demain matin.\n\nBonne journée' } },
];
const point = (id: string, kind: CardPoint['kind'], title: string, text: string, more: Partial<CardPoint> = {}): CardPoint => ({ id, path: `${ROOT}/${id}`, root: ROOT, number: 219, title, agent: id, kind, text, choices: [], since: NOW - 900, critical: '', opinion: '', ...more });
const POINTS: CardPoint[] = [
  point('plan', 'plan', 'Exporter les commandes en CSV', '## Plan\n\n1. **Lire les commandes par lots de 500**, pour ne pas bloquer le site pendant l’export.\n2. **Écrire le fichier CSV** : une ligne par article, montants en euros.\n3. **Envoyer le lien par mail** ; il expire au bout de sept jours.\n4. **Ajouter le bouton « Exporter »** dans la page Commandes.', { opinion: 'Je te conseille d’approuver : quatre étapes, aucune donnée modifiée.', since: NOW - 700 }),
  point('question', 'question', 'Comment prévenir le client du retard ?', 'L’issue dit « prévenir le client » sans dire comment. J’ai terminé la détection du retard et je m’arrête avant l’envoi.', { number: 221, choices: ['Par mail (recommandé) : le modèle existe déjà, prêt aujourd’hui', 'Par SMS : lu plus vite, mais il faut un prestataire', 'Les deux : le mail d’abord, le SMS au-delà de deux jours'], opinion: 'Je te conseille « Par mail » : il laisse une trace et ne demande aucun nouvel outil.', since: NOW - 1080 }),
  point('permission', 'permission', 'Factures en PDF', 'Bash npm install pdfkit\nDo you want to proceed?', { number: 223, since: NOW - 1200, opinion: 'Oui : la bibliothèque est connue. Elle ne touche rien d’autre.' }),
  point('permission-longue', 'permission', 'Nettoyer les anciennes images', 'Bash find public/images -name "*.old.png" -mtime +90 -print0 | xargs -0 ls -lh && find public/images -name "*.old.png" -mtime +90 -delete && git add -A public/images\nDo you want to proceed?', { number: 224, since: NOW - 1260, opinion: 'Oui : ce sont des copies.' }),
];

const after = (seconds: number) => new Promise((done) => setTimeout(done, seconds * 1000));
// The answers as the Core gives them: a merge accepted runs for three seconds after its answer, a task's start fails the
// first time, a permission is refused by the network.
function useDemoSource(first: AgentProposal[]): ProposalSource {
  const [proposals, setProposals] = useState(first);
  const failed = useRef(false);
  const change = (id: number, more: Partial<AgentProposal>) => setProposals((now) => now.map((one) => (one.id === id ? { ...one, ...more } : one)));
  return {
    useProposals: () => ({ proposals, kinds: KINDS }),
    load: async () => ({ proposals, kinds: KINDS }),
    answer: async (id, decision) => {
      const one = proposals.find((each) => each.id === id)!;
      await after(0.3);
      const state = decision === 'refuse' ? 'refused' : one.kind === 'mail' || one.kind === 'manual' ? 'done' : 'accepted';
      change(id, { state, by: 'you' });
      if (state === 'accepted') {
        void after(3).then(() => {
          if (one.kind === 'task' && !failed.current) {
            failed.current = true;
            change(id, { state: 'failed', result: 'La machine choisie est hors ligne. L’issue #226 est créée, la tâche n’a pas démarré.' });
          } else change(id, { state: 'done', result: `Merged PR #${one.fields.pr}` });
        });
      }
      return [{ ...one, state }];
    },
    acceptGroup: async () => [],
  };
}

function List({ width, proposals = PROPOSALS, points: asked = POINTS, title }: { width: number; proposals?: AgentProposal[]; points?: CardPoint[]; title?: string }) {
  const [store] = useState(newCardStore);
  return <CardStore.Provider value={store}><Listed width={width} first={proposals} asked={asked} title={title} /></CardStore.Provider>;
}

function Listed({ width, first, asked, title = 'Décisions' }: { width: number; first: AgentProposal[]; asked: CardPoint[]; title?: string }) {
  const source = useDemoSource(first);
  const { proposals } = source.useProposals();
  const [points, setPoints] = useState(asked);
  const refused = useRef(false);
  const away = useAwayCards();
  const answered = useSelector(useCardStore(), (state) => state.answered);
  useFollowed(proposals, points);
  const drop = async (key: string) => {
    setPoints((now) => now.filter((one) => `point:${one.id}` !== key));
    return true;
  };
  const decisions = homeDecisions({ proposals, points, roots: [ROOT], off: away, back: (key) => isBack(answered[key]) });
  const items = deckOrder(decisions).map((key) => {
    const one = points.find((each) => `point:${each.id}` === key);
    if (one) {
      return pointItem(one, { onTask: () => undefined, onLater: () => drop(key), send: async () => {
        await after(2);
        if (one.id === 'permission' && !refused.current) {
          refused.current = true;
          throw new Error('L’agent n’a pas reçu ta réponse : sa machine ne répond pas.');
        }
        await drop(key);
      } });
    }
    const proposal = proposals.find((each) => `proposal:${each.id}` === key)!;
    return proposalItem(proposal.id, { root: ROOT, at: proposal.created, source, onLater: async () => (await source.answer(proposal.id, 'refuse')).length > 0 });
  });
  const count = decisions.points.length + decisions.proposals.length;
  return (
    <section style={{ width, maxWidth: '100%' }}>
      <header className="home-sect-head"><h2>{title}</h2>{count ? <span className="home-count warn">{count}</span> : null}<CardRun roots={[ROOT]} /></header>
      <DecisionList items={items} now={NOW} label={title} empty={<DecisionsEmpty />} />
    </section>
  );
}

const LONG = 'Refaire toute la page de paiement pour que le total, les frais de port, la remise et la TVA se calculent au même endroit, sur ordinateur comme sur téléphone, sans casser les paniers déjà commencés par les clients';
function States() {
  const [tries, setTries] = useState(0);
  const column = { width: 440, maxWidth: '100%' } as const;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
      <div style={column}><DecisionList items={[]} now={NOW} label="Rien à décider" empty={<DecisionsEmpty />} /></div>
      <div style={column}><DecisionList items={[]} now={NOW} label="Chargement" read={{ state: 'loading' }} /></div>
      <div style={column}><DecisionList items={[]} now={NOW} label="Échec" read={{ state: 'failed', retry: () => setTries(tries + 1) }} /></div>
      <List width={440} title="Titre long" points={[point('long', 'question', LONG, 'Je garde l’ancien calcul à côté ?', { choices: ['Oui', 'Non'] })]} proposals={[]} />
    </div>
  );
}

function Again() {
  const [deal, setDeal] = useState(0);
  return <><List key={deal} width={680} /><p><Button onClick={() => setDeal(deal + 1)}>Tout remettre</Button></p></>;
}

export const decisionsDemos: Demo[] = [
  {
    id: 'decision-list', title: 'Decisions, a compact list',
    note: 'The decisions waiting, a row each (#2083): the title on two lines at most, what it is and the opinion in a few words, the gesture that moves it on in words, two others as icons, then « Show in large »; only the first row\'s button is filled. Merge takes three seconds: its row slides off at once, the count goes down and « Fusion de la PR #214 » says it goes on. A permission shows its command whole, and is allowed from its row; one too long is read in large first. Launching the task and allowing the permission fail the first time: the row is back with the reason and Try again. A click on a row opens it in large, with the one before and the one after.',
    render: () => <Again />,
  },
  {
    id: 'decision-list-narrow', title: 'Decisions beside a chat',
    note: 'In a 336 px column, and on a phone, the gestures go under the words.',
    render: () => <List width={336} />,
  },
  {
    id: 'decision-list-states', title: 'Decisions: none, loading, not read, a long title',
    note: 'Nothing to decide, the rows before they are read, a reading that failed, and a title cut after two lines, whole in its tooltip.',
    render: () => <States />,
  },
];
