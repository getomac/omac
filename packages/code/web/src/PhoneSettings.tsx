// omac — Settings › Accounts and access › Phone (#2096): the first start's last step, for an omac already set up or
// another phone.
import { useState } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';
import { PhoneLinkBox } from './PhoneLink.tsx';
import { usePhoneLink } from './usePhoneLink.ts';

function Linking({ onEnd }: { onEnd: () => void }) {
  const link = usePhoneLink(true, true);
  const end = () => {
    link.close();
    onEnd();
  };
  return <PhoneLinkBox {...link} started={link.started} ends={{ phone: t('phone_link.settings.close'), bell: t('phone_link.end.without_bell'), done: t('phone_link.settings.done') }} on={{ ...link.on, end }} />;
}

export function PhoneSettings() {
  const [open, setOpen] = useState(false);
  if (open) return <div className="fs-settings"><Linking onEnd={() => setOpen(false)} /></div>;
  return <div className="fs-settings"><button type="button" className="secondary" onClick={() => setOpen(true)}>{t('phone_link.settings.open')}</button></div>;
}
