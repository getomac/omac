import { useState } from 'react';
import { AttachedFiles } from './AttachedFiles.tsx';
import type { AttachedFile } from './attachedFiles.ts';
import type { Demo } from './ds/demos.ts';

const picture = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#c9d3e6"/><circle cx="22" cy="22" r="8" fill="#f0bd6f"/><path d="M0 64 24 36l14 14 10-10 16 24z" fill="#8fb0f5"/></svg>')}`;

const SAMPLE: AttachedFile[] = [
  { id: '1', name: 'checkout-mobile.png', image: true, state: 'ready', line: 'Image: /uploads/checkout-mobile.png', preview: picture },
  { id: '2', name: 'rapport-tres-long-du-trimestre-final.pdf', image: false, state: 'ready', line: 'File: /uploads/rapport.pdf' },
  { id: '3', name: 'export-commandes.csv', image: false, state: 'sending' },
  { id: '4', name: 'video-de-la-demo.mov', image: false, state: 'failed', reason: 'The file is too big' },
];

function Sample() {
  const [files, setFiles] = useState(SAMPLE);
  return (
    <div className="composer" style={{ border: 0, padding: 0 }}>
      <AttachedFiles files={files} onRemove={(id) => setFiles((list) => list.filter((file) => file.id !== id))} />
    </div>
  );
}

export const attachedFilesDemos: Demo[] = [
  {
    id: 'attached-files', title: 'Attached files', note: 'The files joined to a draft (paperclip, a pasted file or a long paste), as chips above the field: a thumbnail or a file icon, the name cut to 24 characters with its extension kept (full name on hover), × to take it out. Waving dots while it uploads, red with the reason on hover when it failed. Sending adds the line of each ready chip (Image: or File: in a chat, its markdown link in the start box) and clears them.',
    render: () => <Sample />,
  },
];
