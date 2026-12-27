type SendKey = { key: string; metaKey: boolean; ctrlKey: boolean; isComposing?: boolean };

export const sendsFreeAnswer = (event: SendKey) => event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing;
