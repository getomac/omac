import type { Demo } from './ds/demos.ts';
import { ServiceLogo, serviceName, type Service } from './ServiceLogo.tsx';

const SERVICES: Service[] = ['google', 'gmail', 'calendar', 'slack', 'asana', 'webhook', 'hubspot', 'gtm', 'telegram'];

export const serviceLogoDemos: Demo[] = [
  {
    id: 'service-logo', title: 'Service logos', note: "The official marks of the services omac holds a credential for or reads (Google, Gmail, Google Calendar, Slack, Asana, and the webhook), in their own colours, at 16, 22 and 28 px. Wherever a service is named, its mark stands beside the name, never a text badge.",
    render: () => (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, max-content)', gap: 'var(--space-16) var(--space-24)', alignItems: 'center' }}>
        {[16, 22, 28].map((size) => SERVICES.map((service) => <ServiceLogo key={`${service}-${size}`} service={service} size={size} />))}
        {SERVICES.map((service) => <small key={service} style={{ color: 'var(--dim)' }}>{serviceName(service)}</small>)}
      </div>
    ),
  },
];
