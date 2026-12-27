// The words the voice says for what it does not read (#1889), from the cockpit's language (i18n listen.say.*).
import type { SpeechWords } from '../conversation/speech.ts';
import { t, tn } from '../i18n.ts';

export const speechWords = (): SpeechWords => ({
  image: t('listen.say.image'),
  link: t('listen.say.link'),
  file: t('listen.say.file'),
  code: t('listen.say.code'),
  codeBlock: t('listen.say.code_block'),
  table: (rows) => tn('listen.say.table', rows),
  done: t('listen.say.done'),
  todo: t('listen.say.todo'),
  task: t('listen.say.task'),
  theTask: t('listen.say.the_task'),
  pullRequest: t('listen.say.pull_request'),
  linking: t('listen.say.linking'),
  taskNames: t('listen.say.task_names'),
  abbreviations: t('listen.say.abbreviations'),
});
