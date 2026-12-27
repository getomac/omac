import { t } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { Button } from './Button.tsx';
import { WorkDots } from './Loader.tsx';
import { type AttachedFile, shortName } from './attachedFiles.ts';
import './AttachedFiles.css';

function titleOf(file: AttachedFile) {
  if (file.state === 'sending') return t('ask.sending', { name: file.name });
  if (file.state === 'failed') return `${file.name} : ${file.reason || t('ask.file_failed')}`;
  return file.name;
}

// The files joined to a draft, above its field: a chip each (a thumbnail or a file icon, the name cut to keep its extension, ×),
// waving dots while it uploads, in red when it failed. They go to the agent with the message, as Image: and File: lines.
export function AttachedFiles({ files, onRemove }: { files: AttachedFile[]; onRemove: (id: string) => void }) {
  if (!files.length) return null;
  return (
    <ul className="attached-files">
      {files.map((file) => (
        <li key={file.id} className={`attached-file ${file.state}`} title={titleOf(file)}>
          {file.state === 'sending' ? (
            <WorkDots />
          ) : file.preview ? (
            <img className="attached-thumb" src={file.preview} alt="" />
          ) : (
            <Glyph name={file.state === 'failed' ? 'close' : 'page'} className="attached-icon" />
          )}
          <span className="attached-name">{shortName(file.name)}</span>
          <Button tone="ghost" type="button" className="attached-remove" aria-label={t('ask.remove_file', { name: file.name })} onClick={() => onRemove(file.id)}>
            <Glyph name="close" />
          </Button>
        </li>
      ))}
    </ul>
  );
}
