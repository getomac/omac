import { useState } from 'react';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { type DiffComment } from './diffComments.ts';
import { DiffView } from './DiffView.tsx';

const SAMPLE = `── From your message to now
 src/pricing.ts | 4 ++--

diff --git a/src/pricing.ts b/src/pricing.ts
index 1111111..2222222 100644
--- a/src/pricing.ts
+++ b/src/pricing.ts
@@ -1,10 +1,10 @@
-export type Plan = { id: string; name: string; monthly: number };
+export type Plan = { id: string; name: string; monthly: number; popular?: boolean };
 export type Billing = "monthly" | "annual";
 
 export const ANNUAL_DISCOUNT = 0.2;
 
 export const plans: Plan[] = [
   { id: "starter", name: "Starter", monthly: 0 },
-  { id: "team", name: "Team", monthly: 24 },
+  { id: "team", name: "Team", monthly: 24, popular: true },
   { id: "business", name: "Business", monthly: 79 },
 ];
diff --git a/src/PricingTable.tsx b/src/PricingTable.tsx
index 3333333..4444444 100644
--- a/src/PricingTable.tsx
+++ b/src/PricingTable.tsx
@@ -26,6 +26,13 @@ export function PricingTable() {
       </div>
       <div className="grid grid-cols-3 gap-4">
         {plans.map((plan) => (
-          <div key={plan.id} className="rounded-xl border p-6">
-            <h3 className="font-semibold">{plan.name}</h3>
+          <div key={plan.id} className={\`rounded-xl border p-6 \${plan.popular ? "border-indigo-500" : ""}\`}>
+            <h3 className="font-semibold">
+              {plan.name}
+              {plan.popular && (
+                <span className="ml-2 rounded-full bg-indigo-500 px-2 text-xs text-white">Most popular</span>
+              )}
+            </h3>
             <p className="text-2xl">{priceLabel(plan, billing)}</p>
diff --git a/src/legacy.css b/src/legacy.css
deleted file mode 100644
index 5555555..0000000
--- a/src/legacy.css
+++ /dev/null
@@ -1,2 +0,0 @@
-.card { border: 1px solid #ddd; }
-.badge { display: none; }
`;

const COMMENTS: DiffComment[] = [
  { id: 'demo-sent', path: 'src/pricing.ts', start: 'n1', line: 1, end: 1, quote: ['+export type Plan = { id: string; name: string; monthly: number; popular?: boolean };'], text: 'Keep the type narrow: a plan is popular or not, no optional flag.', sent: 1 },
  { id: 'demo-pending', path: 'src/pricing.ts', start: 'n8', line: 8, end: 8, quote: ['+  { id: "team", name: "Team", monthly: 24, popular: true },'], text: 'Read the popular plan from the settings rather than hard-coding Team.' },
  { id: 'demo-old', path: 'src/legacy.css', start: 'o2', line: 2, end: 2, old: true, quote: ['-.badge { display: none; }'], text: 'The admin still uses .badge: keep this rule.' },
];

function CommentedDiff() {
  const [comments, setComments] = useState(COMMENTS);
  const send = () => setComments((now) => now.map((comment) => (comment.sent ? comment : { ...comment, sent: Date.now() })));
  return <DiffView text={SAMPLE} review={{ comments, set: setComments, send }} />;
}

export const diffViewDemos: Demo[] = [
  {
    id: 'diff-view', title: 'DiffView',
    note: 'The task’s diff and a turn’s diff: a card per file with its path, a copy button and its lines added and removed; the lines numbered, tinted green or red with a bar at the left, the changed words brighter, the lines git left out counted. Wrap lines and Collapse all sit over it; a file of more than 400 lines starts folded.',
    render: () => <DiffView text={SAMPLE} />,
  },
  {
    id: 'diff-view-comments', title: 'DiffView · comments',
    note: 'A task’s diff takes comments: a click or a tap on a line opens a field under it, a shift-click or a tap on another line takes in several. A comment not sent is marked in warn, one sent in good while its lines stay; the tray at the bottom sends the ones not sent to the agent in one message.',
    render: () => <CommentedDiff />,
  },
  {
    id: 'diff-listed', title: 'Diff, the task\'s panel',
    note: 'The files as the lines of a list, folded: a name over its folder, its lines added and removed; a click opens the file under its line, a click on a line of code comments it for the agent. The files you commented are open.',
    render: () => <div style={{ maxWidth: 408 }}><DiffView listed text={SAMPLE} /></div>,
  },
];
