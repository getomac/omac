import type { ReactNode } from 'react';

// The marks of the chat services a message can come from (a companion's bot), kept here so the conversation folder
// stays copyable; ServiceLogo draws them from here too.
export type ChatMarkDrawing = { box: string; name: string; draw: ReactNode };

export const SLACK_MARK: ChatMarkDrawing = {
  box: '0 0 124 124',
  name: 'Slack',
  draw: (
    <>
      <path fill="#E01E5A" d="M26.4 78.6c0 7.2-5.8 13-13 13s-13-5.8-13-13 5.8-13 13-13h13v13zm6.5 0c0-7.2 5.8-13 13-13s13 5.8 13 13v32.5c0 7.2-5.8 13-13 13s-13-5.8-13-13V78.6z" />
      <path fill="#36C5F0" d="M45.9 26.4c-7.2 0-13-5.8-13-13s5.8-13 13-13 13 5.8 13 13v13h-13zm0 6.6c7.2 0 13 5.8 13 13s-5.8 13-13 13H13.3C6.1 59 .3 53.2.3 46s5.8-13 13-13h32.6z" />
      <path fill="#2EB67D" d="M98 46c0-7.2 5.8-13 13-13s13 5.8 13 13-5.8 13-13 13H98V46zm-6.5 0c0 7.2-5.8 13-13 13s-13-5.8-13-13V13.4C65.5 6.2 71.3.4 78.5.4s13 5.8 13 13V46z" />
      <path fill="#ECB22E" d="M78.5 98c7.2 0 13 5.8 13 13s-5.8 13-13 13-13-5.8-13-13V98h13zm0-6.5c-7.2 0-13-5.8-13-13s5.8-13 13-13h32.6c7.2 0 13 5.8 13 13s-5.8 13-13 13H78.5z" />
    </>
  ),
};

export const TELEGRAM_MARK: ChatMarkDrawing = {
  box: '0 0 24 24',
  name: 'Telegram',
  draw: (
    <>
      <circle cx="12" cy="12" r="12" fill="#26A5E4" />
      <path fill="#fff" d="M16.906 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
    </>
  ),
};

export function ChatMark({ mark, size }: { mark: ChatMarkDrawing; size: number }) {
  return (
    <svg className="service-logo" viewBox={mark.box} width={size} height={size} role="img" aria-label={mark.name}>
      {mark.draw}
    </svg>
  );
}
